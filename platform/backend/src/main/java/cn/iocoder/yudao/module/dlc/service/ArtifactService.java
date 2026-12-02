package cn.iocoder.yudao.module.dlc.service;

import cn.iocoder.yudao.framework.common.exception.ServiceException;
import cn.iocoder.yudao.framework.common.util.json.JsonUtils;
import jakarta.annotation.PostConstruct;
import jakarta.annotation.PreDestroy;
import org.slf4j.LoggerFactory;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.databind.JsonNode;

import javax.sql.DataSource;
import java.time.OffsetDateTime;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;

import static cn.iocoder.yudao.module.dlc.service.AiSettings.require;

@Service
public class ArtifactService {
    private static final String PRD = "requirement";
    private static final String PROTOTYPE = "prototype";
    private static final String ROW = "id, kind, artifact_id, base_id, feedback, status, number, published_number, model, error, created_at, completed_at, "
            + "COALESCE((request->>'allowCloud')::boolean, false) AS cloud, request->>'style' AS style_json, "
            + "request->>'skills' AS skills_json, (request->>'basePublished')::integer AS base_published, "
            + "office_task->'input'->>'format' AS format, office_task->'input'->>'title' AS title, "
            + "request->>'source' AS source, (request->>'sourceVersion')::integer AS source_version";
    private static final String JOB = "id, project_id, tenant_id, actor_id, kind, artifact_id, base_id, request::text, feedback, office_task::text";
    private final JdbcClient jdbc;
    private final TransactionTemplate transactions;
    private final WorkspaceService workspaces;
    private final AiGeneration generation;
    private final AiUsage usage;
    private final SkillHub skillHub;
    private final OfficeLibrary office;
    private final DeliveryRenderer renderer;
    private final DeliveryAccess access;
    private final ScheduledExecutorService worker = Executors.newSingleThreadScheduledExecutor(task -> {
        var thread = new Thread(task, "dlc-artifact-worker");
        thread.setDaemon(true);
        return thread;
    });

    public ArtifactService(DataSource data, PlatformTransactionManager manager, WorkspaceService workspaces, AiGeneration generation,
                           AiUsage usage, SkillHub skillHub, OfficeLibrary office, DeliveryRenderer renderer, DeliveryAccess access) {
        jdbc = JdbcClient.create(data);
        transactions = new TransactionTemplate(manager);
        this.workspaces = workspaces;
        this.generation = generation;
        this.usage = usage;
        this.skillHub = skillHub;
        this.office = office;
        this.renderer = renderer;
        this.access = access;
    }

    @PostConstruct
    void startWorker() { worker.scheduleWithFixedDelay(this::work, 2, 1, TimeUnit.SECONDS); }

    @PreDestroy
    void stopWorker() { worker.shutdownNow(); }

    @Transactional
    public Revision start(long tenant, long user, long project, Start command) {
        require(command != null && command.kind() != null, "请选择交付物类型。");
        access.artifact(user, command.kind());
        if (OfficeOutput.supports(command.kind())) return startOffice(tenant, user, project, command);
        require(command.request() != null && (PRD.equals(command.kind()) || PROTOTYPE.equals(command.kind())), "请选择文件类型和生成模板。");
        var input = command.request();
        require(command.kind().equals(input.purpose()) && input.template() != null && input.version() > 0, "请选择有效的生成模板。");
        input = resolvePreset(tenant, input);
        skillHub.resolve(tenant, command.kind(), input.skills());
        String feedback = command.feedback() == null ? "" : command.feedback().strip();
        require(feedback.length() <= 4000, "修改意见最多 4000 字。");
        var view = workspaces.view(tenant, user, project);
        editor(view);
        if (PROTOTYPE.equals(command.kind()) && input.fallbackModel() != null) generation.validatePrototypeModelChoice(tenant, input);
        else require(input.fallbackModel() == null, "备用模型仅适用于原型生成。");
        String id = command.artifactId();
        if (id == null) {
            require(command.baseId() == null && input.basePublished() == null, "新文件不能指定历史版本。");
            var data = new LinkedHashMap<String, Object>();
            if (PRD.equals(command.kind())) {
                data.put("title", input.title());
                data.put("brief", input.brief());
                data.put("projectType", input.projectType());
                data.put("industry", input.industry());
                data.put("complexity", input.complexity());
                if (input.attachment() != null) data.put("attachment", input.attachment());
            } else {
                data.put("id", input.source());
                data.put("number", input.sourceVersion());
                data.put("name", command.name());
            }
            view = workspaces.change(tenant, user, project, new WorkspaceService.Command(view.workspace().revision(),
                    PRD.equals(command.kind()) ? "create-prd-document" : "create-prototype-file", json(data)));
            id = PRD.equals(command.kind()) ? view.workspace().requirements().getFirst().id() : view.workspace().prototypes().getFirst().id().toString();
        }
        if (PRD.equals(command.kind())) {
            var item = requirement(view, id);
            if (input.basePublished() != null) {
                require(command.baseId() == null, "请选择一个历史版本作为生成来源。");
                publishedContent(item, input.basePublished());
            }
            input = new AiGeneration.Request(PRD, input.template(), input.version(), item.title(), item.brief(), item.projectType(),
                    item.industry(), item.complexity(), item.attachment() == null ? null : item.attachment().id(), null, null,
                    null, null, input.documents(), input.allowCloud(), input.model(), input.skills(), null, input.basePublished(), null, null);
        } else {
            var item = prototype(view, id);
            var style = input.style();
            if (style == null && command.baseId() != null) style = styleOf(project, command.baseId());
            if (style == null) style = item.style();
            style = PrototypeStyle.checked(style);
            var designs = generation.prototypeDesigns(tenant, user, project, style);
            if ("reference".equals(style.palette())) {
                require(!designs.isEmpty(), "请选择用于提取配色的设计参考。");
                style = new PrototypeStyle(style.platform(), style.preset(), style.palette(), PrototypeReference.palette(designs), style.references());
            }
            input = new AiGeneration.Request(PROTOTYPE, input.template(), input.version(), null, null, null, null, null, null,
                    item.source().id(), item.source().number(), null, null, input.documents(), input.allowCloud(), input.model(),
                    input.skills(), style, null, null, input.fallbackModel());
        }
        if (command.baseId() != null) success(project, command.kind(), id, command.baseId());
        return insert(tenant, user, project, command.kind(), id, command.baseId(), input, feedback);
    }

    private Revision startOffice(long tenant, long user, long project, Start command) {
        var view = workspaces.view(tenant, user, project);
        editor(view);
        var request = command.request();
        String kind = command.kind();
        require(request != null && kind.equals(request.purpose()) && request.template() != null && request.version() > 0, "请选择有效的生成规则。");
        request = resolvePreset(tenant, request);
        skillHub.resolve(tenant, kind, request.skills());
        String id = command.artifactId() == null ? UUID.randomUUID().toString() : command.artifactId();
        String feedback = command.feedback() == null ? "" : command.feedback().strip();
        require(feedback.length() <= 4000, "修改意见最多 4000 字。");
        OfficeOutput.PrototypeSource prototypeSource = null;
        if (command.office() != null && command.office().prototypeVersion() != null) {
            require("proposal".equals(kind), "只有售前方案可引用定稿原型。");
            access.artifact(user, PROTOTYPE);
            prototypeSource = approvedSource(tenant, project, view, command.office().prototypeVersion());
            require(request.source() == null && request.sourceVersion() == null
                    || prototypeSource.requirement().equals(request.source()) && java.util.Objects.equals(prototypeSource.requirementVersion(), request.sourceVersion()),
                    "关联需求须与原型来源版本一致。");
            request = request.withSource(prototypeSource.requirement(), prototypeSource.requirementVersion());
        }
        require(!AiSettings.presetId(7).equals(request.template()) || prototypeSource != null, "请选择已经定稿的原型版本。");
        boolean linked = request.source() != null || request.sourceVersion() != null;
        if (linked) AiGeneration.officeRequirement(view, request);
        var task = OfficeOutput.prepare(kind, command.office(), "quote".equals(kind) ? office.prices(tenant) : List.of(), linked);
        if (prototypeSource != null) task = new OfficeOutput.Task(task.input(), task.lines(), task.metrics(), prototypeSource);
        if (command.artifactId() != null) {
            require(command.baseId() != null, "请选择要修订的历史版本。");
            var previousJob = officeJob(project, command.baseId());
            require(kind.equals(previousJob.kind()) && id.equals(previousJob.artifactId()), "请选择该文件的历史版本。");
            var previous = previousJob.task();
            require(previous.input().format().equals(task.input().format()), "请为新的输出格式新建文件系列。");
            if ("quote".equals(kind) && java.util.Objects.equals(previous.input().quantities(), task.input().quantities())
                    && previous.input().tax().compareTo(task.input().tax()) == 0 && previous.input().discount().compareTo(task.input().discount()) == 0) {
                task = new OfficeOutput.Task(task.input(), previous.lines(), task.metrics());
            }
        } else require(command.baseId() == null, "新文件不能指定历史版本。");
        office.body(tenant, kind, task.input().format(), task.input().layout());
        if (task.input().materials() != null) {
            List<WorkspaceRepository.Attachment> materials = task.input().materials().stream()
                    .map(attachment -> workspaces.download(tenant, user, project, attachment)).toList();
            if ("operations".equals(kind)) task = new OfficeOutput.Task(task.input(), task.lines(),
                    OfficeOutput.metrics(OperationsMetrics.collect(task.input().metrics(), materials)));
        }
        return insert(tenant, user, project, kind, id, command.baseId(), request, feedback, task);
    }

    private AiGeneration.Request resolvePreset(long tenant, AiGeneration.Request request) {
        UUID skill = DeliveryPresets.defaultSkill(request.template());
        if (skill == null) return request;
        var refs = new java.util.ArrayList<>(request.skills() == null ? List.<SkillHub.Ref>of() : request.skills());
        if (refs.stream().noneMatch(ref -> skill.equals(ref.id()))) {
            skillHub.options(tenant, request.purpose()).stream().filter(choice -> skill.equals(choice.id()) && choice.latest())
                    .findFirst().ifPresent(choice -> refs.add(new SkillHub.Ref(choice.id(), choice.version())));
        }
        return request.withSkills(refs);
    }

    @Transactional
    public List<Revision> startPair(long tenant, long user, long project, List<Start> commands) {
        require(commands != null && commands.size() == 2 && commands.stream().allMatch(command -> command != null
                && PROTOTYPE.equals(command.kind()) && command.artifactId() == null && command.request() != null
                && command.request().style() != null), "请选择同一需求版本的两个原型终端。");
        var first = commands.getFirst().request();
        var second = commands.getLast().request();
        require(!PrototypeStyle.checked(first.style()).platform().equals(PrototypeStyle.checked(second.style()).platform())
                && java.util.Objects.equals(first.source(), second.source())
                && java.util.Objects.equals(first.sourceVersion(), second.sourceVersion()), "请选择同一需求版本的两个原型终端。");
        return commands.stream().map(command -> start(tenant, user, project, command)).toList();
    }

    @Transactional
    public List<Revision> startDelivery(long tenant, long user, long project, List<Start> commands) {
        require(commands != null && !commands.isEmpty() && commands.size() <= 2
                && commands.stream().allMatch(command -> command != null && (PROTOTYPE.equals(command.kind()) || "proposal".equals(command.kind()))
                && command.request() != null && command.request().source() != null && command.request().sourceVersion() != null
                && command.artifactId() == null && command.baseId() == null), "请选择定稿需求、目标模板和交付格式。");
        var source = commands.getFirst().request();
        require(commands.stream().map(Start::kind).distinct().count() == commands.size()
                && commands.stream().allMatch(command -> source.source().equals(command.request().source())
                && source.sourceVersion().equals(command.request().sourceVersion())), "一批交付物必须来自同一需求定稿版本。");
        return commands.stream().map(command -> start(tenant, user, project, command)).toList();
    }

    @Transactional
    public Revision retry(long tenant, long user, long project, UUID id, boolean allowCloud, UUID model) {
        editor(workspaces.view(tenant, user, project));
        Job job = jdbc.sql("SELECT " + JOB + " FROM dlc_artifact_revision WHERE id=:id AND project_id=:project AND status='failed'")
                .param("id", id).param("project", project).query(Job.class).optional().orElseThrow(ArtifactService::missing);
        access.artifact(user, job.kind());
        if (job.task() != null && job.task().prototype() != null) access.artifact(user, PROTOTYPE);
        AiGeneration.Request request = request(job);
        skillHub.resolve(tenant, job.kind(), request.skills());
        if (model == null) {
            require(!Boolean.TRUE.equals(request.allowCloud()) || allowCloud, "请确认重试时允许公网调用。");
        } else {
            require(PROTOTYPE.equals(job.kind()), "只有原型任务支持直接更换模型重试。");
            request = request.withRetryModel(model, allowCloud);
            generation.validatePrototypeModelChoice(tenant, request);
        }
        return insert(tenant, user, project, job.kind(), job.artifactId(), job.baseId(), request, job.feedback(), job.task());
    }

    @Transactional
    public List<Revision> list(long tenant, long user, long project, String kind, String artifact) {
        var view = workspaces.view(tenant, user, project);
        access.artifact(user, kind);
        if (PRD.equals(kind)) requirement(view, artifact);
        else if (PROTOTYPE.equals(kind)) prototype(view, artifact);
        else if (!OfficeOutput.supports(kind)) throw missing();
        return jdbc.sql("SELECT " + ROW + " FROM dlc_artifact_revision WHERE project_id=:project AND kind=:kind "
                        + "AND (CAST(:artifact AS varchar) IS NULL OR artifact_id=:artifact) ORDER BY created_at DESC, id DESC")
                .param("project", project).param("kind", kind).param("artifact", artifact).query(RevisionRow.class).list().stream()
                .map(RevisionRow::response).toList();
    }

    @Transactional
    public JsonNode preview(long tenant, long user, long project, UUID id) {
        workspaces.view(tenant, user, project);
        checkArtifactAccess(user, project, id);
        return jsonContent(project, id);
    }

    @Transactional
    public File download(long tenant, long user, long project, UUID id) {
        var view = workspaces.view(tenant, user, project);
        var file = jdbc.sql("SELECT kind, artifact_id, number, body, office_task->'input'->>'format' AS format, office_task->'input'->>'title' AS title "
                        + "FROM dlc_artifact_revision WHERE project_id=:project AND id=:id AND status='succeeded'")
                .param("project", project).param("id", id).query(StoredFile.class).optional().orElseThrow(ArtifactService::missing);
        access.artifact(user, file.kind());
        if (OfficeOutput.supports(file.kind())) {
            if (file.body() == null) throw new ServiceException(409, "请先核对内容并确认导出。");
            return new File(file.title() + "-v" + file.number() + "." + file.format(), file.body(), file.format());
        }
        boolean word = PRD.equals(file.kind());
        String title = word ? requirement(view, file.artifactId()).title() : prototype(view, file.artifactId()).name();
        return new File(title + (word ? "-G" + file.number() + ".docx" : "-v" + file.number() + ".html"), file.body(), word ? "docx" : "html");
    }

    @Transactional
    public File legacyPrototype(long tenant, long user, long project, String id) {
        access.artifact(user, PROTOTYPE);
        var item = prototype(workspaces.view(tenant, user, project), id);
        if (item.pages().isEmpty()) throw missing();
        return new File(item.name() + "-v1.html", ArtifactFiles.html(item.name(), sourceLabel(item), ArtifactFiles.legacy(item),
                PrototypeStyle.checked(item.style())), "html");
    }

    @Transactional
    public int publish(long tenant, long user, long project, UUID id) {
        var view = workspaces.view(tenant, user, project);
        checkArtifactAccess(user, project, id);
        var row = jdbc.sql("SELECT kind, artifact_id, number, published_number, actor_id, run_id FROM dlc_artifact_revision WHERE id=:id AND project_id=:project AND status='succeeded'")
                .param("id", id).param("project", project).query(Publication.class).optional().orElseThrow(ArtifactService::missing);
        if (PROTOTYPE.equals(row.kind())) {
            editor(view);
            jdbc.sql("""
                    UPDATE dlc_artifact_revision SET published_number=CASE WHEN id=:id THEN number ELSE NULL END,
                      prototype_approved_at=CASE WHEN id=:id THEN COALESCE(prototype_approved_at, now()) ELSE prototype_approved_at END
                    WHERE project_id=:project AND kind='prototype' AND artifact_id=:artifact AND (id=:id OR published_number IS NOT NULL)
                    """).param("project", project).param("artifact", row.artifactId()).param("id", id).update();
            return row.number();
        }
        int number = workspaces.publishDocument(tenant, user, project, row.artifactId(), ArtifactFiles.prd(jsonContent(project, id)), row.publishedNumber(), id);
        if (row.publishedNumber() == null) {
            jdbc.sql("UPDATE dlc_artifact_revision SET published_number=:number WHERE id=:id").param("id", id).param("number", number).update();
            usage.adopt(tenant, project, row.actorId(), row.runId(), PRD);
        }
        return number;
    }

    private Revision insert(long tenant, long user, long project, String kind, String artifact, UUID base, AiGeneration.Request request, String feedback) {
        return insert(tenant, user, project, kind, artifact, base, request, feedback, null);
    }

    private Revision insert(long tenant, long user, long project, String kind, String artifact, UUID base, AiGeneration.Request request,
                            String feedback, OfficeOutput.Task task) {
        return jdbc.sql("""
                INSERT INTO dlc_artifact_revision (id, tenant_id, actor_id, project_id, kind, artifact_id, base_id, request, feedback, office_task)
                VALUES (:id, :tenant, :user, :project, :kind, :artifact, :base, CAST(:request AS jsonb), :feedback, CAST(:task AS jsonb)) RETURNING
                """ + ROW).param("id", UUID.randomUUID()).param("tenant", tenant).param("user", user).param("project", project).param("kind", kind)
                .param("artifact", artifact).param("base", base).param("request", JsonUtils.toJsonString(request)).param("feedback", feedback)
                .param("task", task == null ? null : JsonUtils.toJsonString(task))
                .query(RevisionRow.class).single().response();
    }

    private void work() {
        try {
            jdbc.sql("""
                    UPDATE dlc_artifact_revision SET status='failed', error='任务中断，请重试。', completed_at=now()
                    WHERE status='running' AND started_at < now() - interval '15 minutes'
                    """).update();
            jdbc.sql("""
                    WITH queued AS (SELECT id FROM dlc_artifact_revision WHERE status='queued' ORDER BY created_at, id
                        FOR UPDATE SKIP LOCKED LIMIT 1)
                    UPDATE dlc_artifact_revision job SET status='running', started_at=now() FROM queued WHERE job.id=queued.id
                    RETURNING job.id, project_id, tenant_id, actor_id, kind, artifact_id, base_id, request::text, feedback, office_task::text
                    """).query(Job.class).optional().ifPresent(this::process);
        } catch (RuntimeException error) {
            LoggerFactory.getLogger(ArtifactService.class).warn("Artifact queue polling failed ({})", error.getClass().getSimpleName());
        }
    }

    private void process(Job job) {
        try {
            var view = workspaces.view(job.tenantId(), job.actorId(), job.projectId());
            editor(view);
            var request = request(job);
            JsonNode base = job.baseId() == null ? null : job.task() == null ? jsonContent(job.projectId(), job.baseId())
                    : storedContent(job.projectId(), job.baseId()).orElse(null);
            if (base == null && request.basePublished() != null && PRD.equals(job.kind())) {
                base = publishedContent(requirement(view, job.artifactId()), request.basePublished());
            }
            if (base == null && PROTOTYPE.equals(job.kind())) {
                var prototype = prototype(view, job.artifactId());
                if (!prototype.pages().isEmpty()) base = ArtifactFiles.legacy(prototype);
            }
            var result = job.task() == null
                    ? generation.generateFile(job.tenantId(), job.actorId(), job.projectId(), request, base, job.feedback())
                    : generation.generateOffice(job.tenantId(), job.actorId(), job.projectId(), request, job.task(), base, job.feedback());
            transactions.executeWithoutResult(status -> complete(job, result));
        } catch (Exception error) {
            String message = error instanceof ServiceException service ? service.getMessage() : "生成文件时发生错误，请重试。";
            jdbc.sql("UPDATE dlc_artifact_revision SET status='failed', error=:error, completed_at=now() WHERE id=:id AND status='running'")
                    .param("id", job.id()).param("error", message.substring(0, Math.min(message.length(), 500))).update();
            if (!(error instanceof ServiceException)) LoggerFactory.getLogger(ArtifactService.class)
                    .warn("Artifact job {} failed ({})", job.id(), error.getClass().getSimpleName());
        }
    }

    private void complete(Job job, AiGeneration.Result result) {
        var view = workspaces.view(job.tenantId(), job.actorId(), job.projectId());
        editor(view);
        boolean word = PRD.equals(job.kind());
        var prototype = PROTOTYPE.equals(job.kind()) ? prototype(view, job.artifactId()) : null;
        int firstVersion = prototype != null && !prototype.pages().isEmpty() ? 2 : 1;
        int number = jdbc.sql("SELECT COALESCE(MAX(number)+1, :first) FROM dlc_artifact_revision WHERE project_id=:project AND kind=:kind AND artifact_id=:artifact")
                .param("first", firstVersion).param("project", job.projectId()).param("kind", job.kind()).param("artifact", job.artifactId()).query(Integer.class).single();
        byte[] bytes;
        JsonNode content = result.value();
        try {
            if (job.task() != null) {
                var task = job.task();
                var sections = OfficeOutput.sections(result.value());
                content = OfficeOutput.content(task, sections);
                bytes = "proposal".equals(job.kind()) && renderer.enabled() ? renderer.office(task, sections,
                        office.template(job.tenantId(), job.kind(), task.input().format(), task.input().layout())) : null;
            } else bytes = word ? ArtifactFiles.word(requirement(view, job.artifactId()).title(), number, ArtifactFiles.prd(result.value()))
                    : renderer.html(prototype.name(), sourceLabel(prototype), result.value(), PrototypeStyle.checked(request(job).style()));
        } catch (java.io.IOException error) {
            throw new IllegalStateException(error);
        }
        int updated = jdbc.sql("""
                UPDATE dlc_artifact_revision SET status='succeeded', number=:number, body=:body, content=CAST(:content AS jsonb),
                    model=:model, run_id=:run, completed_at=now() WHERE id=:id AND status='running'
                """).param("id", job.id()).param("number", number).param("body", bytes, java.sql.Types.BINARY).param("content", content.toString())
                .param("model", result.model()).param("run", result.id()).update();
        if (updated == 0) return;
        usage.attach(result.id(), job.artifactId());
        if (prototype != null) usage.adopt(job.tenantId(), job.projectId(), job.actorId(), result.id(), PROTOTYPE);
    }

    @Transactional
    public OfficeDraft officeDraft(long tenant, long user, long project, UUID id) {
        workspaces.view(tenant, user, project);
        var job = officeJob(project, id);
        access.artifact(user, job.kind());
        var request = request(job);
        return new OfficeDraft(job.task().input(), request.template(), request.documents(), request.model(), request.skills(),
                request.source(), request.sourceVersion());
    }

    @Transactional
    public void confirmOffice(long tenant, long user, long project, UUID id, JsonNode changes) throws java.io.IOException {
        editor(workspaces.view(tenant, user, project));
        var job = officeJob(project, id);
        access.artifact(user, job.kind());
        var current = jsonContent(project, id);
        List<OfficeOutput.Section> sections;
        try { sections = OfficeOutput.sections(changes == null ? current : changes); }
        catch (FileGeneration.OutputFailure error) { throw new ServiceException(400, "请检查文件章节标题和正文。"); }
        var task = job.task();
        var layout = office.template(tenant, job.kind(), task.input().format(), task.input().layout());
        if (task.prototype() != null) access.artifact(user, PROTOTYPE);
        var deck = proposalScreens(project, task, sections, renderer.office(task, sections, layout));
        int updated = jdbc.sql("""
                UPDATE dlc_artifact_revision SET body=:body, content=CAST(:content AS jsonb), published_number=number
                WHERE id=:id AND project_id=:project AND status='succeeded' AND published_number IS NULL
                """).param("body", deck).param("content", OfficeOutput.content(task, sections).toString())
                .param("id", id).param("project", project).update();
        if (updated == 0) throw new ServiceException(409, "该版本已经确认，请刷新查看。");
        var run = jdbc.sql("SELECT run_id FROM dlc_artifact_revision WHERE id=:id").param("id", id).query(UUID.class).single();
        usage.adopt(tenant, project, job.actorId(), run, job.kind());
    }

    private Job officeJob(long project, UUID id) {
        return jdbc.sql("SELECT " + JOB + " FROM dlc_artifact_revision WHERE id=:id AND project_id=:project AND office_task IS NOT NULL "
                        + "AND status IN ('succeeded', 'failed')")
                .param("id", id).param("project", project).query(Job.class).optional().orElseThrow(ArtifactService::missing);
    }

    public List<PrototypeChoice> approvedPrototypes(long tenant, long user, long project) {
        var view = workspaces.view(tenant, user, project);
        access.artifact(user, "proposal");
        access.artifact(user, PROTOTYPE);
        return jdbc.sql("""
                SELECT id, artifact_id, number FROM dlc_artifact_revision WHERE tenant_id=:tenant AND project_id=:project
                AND kind='prototype' AND status='succeeded' AND prototype_approved_at IS NOT NULL ORDER BY prototype_approved_at DESC
                """).param("tenant", tenant).param("project", project).query(Approved.class).list().stream().map(row -> {
                    var item = prototype(view, row.artifactId());
                    return new PrototypeChoice(row.id(), item.name(), row.number(), item.source().id(), item.source().number());
                }).toList();
    }

    private OfficeOutput.PrototypeSource approvedSource(long tenant, long project, WorkspaceService.View view, UUID id) {
        var row = jdbc.sql("""
                SELECT id, artifact_id, number FROM dlc_artifact_revision WHERE tenant_id=:tenant AND project_id=:project AND id=:id
                AND kind='prototype' AND status='succeeded' AND prototype_approved_at IS NOT NULL
                """).param("tenant", tenant).param("project", project).param("id", id).query(Approved.class).optional()
                .orElseThrow(() -> new ServiceException(400, "请选择当前项目内已定稿的原型版本。"));
        var item = prototype(view, row.artifactId());
        var pages = new java.util.ArrayList<OfficeOutput.PrototypePage>();
        for (var page : jsonContent(project, id).path("screens")) {
            pages.add(new OfficeOutput.PrototypePage(page.path("key").asText(), page.path("name").asText(), page.path("description").asText()));
        }
        require(!pages.isEmpty(), "原型版本缺少可引用的页面。");
        return new OfficeOutput.PrototypeSource(id, item.name(), row.number(), item.source().id(), item.source().number(), pages);
    }

    private byte[] proposalScreens(long project, OfficeOutput.Task task, List<OfficeOutput.Section> sections, byte[] deck) throws java.io.IOException {
        var source = task.prototype();
        if (source == null) return deck;
        var keys = sections.stream().map(OfficeOutput.Section::screen).filter(java.util.Objects::nonNull).distinct().toList();
        var pages = source.pages().stream().filter(page -> keys.contains(page.key())).limit(5).toList();
        if (pages.isEmpty()) pages = source.pages().stream().limit(2).toList();
        var style = PrototypeStyle.checked(styleOf(project, source.id()));
        var prototype = jsonContent(project, source.id());
        var screenshots = new LinkedHashMap<String, byte[]>();
        for (var page : pages) {
            screenshots.put("原型演示 · " + page.name() + " · v" + source.number(), renderer.snapshot(source.title(), page.key(), prototype, style));
        }
        return OfficeOutput.withScreenshots(deck, screenshots);
    }

    private void checkArtifactAccess(long user, long project, UUID id) {
        String kind = jdbc.sql("SELECT kind FROM dlc_artifact_revision WHERE id=:id AND project_id=:project")
                .param("id", id).param("project", project).query(String.class).optional().orElseThrow(ArtifactService::missing);
        access.artifact(user, kind);
    }

    private void success(long project, String kind, String artifact, UUID id) {
        jdbc.sql("SELECT id FROM dlc_artifact_revision WHERE id=:id AND project_id=:project AND kind=:kind AND artifact_id=:artifact AND status='succeeded'")
                .param("id", id).param("project", project).param("kind", kind).param("artifact", artifact)
                .query(UUID.class).optional().orElseThrow(ArtifactService::missing);
    }

    private PrototypeStyle styleOf(long project, UUID id) {
        return jdbc.sql("SELECT COALESCE(request->>'style', 'null') FROM dlc_artifact_revision WHERE project_id=:project AND id=:id")
                .param("project", project).param("id", id).query(String.class).optional()
                .map(value -> JsonUtils.parseObject(value, PrototypeStyle.class)).orElse(null);
    }

    private static JsonNode publishedContent(WorkspaceService.Requirement item, int number) {
        var fields = item.versions().stream().filter(version -> version.number() == number).findFirst()
                .orElseThrow(ArtifactService::missing).fields();
        return JsonUtils.parseObject(JsonUtils.toJsonString(fields), JsonNode.class);
    }

    private JsonNode jsonContent(long project, UUID id) {
        return storedContent(project, id).orElseThrow(ArtifactService::missing);
    }

    private java.util.Optional<JsonNode> storedContent(long project, UUID id) {
        return jdbc.sql("SELECT content::text FROM dlc_artifact_revision WHERE id=:id AND project_id=:project AND status='succeeded'")
                .param("id", id).param("project", project).query(String.class).optional().map(value -> JsonUtils.parseObject(value, JsonNode.class));
    }

    private static AiGeneration.Request request(Job job) { return JsonUtils.parseObject(job.request(), AiGeneration.Request.class); }
    private static JsonNode json(Map<String, Object> value) { return JsonUtils.parseObject(JsonUtils.toJsonString(value), JsonNode.class); }
    private static ServiceException missing() { return new ServiceException(404, "找不到该文件或版本。"); }

    private static void editor(WorkspaceService.View view) {
        if ("viewer".equals(view.access())) throw new ServiceException(403, "当前项目权限仅可查看。");
    }

    private static WorkspaceService.Requirement requirement(WorkspaceService.View view, String id) {
        return view.workspace().requirements().stream().filter(item -> item.id().equals(id)).findFirst().orElseThrow(ArtifactService::missing);
    }

    private static WorkspaceService.Prototype prototype(WorkspaceService.View view, String id) {
        return view.workspace().prototypes().stream().filter(item -> item.id().toString().equals(id)).findFirst().orElseThrow(ArtifactService::missing);
    }

    private static String sourceLabel(WorkspaceService.Prototype item) {
        return "来源 PRD · " + item.source().title() + " v" + item.source().number() + ".0";
    }

    public record Start(String kind, String artifactId, UUID baseId, String name, String feedback, AiGeneration.Request request, OfficeOutput.Input office) {}
    public record PrototypeChoice(UUID id, String title, int number, String requirement, int requirementVersion) {}
    private record Approved(UUID id, String artifactId, int number) {}
    public record OfficeDraft(OfficeOutput.Input input, UUID template, List<UUID> documents, UUID model, List<SkillHub.Ref> skills,
                              String source, Integer sourceVersion) {}
    public record Revision(UUID id, String kind, String artifactId, UUID baseId, String feedback, String status, Integer number,
                           Integer publishedNumber, String model, String error, OffsetDateTime createdAt, OffsetDateTime completedAt,
                           boolean cloud, PrototypeStyle style, List<SkillHub.Ref> skills, Integer basePublished, String format, String title,
                           String source, Integer sourceVersion) {}
    private record RevisionRow(UUID id, String kind, String artifactId, UUID baseId, String feedback, String status, Integer number,
                               Integer publishedNumber, String model, String error, OffsetDateTime createdAt, OffsetDateTime completedAt,
                               boolean cloud, String styleJson, String skillsJson, Integer basePublished, String format, String title,
                               String source, Integer sourceVersion) {
        Revision response() {
            return new Revision(id, kind, artifactId, baseId, feedback, status, number, publishedNumber, model, error, createdAt,
                    completedAt, cloud, styleJson == null ? null : JsonUtils.parseObject(styleJson, PrototypeStyle.class),
                    skillsJson == null ? List.of() : JsonUtils.parseArray(skillsJson, SkillHub.Ref.class), basePublished, format, title, source, sourceVersion);
        }
    }
    public record File(String name, byte[] body, String format) {}
    private record Job(UUID id, long projectId, long tenantId, long actorId, String kind, String artifactId, UUID baseId, String request,
                       String feedback, String officeTask) {
        OfficeOutput.Task task() { return officeTask == null ? null : JsonUtils.parseObject(officeTask, OfficeOutput.Task.class); }
    }
    private record StoredFile(String kind, String artifactId, int number, byte[] body, String format, String title) {}
    private record Publication(String kind, String artifactId, int number, Integer publishedNumber, long actorId, UUID runId) {}
}
