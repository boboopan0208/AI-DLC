package cn.iocoder.yudao.module.dlc.service;

import cn.iocoder.yudao.framework.common.exception.ServiceException;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import java.util.function.Function;
import java.util.stream.Collectors;

import static cn.iocoder.yudao.module.dlc.service.AiSettings.require;
import static cn.iocoder.yudao.module.dlc.service.AiSettings.valid;

public final class PlanModel {
    public static final String WATERFALL = "waterfall";
    public static final String AGILE = "agile";
    static final String TODO = "待开始";
    static final Set<String> STATUSES = Set.of(TODO, "进行中", "阻塞", "已完成");
    static final Set<String> PRIORITIES = Set.of("low", "normal", "high", "urgent");
    private static final BigDecimal MAX_HOURS = BigDecimal.valueOf(100000);

    private PlanModel() {}

    static void dates(String mode, LocalDate start, LocalDate deadline) {
        require(WATERFALL.equals(mode) || AGILE.equals(mode), "请选择瀑布或敏捷模式。");
        require(start != null && deadline != null && !deadline.isBefore(start), "请填写正确的项目起止日期。");
    }

    static List<WorkspaceService.Source> sources(List<Ref> selected, WorkspaceService.Workspace workspace) {
        var refs = order(selected);
        require(refs.size() <= 20 && !refs.contains(null) && new HashSet<>(refs).size() == refs.size(), "请选取最多 20 个不同的定版需求版本。");
        return refs.stream().map(ref -> {
            var item = workspace.requirements().stream().filter(req -> req.id().equals(ref.id())).findFirst()
                    .orElseThrow(() -> new ServiceException(400, "计划来源需求不存在或已变更。"));
            require(item.versions().stream().anyMatch(revision -> revision.number() == ref.number()), "计划只能关联已定版的需求。");
            return new WorkspaceService.Source(item.id(), ref.number(), item.title());
        }).toList();
    }

    static Document normalize(Document input, WorkspaceService.Workspace workspace, List<WorkspaceRepository.PlanMember> members, Document base) {
        require(input != null, "请填写计划内容。");
        dates(input.mode(), input.start(), input.deadline());
        String goal = optional(input.goal(), 8000, "项目目标");
        var sources = sources(order(input.sources()).stream().map(source -> source == null ? null : new Ref(source.id(), source.number())).toList(), workspace);
        require(!sources.isEmpty() || !goal.isBlank(), "请关联定版需求或填写项目目标。");
        var sourceKeys = sources.stream().map(PlanModel::key).collect(Collectors.toSet());
        var iterations = iterations(input.mode(), order(input.iterations()));
        var iterationIds = iterations.stream().map(Iteration::id).collect(Collectors.toSet());
        var team = members.stream().collect(Collectors.toMap(WorkspaceRepository.PlanMember::id, Function.identity()));
        var old = base == null ? Map.<UUID, Task>of() : taskMap(base);
        var submitted = order(input.tasks());
        require(submitted.size() <= 300 && !submitted.contains(null), "每版最多维护 300 项任务。");
        var ids = new HashSet<UUID>();
        var tasks = new ArrayList<Task>();
        for (var task : submitted) {
            require(task.id() != null && ids.add(task.id()) && valid(task.name(), 160), "任务 ID 重复或任务名称无效。");
            tasks.add(task(task, input.mode(), sourceKeys, iterationIds, team, old.get(task.id())));
        }
        require(tasks.stream().allMatch(item -> ids.containsAll(item.dependencies())), "前置任务必须属于本版本。");
        return new Document(input.mode(), goal, input.start(), input.deadline(), sources, iterations, tasks);
    }

    private static List<Iteration> iterations(String mode, List<Iteration> input) {
        require(input.size() <= 80 && !input.contains(null), "每版最多维护 80 个有效迭代。");
        require(AGILE.equals(mode) || input.isEmpty(), "请在敏捷模式下安排迭代。");
        Set<UUID> ids = new HashSet<>();
        return input.stream().map(item -> {
            require(item.id() != null && ids.add(item.id()) && valid(item.name(), 100)
                            && item.start() != null && item.end() != null && !item.end().isBefore(item.start()),
                    "请核对迭代名称、编号和时间范围。");
            return new Iteration(item.id(), item.name().strip(), item.start(), item.end(), hours(item.capacity()));
        }).toList();
    }

    private static Task task(Task input, String mode, Set<String> sourceKeys, Set<UUID> iterations,
                             Map<Long, WorkspaceRepository.PlanMember> team, Task prior) {
        boolean agile = AGILE.equals(mode);
        String phase = optional(input.phase(), 80, "阶段");
        String milestone = optional(input.milestone(), 100, "里程碑");
        require(agile || !phase.isBlank() && !milestone.isBlank(), "请为瀑布任务填写阶段和里程碑。");
        require(input.iteration() == null || agile && iterations.contains(input.iteration()), "所选迭代不在本版本中。");
        if (input.start() == null || input.end() == null) {
            require(agile && input.iteration() == null && input.start() == null && input.end() == null, "请填写任务的计划开始和结束日期。");
        } else require(!input.end().isBefore(input.start()), "任务结束日期不能早于开始日期。");
        var memberIds = new HashSet<Long>();
        var assignments = new ArrayList<Assigned>();
        var members = order(input.assignees());
        require(members.size() <= 30, "单项任务最多分配 30 位责任人。");
        for (var member : members) {
            require(member != null && member.id() > 0 && memberIds.add(member.id()), "请检查责任人是否重复。");
            var current = team.get(member.id());
            if (current != null) assignments.add(new Assigned(current.id(), current.name()));
            else {
                var previous = prior == null ? null : prior.assignees().stream().filter(item -> item.id() == member.id()).findFirst().orElse(null);
                require(previous != null, "只能给具备当前项目权限的成员新增任务。");
                assignments.add(previous);
            }
        }
        Long lead = input.lead();
        require(lead == null || memberIds.contains(lead), "主负责人必须是任务责任人之一。");
        if (lead == null && assignments.size() == 1) lead = assignments.getFirst().id();
        var depends = order(input.dependencies());
        require(!depends.contains(null) && !depends.contains(input.id()) && new HashSet<>(depends).size() == depends.size(), "前置任务不可重复或指向自身。");
        var requires = order(input.requirements());
        require(!requires.contains(null) && sourceKeys.containsAll(requires) && new HashSet<>(requires).size() == requires.size(), "请选择本计划关联的需求版本。");
        String priority = input.priority() == null ? "normal" : input.priority();
        require(PRIORITIES.contains(priority), "任务优先级无效。");
        String initialStatus = input.initialStatus() == null ? TODO : input.initialStatus();
        require(STATUSES.contains(initialStatus), "任务初始状态无效。");
        return new Task(input.id(), input.name().strip(), phase, milestone, input.iteration(), priority, input.start(), input.end(),
                hours(input.estimatedHours()), assignments, lead, depends, requires, prior == null ? null : prior.legacyOwner(), initialStatus);
    }

    static List<Issue> issues(Document plan, List<WorkspaceRepository.PlanMember> participants) {
        var issues = new ArrayList<Issue>();
        Map<UUID, Task> tasks = taskMap(plan);
        var sprints = plan.iterations().stream().collect(Collectors.toMap(Iteration::id, Function.identity()));
        var members = participants.stream().map(WorkspaceRepository.PlanMember::id).collect(Collectors.toSet());
        if (cycle(tasks)) issues.add(new Issue("error", null, "任务存在循环依赖。请检查前置任务后再发布。"));
        for (var task : plan.tasks()) {
            String label = "「" + task.name() + "」";
            if (task.assignees().isEmpty()) issues.add(new Issue("warning", task.id(), label + "待指定责任人。"));
            else if (task.assignees().stream().anyMatch(member -> !members.contains(member.id()))) {
                issues.add(new Issue("warning", task.id(), label + "的责任人中有成员已离开项目。"));
            }
            if (task.start() == null) continue;
            if (task.start().isBefore(plan.start()) || task.end().isAfter(plan.deadline())) {
                issues.add(new Issue("warning", task.id(), label + "的排期超出项目起止日期。"));
            }
            var sprint = sprints.get(task.iteration());
            if (sprint != null && (task.start().isBefore(sprint.start()) || task.end().isAfter(sprint.end()))) {
                issues.add(new Issue("warning", task.id(), label + "的排期超出「" + sprint.name() + "」的时间范围。"));
            }
            for (UUID dependency : task.dependencies()) {
                var before = tasks.get(dependency);
                if (before != null && (before.end() == null || before.end().isAfter(task.start()))) {
                    issues.add(new Issue("warning", task.id(), label + "的前置任务「" + before.name() + "」尚未排期或晚于其开始。"));
                }
            }
        }
        for (var sprint : plan.iterations()) {
            BigDecimal planned = plan.tasks().stream().filter(task -> sprint.id().equals(task.iteration()))
                    .map(Task::estimatedHours).filter(Objects::nonNull).reduce(BigDecimal.ZERO, BigDecimal::add);
            if (sprint.capacity() != null && planned.compareTo(sprint.capacity()) > 0) {
                issues.add(new Issue("warning", null, "「" + sprint.name() + "」预估 " + planned.toPlainString()
                        + " 小时，超过可用工时 " + sprint.capacity().toPlainString() + " 小时。"));
            }
        }
        return issues;
    }

    private static boolean cycle(Map<UUID, Task> tasks) {
        var active = new HashSet<UUID>();
        var inspected = new HashSet<UUID>();
        return tasks.keySet().stream().anyMatch(id -> visitsCycle(id, tasks, active, inspected));
    }

    private static boolean visitsCycle(UUID id, Map<UUID, Task> tasks, Set<UUID> active, Set<UUID> inspected) {
        if (active.contains(id)) return true;
        if (!inspected.add(id)) return false;
        active.add(id);
        for (UUID before : tasks.get(id).dependencies()) {
            if (tasks.containsKey(before) && visitsCycle(before, tasks, active, inspected)) return true;
        }
        active.remove(id);
        return false;
    }

    static Map<UUID, Task> taskMap(Document input) {
        var result = new LinkedHashMap<UUID, Task>();
        input.tasks().forEach(task -> result.put(task.id(), task));
        return result;
    }

    static BigDecimal hours(BigDecimal value) {
        require(value == null || value.signum() >= 0 && value.scale() <= 2 && value.compareTo(MAX_HOURS) <= 0, "请检查工时，最多支持两位小数。");
        return value;
    }

    static String optional(String text, int max, String label) {
        require(text == null || text.length() <= max && text.indexOf(0) < 0, label + "内容格式或长度无效。");
        return text == null ? "" : text.strip();
    }

    static String key(WorkspaceService.Source source) { return source.id() + ":" + source.number(); }
    private static <T> List<T> order(List<T> list) { return list == null ? new ArrayList<>() : new ArrayList<>(list); }

    public record Ref(String id, int number) {}
    public record Assigned(long id, String name) {}
    public record Iteration(UUID id, String name, LocalDate start, LocalDate end, BigDecimal capacity) {}
    public record Task(UUID id, String name, String phase, String milestone, UUID iteration, String priority,
                       LocalDate start, LocalDate end, BigDecimal estimatedHours, List<Assigned> assignees, Long lead,
                       List<UUID> dependencies, List<String> requirements, String legacyOwner, String initialStatus) {}
    public record Document(String mode, String goal, LocalDate start, LocalDate deadline, List<WorkspaceService.Source> sources,
                           List<Iteration> iterations, List<Task> tasks) {}
    public record Issue(String severity, UUID task, String message) {}
}
