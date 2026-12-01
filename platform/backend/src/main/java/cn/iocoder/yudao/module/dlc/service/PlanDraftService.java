package cn.iocoder.yudao.module.dlc.service;

import cn.iocoder.yudao.framework.common.exception.ServiceException;
import org.springframework.stereotype.Service;
import tools.jackson.databind.JsonNode;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;

import static cn.iocoder.yudao.module.dlc.service.AiSettings.require;
import static cn.iocoder.yudao.module.dlc.service.AiSettings.valid;

@Service
public class PlanDraftService {
    private static final String GUIDE = """
            你正在进行项目计划补问。阅读模式、目标、定版需求、现有约束和已有答复，找出最影响排期的缺口。
            仅问 0 至 4 个尚未给出答案的具体问题。瀑布关注里程碑、验收和依赖，敏捷关注优先级、迭代目标和容量。
            只返回 {"questions":["谁负责验收？"]}。每条不超过 140 字。
            """;
    private static final String DRAFT = """
            你正在生成项目计划草案。使用输入指定的模式和交付目标。瀑布按阶段、里程碑、任务组织，敏捷明确待办池和迭代。
            按交付物拆出可执行任务，排期考虑依赖和迭代容量。前置任务在自身前完成，避免循环依赖。敏捷待办池可先不安排日期。
            责任人和主负责人仅填写输入中提供的成员账号 username，信息不足时用空数组。引用需求时使用输入提供的 key。
            修订计划时，同一任务优先保留 previousId 为历史任务 ID，新任务不要填写 previousId。
            只返回完整 JSON，包含 1 至 100 个 tasks。任务 key 唯一，依赖填写其他任务 key。日期格式 yyyy-MM-dd。
            格式 {"iterations":[{"key":"s1","name":"迭代 1","start":"2026-12-01","end":"2026-12-14","capacity":40}],
            "tasks":[{"key":"t1","name":"需求评审","phase":"分析","milestone":"范围确认","iteration":"s1",
            "priority":"normal","start":"2026-12-01","end":"2026-12-03","estimatedHours":8,
            "assignees":["username"],"lead":"username","dependencies":[],"requirements":["REQ-001:1"]}]}。
            瀑布使用空的 iterations，不填写任务 iteration；敏捷未排期任务可省略 iteration 和日期。
            """;

    private final ProjectPlanService plans;
    private final WorkspaceService workspaces;
    private final AiGeneration ai;

    PlanDraftService(ProjectPlanService plans, WorkspaceService workspaces, AiGeneration ai) {
        this.plans = plans;
        this.workspaces = workspaces;
        this.ai = ai;
    }

    public Guide guide(long tenant, long user, long project, Generate request) {
        var context = context(tenant, user, project, request);
        if (request.settings() == null) return new Guide(prompts(context.input()));
        var result = ai.generateProjectPlan(tenant, user, project, request.settings(), context.modelInput(), GUIDE, "questions", 0, 4);
        var questions = new LinkedHashSet<String>();
        for (var item : result.value().path("questions")) {
            if (item.isTextual() && valid(item.textValue(), 140)) questions.add(item.textValue().strip());
        }
        return new Guide(List.copyOf(questions));
    }

    public ProjectPlanService.State generate(long tenant, long user, long project, Generate request) {
        require(request != null && request.requestId() != null, "请刷新计划后重新提交生成。");
        var ctx = context(tenant, user, project, request);
        var existing = plans.savedRequest(tenant, user, project, request.requestId());
        if (existing != null) return existing;
        ProjectPlanService.Provenance trace = null;
        PlanModel.Document document;
        if (request.settings() == null) document = simulate(ctx);
        else {
            var result = ai.generateProjectPlan(tenant, user, project, request.settings(), ctx.modelInput(), DRAFT, "tasks", 1, 100);
            document = adapt(ctx, result.value());
            trace = new ProjectPlanService.Provenance(result.id(), result.model(), request.settings().template(), result.templateVersion(),
                    result.routeRevision(), result.citations().stream().map(ref ->
                            new ProjectPlanService.Evidence(ref.documentId(), ref.document(), ref.version(), ref.location())).toList(),
                    result.skills());
        }
        return plans.saveGenerated(tenant, user, project, new ProjectPlanService.Save(request.requestId(), ctx.state().latestVersion(),
                request.basedOn(), document, request.settings() == null ? "模拟生成的计划草案" : "AI 生成的计划草案"), trace);
    }

    private Context context(long tenant, long user, long project, Generate request) {
        require(request != null && request.input() != null, "请填写计划生成信息。");
        var input = request.input();
        PlanModel.dates(input.mode(), input.start(), input.deadline());
        var state = plans.get(tenant, user, project, request.basedOn());
        if ("viewer".equals(state.access())) throw new ServiceException(403, "当前账号仅可查看项目计划。");
        var workspace = workspaces.view(tenant, user, project).workspace();
        var sources = PlanModel.sources(input.sources(), workspace);
        String goal = PlanModel.optional(input.goal(), 8000, "项目目标");
        require(!sources.isEmpty() || !goal.isBlank(), "请关联定版需求或填写项目目标。");
        require(input.sprintDays() == null || input.sprintDays() >= 1 && input.sprintDays() <= 60, "迭代周期须为 1 至 60 天。");
        PlanModel.hours(input.capacity());
        var data = new LinkedHashMap<String, Object>();
        data.put("mode", input.mode());
        data.put("goal", goal);
        data.put("start", input.start());
        data.put("deadline", input.deadline());
        data.put("constraints", PlanModel.optional(input.constraints(), 4000, "交付约束或补充说明"));
        data.put("sprintDays", input.sprintDays());
        data.put("capacity", input.capacity());
        var answers = input.answers() == null ? List.<Answer>of() : input.answers();
        require(answers.size() <= 4 && answers.stream().allMatch(item -> item != null && valid(item.question(), 140)), "请核对计划补问信息。");
        data.put("answers", answers.stream().map(item -> Map.of("question", item.question(),
                "answer", PlanModel.optional(item.answer(), 1000, "补问答复"))).toList());
        data.put("members", state.members().stream().map(item -> Map.of("username", item.username(), "name", item.name())).toList());
        data.put("requirements", sources.stream().map(source -> {
            var requirement = workspace.requirements().stream().filter(item -> item.id().equals(source.id())).findFirst().orElseThrow();
            var version = requirement.versions().stream().filter(item -> item.number() == source.number()).findFirst().orElseThrow();
            return Map.of("key", PlanModel.key(source), "title", source.title(), "fields", version.fields());
        }).toList());
        PlanModel.Document prior = request.basedOn() == null ? null : state.selected().document();
        if (prior != null) data.put("previousPlan", prior);
        return new Context(input, state, sources, prior, data);
    }

    private static List<String> prompts(Input input) {
        if (PlanModel.AGILE.equals(input.mode())) {
            return List.of("首个迭代最重要的交付目标是什么？", "哪些需求或任务需要优先完成？",
                    "有哪些依赖或成员可用工时需要考虑？");
        }
        return List.of("必须按期完成的里程碑和验收节点有哪些？", "有哪些前置工作或外部依赖？",
                "哪些交付物已经明确了责任人和验收人？");
    }

    private static PlanModel.Document simulate(Context ctx) {
        var input = ctx.input();
        var iterations = new ArrayList<PlanModel.Iteration>();
        boolean agile = PlanModel.AGILE.equals(input.mode());
        if (agile) {
            long length = input.sprintDays() == null ? 14 : input.sprintDays();
            LocalDate first = input.start();
            for (int number = 1; number <= 80 && !first.isAfter(input.deadline()); number++) {
                LocalDate end = earlier(first.plusDays(length - 1), input.deadline());
                iterations.add(new PlanModel.Iteration(UUID.randomUUID(), "迭代 " + number, first, end, input.capacity()));
                first = end.plusDays(1);
            }
        }
        var tasks = new ArrayList<PlanModel.Task>();
        if (ctx.previous() != null && ctx.previous().mode().equals(input.mode())) {
            // A local draft starts from the chosen revision; it does not invent replacements or lose execution identities.
            tasks.addAll(ctx.previous().tasks().stream().map(task -> retainSources(task, ctx.sources())).toList());
            iterations = new ArrayList<>(ctx.previous().iterations());
        } else if (agile) {
            var first = iterations.getFirst();
            tasks.add(simulatedTask("梳理首期目标与验收条件", "准备", "迭代启动", first.id(), first.start(), first.start(), List.of(), ctx.sources()));
            for (var source : ctx.sources()) {
                tasks.add(simulatedTask("实现与验证 · " + source.title(), "", "", null, null, null, List.of(), List.of(source)));
            }
            if (ctx.sources().isEmpty()) tasks.add(simulatedTask("拆解业务目标与候选交付项", "", "", null, null, null, List.of(), List.of()));
        } else {
            String[] names = { "需求评审与范围确认", "方案与交互评审", "核心交付与联调", "验收与交付准备" };
            String[] phases = { "需求分析", "方案设计", "开发实施", "验收交付" };
            String[] milestones = { "范围确认", "设计确认", "联调完成", "验收完成" };
            long days = java.time.temporal.ChronoUnit.DAYS.between(input.start(), input.deadline());
            for (int i = 0; i < names.length; i++) {
                var previous = i == 0 ? List.<UUID>of() : List.of(tasks.getLast().id());
                tasks.add(simulatedTask(names[i], phases[i], milestones[i], null, input.start().plusDays(days * i / 4),
                        input.start().plusDays(days * (i + 1) / 4), previous, ctx.sources()));
            }
        }
        return document(ctx, iterations, tasks);
    }

    private static PlanModel.Task retainSources(PlanModel.Task task, List<WorkspaceService.Source> sources) {
        var valid = sources.stream().map(PlanModel::key).collect(Collectors.toSet());
        return new PlanModel.Task(task.id(), task.name(), task.phase(), task.milestone(), task.iteration(), task.priority(),
                task.start(), task.end(), task.estimatedHours(), task.assignees(), task.lead(), task.dependencies(),
                task.requirements().stream().filter(valid::contains).toList(), task.legacyOwner(), task.initialStatus());
    }

    private static PlanModel.Document adapt(Context ctx, JsonNode root) {
        var input = ctx.input();
        boolean agile = PlanModel.AGILE.equals(input.mode());
        var iterations = new LinkedHashMap<String, PlanModel.Iteration>();
        if (agile) for (var row : root.path("iterations")) {
            if (iterations.size() >= 80) break;
            String key = value(row, "key", String.valueOf(iterations.size() + 1), 80);
            var first = date(row.path("start"), input.start());
            var last = date(row.path("end"), earlier(first.plusDays(input.sprintDays() == null ? 13 : input.sprintDays() - 1), input.deadline()));
            if (last.isBefore(first)) last = first;
            iterations.putIfAbsent(key, new PlanModel.Iteration(UUID.randomUUID(), value(row, "name", "迭代 " + (iterations.size() + 1), 100),
                    first, last, numeric(row.path("capacity"), input.capacity())));
        }
        var identities = new LinkedHashMap<String, UUID>();
        var rows = new LinkedHashMap<String, JsonNode>();
        var reused = new HashSet<UUID>();
        var prior = ctx.previous() == null ? Map.<UUID, PlanModel.Task>of() : PlanModel.taskMap(ctx.previous());
        int index = 0;
        for (var raw : root.path("tasks")) {
            index++;
            if (!raw.isObject()) continue;
            String key = value(raw, "key", "task-" + index, 80);
            if (rows.containsKey(key)) continue;
            rows.put(key, raw);
            UUID previous = previous(raw, prior);
            identities.put(key, previous != null && reused.add(previous) ? previous : UUID.randomUUID());
        }
        require(!rows.isEmpty(), "模型没有返回有效的计划任务，请调整信息后重试。");
        var tasks = rows.entrySet().stream().map(entry -> adaptTask(ctx, entry.getValue(), identities.get(entry.getKey()), identities, iterations,
                prior.get(identities.get(entry.getKey())))).toList();
        return document(ctx, List.copyOf(iterations.values()), tasks);
    }

    private static PlanModel.Task adaptTask(Context ctx, JsonNode raw, UUID id, Map<String, UUID> identities,
                                           Map<String, PlanModel.Iteration> iterations, PlanModel.Task prior) {
        var input = ctx.input();
        var iteration = iterations.get(raw.path("iteration").asText());
        boolean backlog = PlanModel.AGILE.equals(input.mode()) && iteration == null;
        LocalDate begin = date(raw.path("start"), backlog ? null : iteration == null ? input.start() : iteration.start());
        LocalDate end = date(raw.path("end"), begin == null ? null : iteration == null ? begin : iteration.end());
        if (begin == null && end != null) begin = end;
        if (begin != null && (end == null || end.isBefore(begin))) end = begin;
        var names = new LinkedHashSet<>(strings(raw.path("assignees")));
        if (raw.path("owner").isTextual()) names.add(raw.path("owner").asText());
        var assigned = ctx.state().members().stream().filter(item -> names.contains(item.username()) || names.contains(item.name()))
                .map(item -> new PlanModel.Assigned(item.id(), item.name())).limit(30).toList();
        if (assigned.isEmpty() && prior != null) assigned = prior.assignees();
        String leadName = raw.path("lead").asText();
        Long lead = ctx.state().members().stream().filter(item -> item.username().equals(leadName) || item.name().equals(leadName))
                .map(WorkspaceRepository.PlanMember::id).findFirst().orElse(prior == null ? null : prior.lead());
        Long proposedLead = lead;
        if (lead != null && assigned.stream().noneMatch(item -> item.id() == proposedLead)) lead = null;
        var dependencies = strings(raw.path("dependencies")).stream().map(identities::get).filter(Objects::nonNull)
                .filter(item -> !item.equals(id)).distinct().toList();
        var available = ctx.sources().stream().map(PlanModel::key).collect(Collectors.toSet());
        var requirements = strings(raw.path("requirements")).stream().filter(available::contains).distinct().toList();
        String milestone = value(raw, "milestone", backlog ? "" : "计划交付", 100);
        String phase = value(raw, "phase", PlanModel.WATERFALL.equals(input.mode()) ? "交付实施" : "", 80);
        String priority = raw.path("priority").asText("").toLowerCase(Locale.ROOT);
        return new PlanModel.Task(id, value(raw, "name", "待确认任务", 160), phase, milestone,
                iteration == null ? null : iteration.id(), PlanModel.PRIORITIES.contains(priority) ? priority : "normal", begin, end,
                numeric(raw.path("estimatedHours"), prior == null ? null : prior.estimatedHours()), assigned, lead, dependencies, requirements, null,
                prior == null ? PlanModel.TODO : prior.initialStatus());
    }

    private static UUID previous(JsonNode input, Map<UUID, PlanModel.Task> existing) {
        try {
            var match = UUID.fromString(input.path("previousId").asText());
            if (existing.containsKey(match)) return match;
        } catch (IllegalArgumentException ignored) { /* Match unambiguous historical names when a model omits the ID. */ }
        List<UUID> names = existing.values().stream().filter(task -> task.name().equals(input.path("name").asText()))
                .map(PlanModel.Task::id).limit(2).toList();
        return names.size() == 1 ? names.getFirst() : null;
    }

    private static PlanModel.Task simulatedTask(String name, String phase, String milestone, UUID sprint, LocalDate start, LocalDate end,
                                                List<UUID> dependencies, List<WorkspaceService.Source> sources) {
        return new PlanModel.Task(UUID.randomUUID(), name, phase, milestone, sprint, "normal", start, end, null, List.of(), null,
                dependencies, sources.stream().map(PlanModel::key).toList(), null, PlanModel.TODO);
    }

    private static PlanModel.Document document(Context ctx, List<PlanModel.Iteration> iterations, List<PlanModel.Task> tasks) {
        var input = ctx.input();
        return new PlanModel.Document(input.mode(), input.goal(), input.start(), input.deadline(), ctx.sources(), iterations, tasks);
    }
    private static LocalDate earlier(LocalDate a, LocalDate b) { return a.isBefore(b) ? a : b; }
    private static LocalDate date(JsonNode node, LocalDate fallback) {
        try { return node.isTextual() ? LocalDate.parse(node.textValue()) : fallback; }
        catch (java.time.DateTimeException ignored) { return fallback; }
    }
    private static BigDecimal numeric(JsonNode node, BigDecimal fallback) {
        BigDecimal value = node.isNumber() ? node.decimalValue() : null;
        if (value == null || value.signum() < 0 || value.compareTo(BigDecimal.valueOf(100000)) > 0) return fallback;
        return value.scale() <= 2 ? value : value.setScale(2, java.math.RoundingMode.HALF_UP);
    }
    private static List<String> strings(JsonNode list) {
        var result = new ArrayList<String>();
        if (list.isArray()) for (var item : list) if (item.isTextual()) result.add(item.textValue());
        return result;
    }
    private static String value(JsonNode row, String key, String fallback, int max) {
        String found = row.path(key).asText("").strip();
        return valid(found, max) ? found : fallback;
    }

    public record Answer(String question, String answer) {}
    public record Input(String mode, String goal, LocalDate start, LocalDate deadline, List<PlanModel.Ref> sources,
                        String constraints, Integer sprintDays, BigDecimal capacity, List<Answer> answers) {}
    public record Generate(UUID requestId, Integer basedOn, Input input, AiGeneration.Request settings) {}
    public record Guide(List<String> questions) {}
    private record Context(Input input, ProjectPlanService.State state, List<WorkspaceService.Source> sources,
                           PlanModel.Document previous, Map<String, Object> modelInput) {}
}
