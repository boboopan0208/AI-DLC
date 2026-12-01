package cn.iocoder.yudao.module.dlc.service;

import cn.iocoder.yudao.framework.common.exception.ServiceException;
import cn.iocoder.yudao.framework.common.util.json.JsonUtils;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import javax.sql.DataSource;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;
import java.util.stream.Collectors;

import static cn.iocoder.yudao.module.dlc.service.AiSettings.require;

@Service
public class ProjectPlanService {
    private static final ZoneId ZONE = ZoneId.of("Asia/Shanghai");
    private static final String VERSION_FIELDS = """
            v.number, v.based_on, v.origin, v.note, v.author, v.saved_at,
            (SELECT max(published_at) FROM dlc_plan_publication p WHERE p.project_id=v.project_id AND p.version=v.number) AS published_at
            """;
    private final JdbcClient jdbc;
    private final WorkspaceRepository projects;
    private final WorkspaceService workspace;
    private final AiUsage usage;

    ProjectPlanService(DataSource dataSource, WorkspaceRepository projects, WorkspaceService workspace, AiUsage usage) {
        this.jdbc = JdbcClient.create(dataSource);
        this.projects = projects;
        this.workspace = workspace;
        this.usage = usage;
    }

    @Transactional
    public State get(long tenant, long user, long project, Integer selected) {
        var actor = projects.access(tenant, user, project);
        var members = projects.planMembers(project);
        var head = existing(tenant, project, members);
        return state(project, user, actor, members, head, selected);
    }

    @Transactional
    public State save(long tenant, long user, long project, Save request) {
        return save(tenant, user, project, request, "manual", null);
    }

    @Transactional
    public State saveGenerated(long tenant, long user, long project, Save request, Provenance provenance) {
        return save(tenant, user, project, request, provenance == null ? "simulation" : "ai", provenance);
    }

    @Transactional
    public State savedRequest(long tenant, long user, long project, UUID requestId) {
        var actor = projects.access(tenant, user, project);
        editor(actor);
        var stored = jdbc.sql("SELECT number FROM dlc_plan_version WHERE project_id=:project AND request_id=:request")
                .param("project", project).param("request", requestId).query(Integer.class).optional();
        if (stored.isEmpty()) return null;
        var members = projects.planMembers(project);
        return state(project, user, actor, members, existing(tenant, project, members), stored.get());
    }

    private State save(long tenant, long user, long project, Save request, String origin, Provenance provenance) {
        require(request != null && request.requestId() != null && request.expectedLatest() != null && request.expectedLatest() >= 0,
                "请刷新计划后再保存。");
        var actor = projects.access(tenant, user, project);
        editor(actor);
        var members = projects.planMembers(project);
        var head = existing(tenant, project, members);
        if (head == null) {
            jdbc.sql("INSERT INTO dlc_project_plan (project_id) VALUES (:project)").param("project", project).update();
            head = new Head(null);
        }
        var repeated = jdbc.sql("SELECT number FROM dlc_plan_version WHERE project_id=:project AND request_id=:request")
                .param("project", project).param("request", request.requestId()).query(Integer.class).optional();
        if (repeated.isPresent()) return state(project, user, actor, members, head, repeated.get());
        int latest = latest(project);
        // Generation creates an independent revision of its original base. Manual saves guard against stale edits.
        if ("manual".equals(origin) && request.expectedLatest() != latest) throw conflict("已有更新的计划版本，请刷新后保留你的编辑内容再保存。");
        var base = request.basedOn() == null ? null : snapshot(project, request.basedOn(), actor);
        var normalized = PlanModel.normalize(request.document(), workspace.load(project), members, base == null ? null : base.document());
        String note = PlanModel.optional(request.note(), 500, "版本说明");
        Provenance trace = provenance == null && base != null ? base.provenance() : provenance;
        insert(project, latest + 1, request.basedOn(), request.requestId(), normalized, trace, origin, note, actor.name());
        if (provenance != null) {
            usage.adopt(tenant, project, user, provenance.run(), "plan");
            usage.attach(provenance.run(), "plan");
        }
        if (head.activeVersion() == null) projectView(project, normalized, null);
        return state(project, user, actor, members, head, latest + 1);
    }

    @Transactional
    public State publish(long tenant, long user, long project, int version, Publish command) {
        require(command != null, "请确认待发布的计划版本。");
        var actor = projects.access(tenant, user, project);
        if (!"owner".equals(actor.access())) throw new ServiceException(403, "只有项目负责人可以发布计划。");
        var members = projects.planMembers(project);
        var head = existing(tenant, project, members);
        if (head == null) throw missing();
        var target = snapshot(project, version, actor);
        if (Objects.equals(head.activeVersion(), version)) return state(project, user, actor, members, head, version);
        if (!Objects.equals(head.activeVersion(), command.expectedActive())) throw conflict("当前执行计划已更新，请重新检查版本差异。");
        require(!target.document().tasks().isEmpty(), "请至少添加一项任务再发布。");
        require(PlanModel.issues(target.document(), members).stream().noneMatch(issue -> "error".equals(issue.severity())),
                "请先解决计划中的循环依赖，再保存和发布。");
        for (var task : target.document().tasks()) {
            startExecution(project, task.id(), task.initialStatus(), "已完成".equals(task.initialStatus()) ? OffsetDateTime.now(ZONE) : null);
        }
        OffsetDateTime stamp = markPublished(project, version, actor.name(), OffsetDateTime.now(ZONE));
        projectView(project, target.document(), stamp);
        return state(project, user, actor, members, new Head(version), version);
    }

    @Transactional
    public State status(long tenant, long user, long project, UUID taskId, Status command) {
        require(command != null && command.requestId() != null && command.status() != null && PlanModel.STATUSES.contains(command.status()),
                "请选择有效的任务状态。");
        var actor = projects.access(tenant, user, project);
        var members = projects.planMembers(project);
        var head = existing(tenant, project, members);
        var active = active(project, actor, head, command.version());
        var task = findTask(active, taskId);
        if ("viewer".equals(actor.access()) && !assigned(task, user)) {
            throw new ServiceException(403, "只有任务责任人或项目编辑者可以更新状态。");
        }
        var duplicate = jdbc.sql("SELECT task_id FROM dlc_plan_status_event WHERE project_id=:project AND request_id=:request")
                .param("project", project).param("request", command.requestId()).query(UUID.class).optional();
        if (duplicate.isPresent()) return state(project, user, actor, members, head, active.number());
        var previous = jdbc.sql("SELECT status, actual_completed_at FROM dlc_plan_execution WHERE project_id=:project AND task_id=:task FOR UPDATE")
                .param("project", project).param("task", taskId).query(TaskProgress.class).single();
        if (!previous.status().equals(command.expectedStatus())) throw conflict("任务状态已更新，请刷新后再修改。");
        boolean done = "已完成".equals(command.status());
        var now = OffsetDateTime.now(ZONE);
        require(command.actualCompletedAt() == null || (done && !command.actualCompletedAt().isAfter(now)),
                "实际完成时间须在任务完成时填写，且不能晚于当前时间。");
        var completed = done ? command.actualCompletedAt() : null;
        if (done && completed == null) completed = previous.actualCompletedAt() == null ? now : previous.actualCompletedAt();
        if (previous.status().equals(command.status()) && Objects.equals(previous.actualCompletedAt(), completed)) {
            return state(project, user, actor, members, head, active.number());
        }
        jdbc.sql("UPDATE dlc_plan_execution SET status=:status, actual_completed_at=:completed WHERE project_id=:project AND task_id=:task")
                .param("status", command.status()).param("completed", completed).param("project", project).param("task", taskId).update();
        jdbc.sql("""
                INSERT INTO dlc_plan_status_event(project_id, task_id, request_id, before_status, after_status, author, completed_before, completed_after)
                VALUES (:project, :task, :request, :previous, :status, :author, :completedBefore, :completedAfter)
                """).param("project", project).param("task", taskId).param("request", command.requestId()).param("previous", previous.status())
                .param("status", command.status()).param("author", actor.name()).param("completedBefore", previous.actualCompletedAt())
                .param("completedAfter", completed).update();
        projectView(project, active.document(), active.publishedAt());
        return state(project, user, actor, members, head, active.number());
    }

    @Transactional
    public State logHours(long tenant, long user, long project, UUID taskId, LogHours command) {
        require(command != null && command.requestId() != null && command.workDate() != null && !command.workDate().isAfter(LocalDate.now(ZONE)),
                "实际工时需要填写今天或更早的工作日期。");
        var hours = PlanModel.hours(command.hours());
        require(hours != null && hours.signum() > 0 && hours.compareTo(BigDecimal.valueOf(24)) <= 0, "单笔实际工时必须大于 0 且不超过 24 小时。");
        var actor = projects.access(tenant, user, project);
        var members = projects.planMembers(project);
        var head = existing(tenant, project, members);
        var active = active(project, actor, head, command.version());
        if (!assigned(findTask(active, taskId), user)) throw new ServiceException(403, "只有该任务的责任人可以登记自己的工时。");
        jdbc.sql("""
                INSERT INTO dlc_plan_work_log(project_id, task_id, request_id, actor_id, author, work_date, hours, note)
                VALUES (:project, :task, :request, :user, :author, :date, :hours, :note) ON CONFLICT (project_id,request_id) DO NOTHING
                """).param("project", project).param("task", taskId).param("request", command.requestId()).param("user", user)
                .param("author", actor.name()).param("date", command.workDate()).param("hours", hours)
                .param("note", PlanModel.optional(command.note(), 500, "工时备注")).update();
        return state(project, user, actor, members, head, active.number());
    }

    @Transactional
    public Timeline timeline(long tenant, long user, long project, int version, UUID task) {
        var actor = projects.access(tenant, user, project);
        existing(tenant, project, projects.planMembers(project));
        findTask(snapshot(project, version, actor), task);
        var changes = jdbc.sql("""
                SELECT before_status, after_status, author, changed_at, completed_before, completed_after FROM dlc_plan_status_event
                WHERE project_id=:project AND task_id=:task ORDER BY changed_at DESC, request_id DESC
                """).param("project", project).param("task", task).query(StatusEvent.class).list();
        return new Timeline(changes, hours(project, List.of(task)));
    }

    @Transactional
    public ExportData export(long tenant, long user, long project, int version) {
        var data = get(tenant, user, project, version);
        if (data.selected() == null) throw missing();
        var ids = data.selected().document().tasks().stream().map(PlanModel.Task::id).toList();
        return new ExportData(data.selected(), data.executions(), hours(project, ids), OffsetDateTime.now(ZONE));
    }

    private Head existing(long tenant, long project, List<WorkspaceRepository.PlanMember> members) {
        var head = jdbc.sql("SELECT active_version FROM dlc_project_plan WHERE project_id=:project")
                .param("project", project).query(Head.class).optional();
        if (head.isPresent()) return head.get();
        var previous = workspace.load(project).plan();
        if (previous == null) return null;
        jdbc.sql("INSERT INTO dlc_project_plan (project_id) VALUES (:project)").param("project", project).update();
        var tasks = new ArrayList<PlanModel.Task>();
        var sources = previous.source() == null ? List.<WorkspaceService.Source>of() : List.of(previous.source());
        for (var task : previous.tasks()) {
            var matches = members.stream().filter(item -> Objects.equals(task.owner(), item.name()) || Objects.equals(task.owner(), item.username())).toList();
            var assignments = matches.size() == 1 ? List.of(new PlanModel.Assigned(matches.getFirst().id(), matches.getFirst().name()))
                    : List.<PlanModel.Assigned>of();
            tasks.add(new PlanModel.Task(task.id(), task.name(), task.milestone(), task.milestone(), null, "normal",
                    LocalDate.parse(task.start()), LocalDate.parse(task.end()), null, assignments,
                    assignments.isEmpty() ? null : assignments.getFirst().id(), List.of(), sources.stream().map(PlanModel::key).toList(),
                    assignments.isEmpty() ? task.owner() : null, task.status()));
            startExecution(project, task.id(), task.status(), null);
        }
        var base = new PlanModel.Document(PlanModel.WATERFALL, "历史项目计划", LocalDate.parse(previous.start()),
                previous.deadline() == null ? tasks.stream().map(PlanModel.Task::end).max(LocalDate::compareTo)
                        .orElse(LocalDate.parse(previous.start())) : LocalDate.parse(previous.deadline()),
                sources, List.of(), tasks);
        var trace = usage.artifact(tenant, project, "plan", "plan", null);
        Provenance provenance = null;
        if (trace != null) {
            var evidence = new ArrayList<Evidence>();
            for (var item : trace.citations()) {
                evidence.add(new Evidence(UUID.fromString(item.path("documentId").asText()), item.path("document").asText(""),
                        item.path("version").asText(""), item.path("location").asText("")));
            }
            provenance = new Provenance(trace.id(), trace.model(), null, trace.templateVersion(), trace.routeRevision(), evidence, trace.skills());
        }
        insert(project, 1, null, UUID.randomUUID(), base, provenance, "legacy", "从历史项目计划迁入", "历史计划");
        if (previous.publishedAt() == null) return new Head(null);
        markPublished(project, 1, "历史计划", LocalDate.parse(previous.publishedAt()).atStartOfDay(ZONE).toOffsetDateTime());
        return new Head(1);
    }

    private State state(long project, long user, WorkspaceRepository.Actor actor, List<WorkspaceRepository.PlanMember> members,
                        Head head, Integer requested) {
        if (head == null) {
            if (requested != null) throw missing();
            return new State(actor.access(), user, null, 0, List.of(), members, null, List.of(), List.of());
        }
        boolean viewer = "viewer".equals(actor.access());
        var versions = jdbc.sql("""
                SELECT * FROM (SELECT
                """ + VERSION_FIELDS + """
                 FROM dlc_plan_version v WHERE v.project_id=:project) versions
                WHERE NOT :viewer OR published_at IS NOT NULL ORDER BY number DESC
                """).param("project", project).param("viewer", viewer).query(VersionSummary.class).list();
        int latest = versions.isEmpty() ? 0 : versions.getFirst().number();
        Integer selected = requested != null ? requested : head.activeVersion();
        if (selected == null && latest != 0) selected = latest;
        var snapshot = selected == null ? null : snapshot(project, selected, actor);
        var executions = snapshot == null ? List.<Execution>of() : executions(project, snapshot.document());
        return new State(actor.access(), user, head.activeVersion(), latest, versions, members, snapshot, executions,
                snapshot == null ? List.of() : PlanModel.issues(snapshot.document(), members));
    }

    private Snapshot active(long project, WorkspaceRepository.Actor actor, Head head, Integer expected) {
        if (head == null || head.activeVersion() == null || !Objects.equals(head.activeVersion(), expected)) {
            throw conflict("执行计划已切换或尚未发布，请刷新后操作。");
        }
        return snapshot(project, head.activeVersion(), actor);
    }

    private Snapshot snapshot(long project, int version, WorkspaceRepository.Actor actor) {
        var row = jdbc.sql("SELECT " + VERSION_FIELDS + ", v.document::text AS document_json, v.provenance::text AS provenance_json "
                        + "FROM dlc_plan_version v WHERE v.project_id=:project AND v.number=:version")
                .param("project", project).param("version", version).query(SnapshotRow.class).optional().orElseThrow(ProjectPlanService::missing);
        if ("viewer".equals(actor.access()) && row.publishedAt() == null) throw missing();
        return new Snapshot(row.number(), row.basedOn(), row.origin(), row.note(), row.author(), row.savedAt(), row.publishedAt(),
                JsonUtils.parseObject(row.documentJson(), PlanModel.Document.class),
                row.provenanceJson() == null ? null : JsonUtils.parseObject(row.provenanceJson(), Provenance.class));
    }

    private int latest(long project) {
        return jdbc.sql("SELECT COALESCE(max(number),0) FROM dlc_plan_version WHERE project_id=:project")
                .param("project", project).query(Integer.class).single();
    }

    private void insert(long project, int number, Integer base, UUID request, PlanModel.Document document,
                        Provenance provenance, String origin, String note, String author) {
        jdbc.sql("""
                INSERT INTO dlc_plan_version (project_id, number, based_on, request_id, document, provenance, origin, note, author)
                VALUES (:project,:number,:base,:request,CAST(:document AS jsonb),CAST(:provenance AS jsonb),:origin,:note,:author)
                """).param("project", project).param("number", number).param("base", base).param("request", request)
                .param("document", JsonUtils.toJsonString(document)).param("provenance", provenance == null ? null : JsonUtils.toJsonString(provenance))
                .param("origin", origin).param("note", note).param("author", author).update();
    }

    private OffsetDateTime markPublished(long project, int version, String author, OffsetDateTime date) {
        jdbc.sql("UPDATE dlc_project_plan SET active_version=:version WHERE project_id=:project")
                .param("project", project).param("version", version).update();
        jdbc.sql("INSERT INTO dlc_plan_publication (project_id, version, author, published_at) VALUES (:project,:version,:author,:date)")
                .param("project", project).param("version", version).param("author", author).param("date", date).update();
        return date;
    }

    private void startExecution(long project, UUID task, String status, OffsetDateTime completedAt) {
        jdbc.sql("INSERT INTO dlc_plan_execution (project_id, task_id, status, actual_completed_at) VALUES (:project,:task,:status,:completed) ON CONFLICT DO NOTHING")
                .param("project", project).param("task", task).param("completed", completedAt)
                .param("status", status != null && PlanModel.STATUSES.contains(status) ? status : PlanModel.TODO).update();
    }

    private List<Execution> executions(long project, PlanModel.Document plan) {
        if (plan.tasks().isEmpty()) return List.of();
        return jdbc.sql("""
                SELECT e.task_id, e.status, COALESCE(sum(w.hours),0) AS actual_hours, e.actual_completed_at
                FROM dlc_plan_execution e LEFT JOIN dlc_plan_work_log w ON w.project_id=e.project_id AND w.task_id=e.task_id
                WHERE e.project_id=:project AND e.task_id IN (:ids) GROUP BY e.task_id, e.status, e.actual_completed_at
                """).param("project", project).param("ids", plan.tasks().stream().map(PlanModel.Task::id).toList()).query(Execution.class).list();
    }

    private List<WorkLog> hours(long project, List<UUID> tasks) {
        if (tasks.isEmpty()) return List.of();
        return jdbc.sql("""
                SELECT task_id, actor_id, author, work_date, hours, note, recorded_at FROM dlc_plan_work_log
                WHERE project_id=:project AND task_id IN (:ids) ORDER BY work_date DESC, recorded_at DESC, request_id DESC
                """).param("project", project).param("ids", tasks).query(WorkLog.class).list();
    }

    private void projectView(long project, PlanModel.Document plan, OffsetDateTime published) {
        var source = plan.sources().isEmpty() ? null : plan.sources().getFirst();
        Map<UUID, String> status = executions(project, plan).stream().collect(Collectors.toMap(Execution::taskId, Execution::status));
        // Existing dashboards read this compact projection. Backlog items use their real execution status without fake dates.
        var tasks = plan.tasks().stream().map(task -> new WorkspaceService.Task(task.id(), task.name(),
                task.milestone().isBlank() ? "待办" : task.milestone(), task.assignees().isEmpty() ? task.legacyOwner()
                : task.assignees().stream().map(PlanModel.Assigned::name).collect(Collectors.joining("、")),
                task.start() == null ? null : task.start().toString(), task.end() == null ? null : task.end().toString(),
                status.getOrDefault(task.id(), task.initialStatus() == null ? PlanModel.TODO : task.initialStatus()))).toList();
        var projection = new WorkspaceService.Plan(source, plan.start().toString(), plan.deadline().toString(), tasks,
                published == null ? null : published.atZoneSameInstant(ZONE).toLocalDate().toString());
        var existing = workspace.load(project);
        projects.save(project, JsonUtils.toJsonString(new WorkspaceService.Workspace(existing.revision() + 1,
                existing.requirements(), existing.prototypes(), projection)));
    }

    private static PlanModel.Task findTask(Snapshot snapshot, UUID id) {
        return snapshot.document().tasks().stream().filter(task -> task.id().equals(id)).findFirst().orElseThrow(ProjectPlanService::missing);
    }
    private static boolean assigned(PlanModel.Task task, long user) { return task.assignees().stream().anyMatch(member -> member.id() == user); }
    private static void editor(WorkspaceRepository.Actor actor) {
        if ("viewer".equals(actor.access())) throw new ServiceException(403, "当前账号仅可查看项目计划。");
    }
    private static ServiceException missing() { return new ServiceException(404, "找不到当前账号可查看的计划版本或任务。"); }
    private static ServiceException conflict(String notice) { return new ServiceException(409, notice); }

    public record Save(UUID requestId, Integer expectedLatest, Integer basedOn, PlanModel.Document document, String note) {}
    public record Publish(Integer expectedActive) {}
    public record Status(UUID requestId, Integer version, String expectedStatus, String status, OffsetDateTime actualCompletedAt) {}
    public record LogHours(UUID requestId, Integer version, LocalDate workDate, BigDecimal hours, String note) {}
    public record State(String access, long actorId, Integer activeVersion, int latestVersion, List<VersionSummary> versions,
                        List<WorkspaceRepository.PlanMember> members, Snapshot selected, List<Execution> executions, List<PlanModel.Issue> issues) {}
    public record VersionSummary(int number, Integer basedOn, String origin, String note, String author, OffsetDateTime savedAt, OffsetDateTime publishedAt) {}
    public record Snapshot(int number, Integer basedOn, String origin, String note, String author, OffsetDateTime savedAt, OffsetDateTime publishedAt,
                           PlanModel.Document document, Provenance provenance) {}
    public record Provenance(UUID run, String model, UUID template, Integer templateVersion, Long routeRevision,
                             List<Evidence> documents, List<SkillHub.Stamp> skills) {}
    public record Evidence(UUID id, String title, String version, String location) {}
    public record Execution(UUID taskId, String status, BigDecimal actualHours, OffsetDateTime actualCompletedAt) {}
    public record StatusEvent(String beforeStatus, String afterStatus, String author, OffsetDateTime changedAt,
                              OffsetDateTime completedBefore, OffsetDateTime completedAfter) {}
    private record TaskProgress(String status, OffsetDateTime actualCompletedAt) {}
    public record WorkLog(UUID taskId, long actorId, String author, LocalDate workDate, BigDecimal hours, String note, OffsetDateTime recordedAt) {}
    public record Timeline(List<StatusEvent> changes, List<WorkLog> hours) {}
    public record ExportData(Snapshot version, List<Execution> execution, List<WorkLog> work, OffsetDateTime exportedAt) {}
    private record Head(Integer activeVersion) {}
    private record SnapshotRow(int number, Integer basedOn, String origin, String note, String author, OffsetDateTime savedAt,
                               OffsetDateTime publishedAt, String documentJson, String provenanceJson) {}
}
