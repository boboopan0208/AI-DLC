package cn.iocoder.yudao.module.dlc.service;

import cn.iocoder.yudao.framework.common.exception.ServiceException;
import cn.iocoder.yudao.framework.common.util.json.JsonUtils;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.multipart.MultipartFile;
import tools.jackson.databind.JsonNode;

import java.io.IOException;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.format.DateTimeParseException;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

@Service
public class WorkspaceService {

    private static final List<String> SECTIONS = List.of("goal", "scope", "acceptance", "questions");
    private static final Set<String> STATES = Set.of("待开始", "进行中", "已完成");
    private static final Set<String> COMPLEXITIES = Set.of("简版", "标准版", "详细版");
    private static final ZoneId BUSINESS_ZONE = ZoneId.of("Asia/Shanghai");
    private final WorkspaceRepository repository;
    private final AiUsage usage;

    public WorkspaceService(WorkspaceRepository repository, AiUsage usage) {
        this.repository = repository;
        this.usage = usage;
    }

    @Transactional
    public View view(long tenant, long user, long project) {
        var actor = repository.access(tenant, user, project);
        var document = load(project);
        if ("viewer".equals(actor.access()) && document.plan() != null && document.plan().publishedAt() == null
                && repository.hasVersionedPlan(project)) {
            document = new Workspace(document.revision(), document.requirements(), document.prototypes(), null);
        }
        return new View(actor.access(), repository.members(project), document, actor.allowExternalAi());
    }

    @Transactional
    public View change(long tenant, long user, long project, Command command) {
        var actor = repository.access(tenant, user, project);
        if ("viewer".equals(actor.access())) throw new ServiceException(403, "当前账号仅可查看项目。");
        Workspace workspace = load(project);
        if (command.revision() != workspace.revision()) {
            throw new ServiceException(409, "项目内容已更新。请保留当前编辑内容，刷新后重试。");
        }
        JsonNode data = command.data();
        if (command.action() == null || data == null || !data.isObject()) throw badRequest("请提供有效的操作参数。");
        if (Set.of("create-plan", "revise-plan", "save-task", "publish-plan", "set-plan-source").contains(command.action())
                && repository.hasVersionedPlan(project)) {
            throw new ServiceException(409, "此项目已启用计划版本管理，请在项目计划工作台操作。");
        }
        String resultId = text(data, "generation", 36, false);
        String purpose = switch (command.action()) {
            case "create-requirement" -> "requirement";
            case "create-prototype" -> "prototype";
            case "create-plan", "revise-plan" -> "plan";
            default -> null;
        };
        if (!resultId.isEmpty() && purpose == null) throw badRequest("当前操作无法采纳生成结果。");
        JsonNode generated = resultId.isEmpty() ? null : usage.adopt(tenant, project, user, uuid(resultId), purpose);
        Plan plan = workspace.plan();
        boolean allowExternalAi = actor.allowExternalAi();
        switch (command.action()) {
            case "create-requirement", "create-prd-document" -> createRequirement(project, workspace.requirements(), data, generated,
                    "create-prd-document".equals(command.action()));
            case "save-draft", "start-revision", "publish-requirement" ->
                    changeRequirement(workspace.requirements(), command.action(), data, actor);
            case "create-prototype", "create-prototype-file" -> createPrototype(workspace, data, generated,
                    "create-prototype-file".equals(command.action()));
            case "save-prototype-page" -> savePrototypePage(workspace.prototypes(), data);
            case "create-plan" -> {
                if (plan != null) throw new ServiceException(409, "已有项目计划，请在现有计划上调整。");
                plan = createPlan(source(workspace, data), date(data, "start"), date(data, "deadline"), actor.name(), generated);
            }
            case "revise-plan" -> {
                if (plan == null || generated == null) throw badRequest("请选择现有计划并先生成新的计划草案。");
                if (plan.publishedAt() != null) requireOwner(actor);
                plan = createPlan(source(workspace, data), date(data, "start"), date(data, "deadline"), actor.name(), generated);
            }
            case "save-task", "publish-plan", "set-plan-source" -> plan = changePlan(workspace, command.action(), data, actor);
            case "share" -> {
                requireOwner(actor);
                repository.share(project, tenant, user, text(data, "username", 30, true),
                        option(data, "access", Set.of("editor", "viewer", "remove")));
            }
            case "set-external-ai" -> {
                requireOwner(actor);
                if (!data.path("enabled").isBoolean()) throw badRequest("请选择是否允许公网 AI。");
                allowExternalAi = data.path("enabled").asBoolean();
                repository.allowExternal(project, allowExternalAi);
            }
            default -> throw badRequest("不支持的项目操作。");
        }
        var changed = new Workspace(workspace.revision() + 1, workspace.requirements(), workspace.prototypes(), plan);
        repository.save(project, JsonUtils.toJsonString(changed));
        if (generated != null) {
            String artifact = switch (purpose) {
                case "requirement" -> changed.requirements().getFirst().id();
                case "prototype" -> changed.prototypes().getFirst().id().toString();
                default -> "plan";
            };
            usage.attach(uuid(resultId), artifact);
        }
        return new View(actor.access(), repository.members(project), changed, allowExternalAi);
    }

    @Transactional
    public AttachmentInfo upload(long tenant, long user, long project, MultipartFile file) throws IOException {
        var actor = repository.access(tenant, user, project);
        if ("viewer".equals(actor.access())) throw new ServiceException(403, "当前账号仅可查看项目。");
        String name = file.getOriginalFilename();
        if (name == null || name.length() > 180 || name.contains("/") || name.contains("\\")
                || name.chars().anyMatch(Character::isISOControl) || file.isEmpty() || file.getSize() > 4 * 1024 * 1024
                || !name.toLowerCase(Locale.ROOT).matches(".+\\.(txt|md|csv|docx|pdf|xlsx|pptx|html?|png|jpe?g)")) {
            throw badRequest("请选择 4 MB 以内的文档、HTML 或 PNG/JPEG 图片。");
        }
        var attachment = new WorkspaceRepository.Attachment(UUID.randomUUID(), name, file.getBytes());
        repository.addAttachment(project, attachment);
        return new AttachmentInfo(attachment.id(), attachment.name());
    }

    @Transactional
    public WorkspaceRepository.Attachment download(long tenant, long user, long project, UUID id) {
        repository.access(tenant, user, project);
        return repository.attachment(project, id);
    }

    @Transactional
    public String material(long tenant, long user, long project, UUID id, boolean fullDocument) {
        repository.access(tenant, user, project);
        return DocumentMaterial.extract(repository.attachment(project, id), fullDocument);
    }

    Workspace load(long project) {
        String stored = repository.document(project);
        return stored == null ? new Workspace(0, new ArrayList<>(), new ArrayList<>(), null)
                : JsonUtils.parseObject(stored, Workspace.class);
    }

    private void createRequirement(long project, List<Requirement> requirements, JsonNode data, JsonNode generated, boolean fileOnly) {
        String title = text(data, "title", 120, true);
        String brief = text(data, "brief", 10000, false);
        String projectType = option(data, "projectType", Set.of("企业应用", "数据平台", "移动应用", "其他"));
        String industry = option(data, "industry", Set.of("通用", "制造", "金融", "零售", "政企", "其他"));
        String complexity = option(data, "complexity", COMPLEXITIES);
        String attachmentId = text(data, "attachment", 36, false);
        AttachmentInfo attachment = null;
        String material = brief;
        if (!attachmentId.isEmpty()) {
            var file = repository.attachment(project, uuid(attachmentId));
            attachment = new AttachmentInfo(file.id(), file.name());
            if (material.isEmpty() && !fileOnly) material = DocumentMaterial.extract(file);
        }
        if (material.isEmpty() && attachment == null) throw badRequest("请输入需求简述或上传来源素材。");
        var fields = new LinkedHashMap<String, String>();
        fields.put("goal", excerpt(material, 8000));
        fields.put("scope", "%s · %s。围绕「%s」梳理入口、办理角色和结果反馈。%s".formatted(projectType, industry, title,
                "详细版".equals(complexity) ? "\n评审时补全字段校验、异常分支和权限边界。" : ""));
        fields.put("acceptance", "用户可在授权范围内完成主流程并查看结果；必填项缺失时给出明确提示。"
                + ("简版".equals(complexity) ? "" : "\n覆盖成功、失败和越权访问场景。"));
        fields.put("questions", "确认业务负责人、数据来源及验收口径。"
                + ("详细版".equals(complexity) ? "\n确认异常回退、留痕和上线依赖。" : ""));
        requirements.addFirst(new Requirement("REQ-%03d".formatted(requirements.size() + 1), title, brief,
                projectType, industry, complexity, attachment, fileOnly ? null : generated == null ? fields : fields(generated), new ArrayList<>(), null));
    }

    private void changeRequirement(List<Requirement> requirements, String action, JsonNode data, WorkspaceRepository.Actor actor) {
        var current = requirement(requirements, text(data, "id", 30, true));
        Map<String, String> draft = current.draft();
        Integer currentVersion = current.currentVersion();
        switch (action) {
            case "save-draft" -> {
                if (draft == null) throw badRequest("请先创建修订草稿。");
                draft = editFields(draft, data.get("fields"));
            }
            case "start-revision" -> {
                if (draft != null || current.versions().isEmpty()) throw badRequest("该需求尚有可用草稿。");
                int number = data.path("number").isIntegralNumber() ? integer(data, "number") : current.currentNumber();
                draft = new LinkedHashMap<>(current.versions().stream().filter(item -> item.number() == number)
                        .findFirst().orElseThrow(() -> badRequest("找不到该定稿版本。")).fields());
            }
            case "publish-requirement" -> {
                requireOwner(actor);
                if (draft == null) throw badRequest("没有可确认的草稿。");
                Map<String, String> published = editFields(draft, data.get("fields"));
                currentVersion = current.versions().size() + 1;
                current.versions().addFirst(new Version(currentVersion, published,
                        LocalDate.now(BUSINESS_ZONE).toString(), actor.name(), null));
                draft = null;
            }
        }
        requirements.set(requirements.indexOf(current), new Requirement(current.id(), current.title(), current.brief(),
                current.projectType(), current.industry(), current.complexity(), current.attachment(), draft, current.versions(), currentVersion));
    }

    @Transactional
    public int publishDocument(long tenant, long user, long project, String id, Map<String, String> content, Integer publishedNumber, UUID fileId) {
        var actor = repository.access(tenant, user, project);
        requireOwner(actor);
        Workspace workspace = load(project);
        var current = requirement(workspace.requirements(), id);
        int number = publishedNumber == null ? current.versions().size() + 1 : publishedNumber;
        if (publishedNumber == null) {
            current.versions().addFirst(new Version(number, content, LocalDate.now(BUSINESS_ZONE).toString(), actor.name(), fileId));
        }
        workspace.requirements().set(workspace.requirements().indexOf(current), new Requirement(current.id(), current.title(), current.brief(),
                current.projectType(), current.industry(), current.complexity(), current.attachment(), current.draft(), current.versions(), number));
        repository.save(project, JsonUtils.toJsonString(new Workspace(workspace.revision() + 1, workspace.requirements(), workspace.prototypes(), workspace.plan())));
        return number;
    }

    private Map<String, String> fields(JsonNode input) {
        var fields = new LinkedHashMap<String, String>();
        for (String section : SECTIONS) fields.put(section, text(input, section, 10000, true));
        return fields;
    }

    private Map<String, String> editFields(Map<String, String> draft, JsonNode input) {
        var updated = new LinkedHashMap<>(draft);
        updated.putAll(fields(input));
        for (String section : draft.keySet()) {
            if (!SECTIONS.contains(section) && input.has(section)) updated.put(section, text(input, section, 10000, true));
        }
        return updated;
    }

    private void createPrototype(Workspace workspace, JsonNode data, JsonNode generated, boolean fileOnly) {
        Source source = source(workspace, data);
        String goal = requirement(workspace.requirements(), source.id()).versions().stream()
                .filter(version -> version.number() == source.number()).findFirst().orElseThrow().fields().get("goal");
        var pages = new ArrayList<>(List.of(
                new Page("提交申请", excerpt(goal, 180), "申请事项", "提交申请"),
                new Page("处理审批", "确认「" + source.title() + "」申请信息后处理。", "申请事项", "同意审批"),
                new Page("查看结果", "「" + source.title() + "」申请已完成审批。", "已通过", "返回申请")));
        if (generated != null) {
            verifySource(source, generated);
            pages.clear();
            generated.path("pages").forEach(page -> pages.add(new Page(page.path("name").asText(), page.path("body").asText(),
                    page.path("field").asText(), page.path("action").asText())));
        }
        var style = data.hasNonNull("style") ? PrototypeStyle.checked(JsonUtils.parseObject(data.path("style").toString(), PrototypeStyle.class)) : null;
        workspace.prototypes().addFirst(new Prototype(UUID.randomUUID(), text(data, "name", 120, true), source, fileOnly ? List.of() : pages, style));
    }

    private void savePrototypePage(List<Prototype> prototypes, JsonNode data) {
        UUID id = uuid(text(data, "id", 36, true));
        var prototype = prototypes.stream().filter(item -> item.id().equals(id)).findFirst()
                .orElseThrow(() -> badRequest("找不到原型。"));
        int index = integer(data, "index");
        if (index < 0 || index >= prototype.pages().size()) throw badRequest("找不到原型页面。");
        prototype.pages().set(index, new Page(text(data, "name", 60, true), text(data, "body", 1000, true), text(data, "field", 35, true),
                text(data, "action", 30, true)));
    }

    private Plan createPlan(Source source, LocalDate start, LocalDate deadline, String owner, JsonNode generated) {
        if (deadline.isBefore(start)) throw badRequest("目标交付日不能早于项目开始日期。");
        long days = ChronoUnit.DAYS.between(start, deadline);
        LocalDate review = start.plusDays(days / 5);
        LocalDate design = start.plusDays(days * 2 / 5);
        LocalDate delivery = start.plusDays(days * 4 / 5);
        var tasks = new ArrayList<>(List.of(
                task("需求评审与范围确认 · " + source.title(), "需求评审", owner, start, review),
                task("原型设计与流程评审", "设计确认", owner, review, design),
                task("核心功能开发与联调", "研发交付", owner, design, delivery),
                task("测试验收与交付准备", "验收交付", owner, delivery, deadline)));
        if (generated != null) {
            verifySource(source, generated);
            if (!start.toString().equals(generated.path("start").asText()) || !deadline.toString().equals(generated.path("deadline").asText())) {
                throw badRequest("计划日期已变更，请重新生成。");
            }
            tasks.clear();
            generated.path("tasks").forEach(item -> tasks.add(task(item.path("name").asText(), item.path("milestone").asText(),
                    item.path("owner").asText(), date(item, "start"), date(item, "end"))));
        }
        return new Plan(source, start.toString(), deadline.toString(), tasks, null);
    }

    private Task task(String name, String milestone, String owner, LocalDate start, LocalDate end) {
        return new Task(UUID.randomUUID(), name, milestone, owner, start.toString(), end.toString(), "待开始");
    }

    private Plan changePlan(Workspace workspace, String action, JsonNode data, WorkspaceRepository.Actor actor) {
        Plan plan = workspace.plan();
        if (plan == null) throw badRequest("请先生成项目计划。");
        if ("publish-plan".equals(action)) {
            requireOwner(actor);
            return new Plan(plan.source(), plan.start(), plan.deadline(), plan.tasks(), LocalDate.now(BUSINESS_ZONE).toString());
        }
        if ("set-plan-source".equals(action)) {
            return new Plan(source(workspace, data), plan.start(), plan.deadline(), plan.tasks(), null);
        }
        String id = text(data, "id", 36, false);
        LocalDate start = date(data, "start");
        LocalDate end = date(data, "end");
        if (start.isBefore(LocalDate.parse(plan.start())) || end.isBefore(start)) {
            throw badRequest("任务日期需要位于项目开始之后，且结束日期不能早于开始日期。");
        }
        var changed = new Task(id.isEmpty() ? UUID.randomUUID() : uuid(id), text(data, "name", 160, true),
                text(data, "milestone", 50, true), text(data, "owner", 60, true), start.toString(), end.toString(),
                option(data, "status", STATES));
        String publishedAt = null;
        if (id.isEmpty()) {
            plan.tasks().add(changed);
        } else {
            Task previous = plan.tasks().stream().filter(task -> task.id().equals(changed.id())).findFirst()
                    .orElseThrow(() -> badRequest("找不到任务。"));
            var previousWithNewStatus = new Task(previous.id(), previous.name(), previous.milestone(), previous.owner(),
                    previous.start(), previous.end(), changed.status());
            if (previousWithNewStatus.equals(changed)) publishedAt = plan.publishedAt();
            plan.tasks().set(plan.tasks().indexOf(previous), changed);
        }
        return new Plan(plan.source(), plan.start(), plan.deadline(), plan.tasks(), publishedAt);
    }

    private Source source(Workspace workspace, JsonNode data) {
        var requirement = requirement(workspace.requirements(), text(data, "id", 30, true));
        int number = integer(data, "number");
        if (requirement.versions().stream().noneMatch(version -> version.number() == number)) {
            throw badRequest("请选择已定版的需求版本。");
        }
        return new Source(requirement.id(), number, requirement.title());
    }

    private Requirement requirement(List<Requirement> requirements, String id) {
        return requirements.stream().filter(item -> item.id().equals(id)).findFirst()
                .orElseThrow(() -> badRequest("找不到项目需求。"));
    }

    private static void requireOwner(WorkspaceRepository.Actor actor) {
        if (!"owner".equals(actor.access())) throw new ServiceException(403, "只有项目负责人可以执行该操作。");
    }

    private static int integer(JsonNode data, String key) {
        JsonNode value = data.path(key);
        if (!value.isIntegralNumber() || !value.canConvertToInt()) throw badRequest("请选择有效的编号。");
        return value.intValue();
    }

    private static String text(JsonNode data, String key, int max, boolean required) {
        JsonNode value = data == null ? null : data.get(key);
        if (value != null && !value.isTextual() && !value.isNull()) throw badRequest("字段格式不正确：" + key);
        String cleaned = value == null || value.isNull() ? "" : value.asText().strip();
        if (cleaned.length() > max || (required && cleaned.isEmpty()) || cleaned.indexOf(0) >= 0) {
            throw badRequest("请检查必填项及字数限制：" + key);
        }
        return cleaned;
    }

    private static String option(JsonNode data, String key, Set<String> choices) {
        String value = text(data, key, 30, true);
        if (!choices.contains(value)) throw badRequest("请选择有效选项：" + key);
        return value;
    }

    private static UUID uuid(String value) {
        try {
            return UUID.fromString(value);
        } catch (IllegalArgumentException exception) {
            throw badRequest("无效的记录编号。");
        }
    }

    private static LocalDate date(JsonNode data, String key) {
        try {
            return LocalDate.parse(text(data, key, 10, true));
        } catch (DateTimeParseException exception) {
            throw badRequest("请输入有效日期。");
        }
    }

    private static ServiceException badRequest(String message) {
        return new ServiceException(400, message);
    }

    private static String excerpt(String text, int limit) {
        int end = Math.min(text.length(), limit);
        if (end < text.length() && Character.isHighSurrogate(text.charAt(end - 1))) end--;
        return text.substring(0, end);
    }

    private static void verifySource(Source source, JsonNode generated) {
        if (!source.id().equals(generated.path("source").asText()) || source.number() != generated.path("sourceVersion").asInt()) {
            throw badRequest("来源需求版本已变更，请重新生成。");
        }
    }

    public record Command(long revision, String action, JsonNode data) {}
    public record View(String access, List<WorkspaceRepository.Member> members, Workspace workspace, boolean allowExternalAi) {}
    public record Workspace(long revision, List<Requirement> requirements, List<Prototype> prototypes, Plan plan) {}
    public record AttachmentInfo(UUID id, String name) {}
    public record Requirement(String id, String title, String brief, String projectType, String industry, String complexity,
                              AttachmentInfo attachment, Map<String, String> draft, List<Version> versions, Integer currentVersion) {
        int currentNumber() { return currentVersion == null ? versions.getFirst().number() : currentVersion; }
    }
    public record Version(int number, Map<String, String> fields, String date, String author, UUID fileId) {}
    public record Source(String id, int number, String title) {}
    public record Prototype(UUID id, String name, Source source, List<Page> pages, PrototypeStyle style) {}
    public record Page(String name, String body, String field, String action) {}
    public record Plan(Source source, String start, String deadline, List<Task> tasks, String publishedAt) {}
    public record Task(UUID id, String name, String milestone, String owner, String start, String end, String status) {}
}
