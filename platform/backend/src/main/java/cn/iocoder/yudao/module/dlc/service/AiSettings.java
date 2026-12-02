package cn.iocoder.yudao.module.dlc.service;

import cn.iocoder.yudao.framework.common.exception.ServiceException;
import cn.iocoder.yudao.framework.common.util.json.JsonUtils;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import javax.sql.DataSource;
import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import java.util.regex.Pattern;
import java.util.stream.Stream;

@Service
public class AiSettings {

    public static final List<String> MODULES = List.of("projects", "requirements", "prototypes", "plan");
    private static final List<String> NAVIGATION = List.of("home", "delivery", "knowledge", "sales", "operations", "company", "system", "infrastructure", "workflow");
    public static final Set<String> PURPOSES = Set.of("requirement", "prototype", "plan", "quote", "proposal", "operations");
    private static final Set<String> SOURCES = Set.of("openai", "ollama", "ollama_chat", "vllm", "anthropic", "gemini");
    private static final Set<String> MODEL_USES = Set.of("requirement", "prototype", "plan", "quote", "proposal", "operations", "knowledge", "vision", "code", "testing", "polish");
    private static final List<Template> DEFAULT_TEMPLATES = List.of(
            officeTemplate(1, "quote", "xlsx", "标准企业报价单", "整理采购范围、服务交付内容、报价假设、有效期和待确认项。只使用输入中明确的交付条件。"),
            officeTemplate(2, "proposal", "pptx", "企业售前方案", "按客户现状和目标、方案架构、实施计划、交付里程碑、可核验案例和风险整理汇报提纲。"),
            officeTemplate(3, "operations", "docx", "运维服务月报", "按服务概况、指标、巡检与工单、故障和变更、风险、改进计划编写正式报告。保留已核实的结论和数据来源。"),
            officeTemplate(4, "operations", "pptx", "运维服务回顾", "按周期总结、服务指标、重点事件、改进建议与后续事项整理汇报。每页表达一项主题，使用简短条目。"),
            officeTemplate(5, "plan", null, "企业项目计划", "根据交付目标、定版需求、团队资源和风险编制可执行的项目计划。区分承诺事项和待确认事项。"),
            officeTemplate(6, "prototype", null, "企业高保真交互原型", "按定稿需求设计可演示的完整业务工作台。关键操作需要更新合成数据，并在关联页面展示变更。"),
            officeTemplate(7, "proposal", "pptx", "定稿原型转售前 PPTX", "基于指定定稿原型和关联需求编排售前汇报。逐页写清业务结论、可演示的操作及采用的原型页面。"));
    private static final Pattern CREDENTIAL_SHAPE = Pattern.compile("(?i)(?:sk|ak|pk)[-_][a-z0-9][a-z0-9_-]{15,}");
    static final String MODEL_ID_REQUIRED = "模型 ID 疑似填入了 API Key。请将密钥填入 API Key 栏，并填写服务商提供的模型 ID。";
    private final JdbcClient jdbc;
    private final AiGateway gateway;
    private final AiModelCredentials credentials;

    public AiSettings(DataSource source, AiGateway gateway, AiModelCredentials credentials) {
        this.jdbc = JdbcClient.create(source);
        this.gateway = gateway;
        this.credentials = credentials;
    }

    public State get(long tenant) {
        return jdbc.sql("SELECT revision, document::text FROM dlc_ai_configuration WHERE tenant_id = :tenant")
                .param("tenant", tenant).query((rs, row) -> {
                    long revision = rs.getLong(1);
                    return new State(revision, revision == 0 ? defaults() : normalize(JsonUtils.parseObject(rs.getString(2), Configuration.class)));
                }).optional()
                .orElseGet(() -> new State(0, defaults()));
    }

    @Transactional
    public State save(long tenant, long actor, Edit edit, String apiKey) {
        jdbc.sql("INSERT INTO dlc_ai_configuration (tenant_id) VALUES (:tenant) ON CONFLICT DO NOTHING")
                .param("tenant", tenant).update();
        jdbc.sql("SELECT tenant_id FROM dlc_ai_configuration WHERE tenant_id = :tenant FOR UPDATE")
                .param("tenant", tenant).query(Long.class).single();
        State before = get(tenant);
        if (before.revision() != edit.revision()) throw new ServiceException(409, "管理员配置已更新，请刷新后重试。");
        require(edit.action() != null, "请选择设置操作。");
        Configuration value = before.revision() == 0 ? defaults() : before.configuration();
        var models = new ArrayList<>(value.models());
        var templates = new ArrayList<>(value.templates());
        List<Rule> rules = value.rules();
        Policy policy = value.policy();
        Brand brand = value.brand();
        switch (edit.action()) {
            case "model" -> {
                require(edit.model() != null, "请填写模型配置。");
                Model previous = find(models, edit.model().id());
                Model changed = prepareModel(tenant, edit.model(), previous, apiKey);
                if (previous != null) models.remove(previous);
                models.add(changed);
            }
            case "sync-model" -> {
                Model pending = find(models, edit.modelId());
                require(pending != null && Boolean.TRUE.equals(pending.pending()), "该模型暂无待同步配置。");
                require(!pending.misplacedKey(), MODEL_ID_REQUIRED);
                String key = credentials.read(tenant, pending.connection());
                require(!Boolean.TRUE.equals(pending.keyConfigured()) || key != null, "找不到待同步密钥，请重新填写 API Key。");
                try {
                    gateway.register(tenant, pending, key);
                } catch (AiGateway.GatewayFailure error) {
                    throw syncError(error);
                }
                credentials.remove(tenant, pending.connection());
                models.set(models.indexOf(pending), pending.connectionState(pending.connection(), false, pending.keyConfigured()));
            }
            case "template" -> {
                Template template = edit.template();
                require(template != null && template.purpose() != null && PURPOSES.contains(template.purpose()), "请选择生成模板类型。");
                require(valid(template.name(), 120) && valid(template.prompt(), 12000), "请填写模板名称和提示词。");
                require(Stream.of(template.projectType(), template.industry(), template.complexity()).allMatch(item -> item == null || item.isBlank() || valid(item, 30)), "模板匹配条件格式无效。");
                require(template.modelId() == null || find(models, template.modelId()) != null, "模板推荐模型不存在。");
                require(template.format() == null || OfficeOutput.formats(template.purpose()).contains(template.format()), "请选择与业务模块匹配的文件格式。");
                var previous = templates.stream().filter(item -> item.id().equals(template.id()))
                        .max(Comparator.comparingInt(Template::version)).orElse(null);
                require(template.id() == null || previous != null && previous.purpose().equals(template.purpose()), "找不到同类型的模板。");
                templates.add(new Template(previous == null ? UUID.randomUUID() : previous.id(), previous == null ? 1 : previous.version() + 1,
                        template.purpose(), template.name().strip(), template.prompt().strip(), template.modelId(), template.enabled(),
                        template.projectType(), template.industry(), template.complexity(), template.format()));
            }
            case "rules", "restore-rules" -> {
                if ("restore-rules".equals(edit.action())) {
                    require(edit.restoreRevision() != null, "请选择历史规则版本。");
                    rules = historic(tenant, edit.restoreRevision()).rules();
                } else rules = edit.rules();
                validateRules(rules, models);
            }
            case "policy" -> {
                Policy requested = edit.policy();
                require(requested != null && rate(requested.monthlyBudget()) && rate(requested.projectBudget()), "请填写有效预算。");
                policy = new Policy(requested.cloudEnabled(), requested.monthlyBudget(), requested.projectBudget(),
                        requested.cloudTemplateTestEnabled() == null ? policy.cloudTemplateTestEnabled() : requested.cloudTemplateTestEnabled());
            }
            case "brand" -> {
                Brand requested = edit.brand();
                require(requested != null && valid(requested.name(), 45) && requested.background() != null
                        && requested.background().matches("#[0-9A-Fa-f]{6}") && readable(requested.background()), "品牌名必填，背景请使用浅色 HEX 颜色。");
                require(isOrder(requested.order(), MODULES), "请配置全部研发交付子菜单。");
                List<String> navigation = requested.navigationOrder() == null ? brand.navigationOrder() : requested.navigationOrder();
                require(isOrder(navigation, NAVIGATION), "一级导航须包含全部菜单，且每项只能出现一次。");
                require(requested.logo() == null || requested.logo().isBlank() || requested.logo().length() <= 360000
                        && requested.logo().matches("data:image/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]+"), "Logo 支持 PNG、JPEG、WebP，最大 256 KB。");
                brand = new Brand(requested.name(), requested.background(), requested.logo(), requested.order(), navigation);
            }
            case "reset-brand" -> brand = defaults().brand();
            default -> throw new ServiceException(400, "不支持的配置操作。");
        }
        var changed = new Configuration(models, rules, templates, policy, brand);
        long revision = before.revision() + 1;
        String json = JsonUtils.toJsonString(changed);
        jdbc.sql("UPDATE dlc_ai_configuration SET revision = :revision, document = CAST(:document AS jsonb) WHERE tenant_id = :tenant")
                .param("revision", revision).param("document", json).param("tenant", tenant).update();
        jdbc.sql("""
                INSERT INTO dlc_ai_configuration_history (tenant_id, revision, actor_id, action, document)
                VALUES (:tenant, :revision, :actor, :action, CAST(:document AS jsonb))
                """).param("tenant", tenant).param("revision", revision).param("actor", actor).param("action", edit.action())
                .param("document", json).update();
        return new State(revision, changed);
    }

    private static ServiceException syncError(AiGateway.GatewayFailure error) {
        String message = switch (error.getMessage()) {
            case "gateway-unconfigured" -> "工作台尚未配置 LiteLLM 的管理凭据。请先接入网关，再同步模型。";
            case "gateway-io" -> "工作台无法连接 LiteLLM。请确认网关正在运行，且服务地址可访问。";
            case "upstream-401", "upstream-403" -> "LiteLLM 拒绝同步请求。请核对网关管理凭据及模型管理权限。";
            default -> "LiteLLM 未接受模型登记。请检查其数据库连接与模型管理配置。";
        };
        return new ServiceException(503, message);
    }

    private Model prepareModel(long tenant, Model model, Model previous, String submittedKey) {
        validateModel(model);
        require(previous != null || model.id() == null, "找不到模型。");
        String key = submittedKey == null || submittedKey.isBlank() ? null : submittedKey.strip();
        require(key == null || key.length() <= 1000 && key.chars().allMatch(character -> character >= 33 && character <= 126), "请输入有效的 API Key。");
        require(key == null || !model.identifier().equals(key), MODEL_ID_REQUIRED);
        Integer inputLimit = model.maxInputTokens();
        Integer outputLimit = model.maxOutputTokens();
        if (previous != null) {
            if (inputLimit == null) inputLimit = previous.maxInputTokens();
            if (outputLimit == null) outputLimit = previous.maxOutputTokens();
        }
        Model updated = new Model(model.id() == null ? UUID.randomUUID() : model.id(), model.name().strip(), model.providerModel().strip(),
                model.baseUrl().strip(), model.kind(), model.cloud(), model.enabled(), model.inputRate(), model.cachedRate(), model.outputRate(),
                model.contextLimit(), model.rateLimit(), null, null, null, inputLimit, outputLimit,
                "embedding".equals(model.kind()) ? List.of() : model.uses() != null ? List.copyOf(model.uses())
                        : previous == null ? List.of() : previous.uses());
        boolean sameConnection = previous != null && previous.connection() != null && previous.baseUrl().equals(updated.baseUrl())
                && previous.cloud() == updated.cloud() && previous.kind().equals(updated.kind())
                && previous.rateLimit() == updated.rateLimit() && key == null;
        if (sameConnection && previous.providerModel().equals(updated.providerModel())) {
            return updated.connectionState(previous.connection(), previous.pending(), previous.keyConfigured());
        }
        if (sameConnection && previous.ready() && Boolean.TRUE.equals(previous.keyConfigured())
                && (officialDeepSeek(updated) || officialKimi(updated))
                && previous.providerModel().startsWith("openai/") && updated.providerModel().startsWith("openai/")) {
            updated = updated.connectionState(previous.connection(), false, true);
            gateway.validateAddress(updated);
            try {
                gateway.updateProviderModel(updated);
            } catch (AiGateway.GatewayFailure error) {
                throw syncError(error);
            }
            return updated;
        }
        require(key != null || !model.cloud() && (previous == null || !Boolean.TRUE.equals(previous.keyConfigured())),
                "新增公网模型或变更已设置密钥的连接时，请填写 API Key。");
        updated = updated.connectionState(UUID.randomUUID(), false, key != null);
        gateway.validateAddress(updated);
        try {
            gateway.register(tenant, updated, key);
        } catch (AiGateway.GatewayFailure error) {
            credentials.stage(tenant, updated.connection(), key);
            updated = updated.connectionState(updated.connection(), true, key != null);
        }
        if (previous != null) credentials.remove(tenant, previous.connection());
        return updated;
    }

    public List<History> history(long tenant) {
        return jdbc.sql("SELECT revision, action FROM dlc_ai_configuration_history WHERE tenant_id = :tenant ORDER BY revision DESC LIMIT 50")
                .param("tenant", tenant).query(History.class).list();
    }

    public Brand publicBrand(Long tenant, String name) {
        if (name != null && valid(name, 80)) {
            tenant = jdbc.sql("SELECT id FROM system_tenant WHERE name = :name AND deleted = 0 AND status = 0")
                    .param("name", name.strip()).query(Long.class).optional().orElse(null);
        }
        return tenant == null ? defaults().brand() : get(tenant).configuration().brand();
    }

    private Configuration historic(long tenant, long revision) {
        return jdbc.sql("SELECT document::text FROM dlc_ai_configuration_history WHERE tenant_id = :tenant AND revision = :revision")
                .param("tenant", tenant).param("revision", revision).query(String.class).optional()
                .map(json -> JsonUtils.parseObject(json, Configuration.class))
                .orElseThrow(() -> new ServiceException(404, "找不到配置版本。"));
    }

    public static List<Template> published(Configuration cfg, String purpose) {
        return cfg.templates().stream().filter(template -> template.purpose().equals(purpose))
                .sorted(Comparator.comparingInt(Template::version).reversed())
                .filter(new java.util.function.Predicate<>() {
                    private final Set<UUID> seen = new HashSet<>();
                    @Override public boolean test(Template item) { return seen.add(item.id()); }
                }).filter(Template::enabled).toList();
    }

    public static Selection select(Configuration cfg, String purpose, long project, boolean allowCloud, int inputLength, UUID preferred) {
        return select(cfg, purpose, project, allowCloud, inputLength, inputLength, preferred);
    }

    static Selection select(Configuration cfg, String purpose, long project, boolean allowCloud, int inputLength, int estimatedInput, UUID preferred) {
        Rule chosen = cfg.rules().stream().filter(Rule::enabled).filter(rule ->
                ("all".equals(rule.purpose()) || rule.purpose().equals(purpose))
                        && (rule.projectId() == null || rule.projectId() == project)
                        && inputLength >= rule.minimumInput()).findFirst().orElse(null);
        Stream<Model> candidates = chosen == null ? Stream.concat(Stream.of(find(cfg.models(), preferred)), recommended(cfg.models(), purpose))
                : chosen.models().stream().map(id -> find(cfg.models(), id));
        List<Model> matches = candidates.filter(model -> availableModel(model, purpose))
                .filter(model -> !model.cloud() || allowCloud)
                .filter(model -> model.acceptsInput(estimatedInput)).distinct().limit(3).toList();
        return new Selection(chosen == null ? null : chosen.id(), chosen == null ? 30 : chosen.timeout(), matches);
    }

    static Selection selectTemplateTest(Configuration cfg, String purpose, boolean allowCloud, int inputLength, int estimatedInput) {
        return select(cfg, purpose, 0, allowCloud && cfg.policy().allowsTemplateCloud(), inputLength, estimatedInput, null);
    }

    static boolean availableModel(Model model, String purpose) {
        String kind = "embedding".equals(purpose) ? "embedding" : "chat";
        return model != null && model.enabled() && model.ready() && !model.misplacedKey() && kind.equals(model.kind());
    }

    static Stream<Model> recommended(List<Model> models, String purpose) {
        return models.stream().sorted(Comparator.comparing(model -> model.uses() == null || !model.uses().contains(purpose)));
    }

    static Model chosenModel(Configuration cfg, String purpose, UUID id, boolean allowCloud) {
        Model model = find(cfg.models(), id);
        if (!availableModel(model, purpose)) throw new ServiceException(409, "所选模型不可用。请选择已启用、已同步且用途匹配的模型。");
        if (model.cloud() && !allowCloud) throw new ServiceException(409, "请确认本次资料可发送至所选公网模型。");
        return model;
    }

    private static void validateRules(List<Rule> rules, List<Model> models) {
        require(rules != null && rules.size() <= 50, "最多维护 50 条路由规则。");
        var ids = new HashSet<UUID>();
        for (Rule rule : rules) {
            require(rule != null && rule.id() != null && ids.add(rule.id()) && valid(rule.name(), 80)
                    && rule.purpose() != null && (PURPOSES.contains(rule.purpose()) || Set.of("all", "knowledge", "embedding", "polish").contains(rule.purpose()))
                    && rule.minimumInput() >= 0
                    && rule.timeout() >= 3 && rule.timeout() <= ("prototype".equals(rule.purpose()) ? 900 : 90)
                    && rule.models() != null && !rule.models().isEmpty()
                    && rule.models().size() <= 3 && new HashSet<>(rule.models()).size() == rule.models().size()
                    && rule.models().stream().allMatch(id -> find(models, id) != null), "路由规则无效，请检查模型、范围和超时。");
        }
    }

    private static void validateModel(Model model) {
        require(valid(model.name(), 120) && valid(model.providerModel(), 120) && valid(model.baseUrl(), 400)
                && model.providerModel().contains("/") && SOURCES.contains(model.providerModel().split("/", 2)[0])
                && !model.identifier().isEmpty()
                && model.kind() != null && Set.of("chat", "embedding").contains(model.kind()) && rate(model.inputRate()) && rate(model.cachedRate())
                && rate(model.outputRate()) && (model.maxInputTokens() == null || model.maxInputTokens() >= 0)
                && (model.maxOutputTokens() == null || model.maxOutputTokens() >= 0)
                && model.rateLimit() >= 0 && model.rateLimit() <= 100000, "请检查模型标识、限额和单价。");
        require(!model.misplacedKey(), MODEL_ID_REQUIRED);
        require(!officialDeepSeek(model) || model.providerModel().strip().chars().noneMatch(Character::isWhitespace),
                "DeepSeek 模型 ID 不能包含空格。V4.1 Flash 请填写 deepseek-flash。");
        require(!officialKimi(model) || model.providerModel().strip().chars().noneMatch(Character::isWhitespace),
                "Kimi 模型 ID 不能包含空格。K3.1 Pro 请填写 kimi-k3.1-pro。");
        require(model.uses() == null || model.uses().size() <= MODEL_USES.size()
                && model.uses().stream().allMatch(use -> use != null && MODEL_USES.contains(use))
                && new HashSet<>(model.uses()).size() == model.uses().size(), "请选择有效的模型推荐用途。");
    }

    static boolean officialDeepSeek(Model model) {
        return model.cloud() && model.baseUrl().strip().matches("(?i)https://api\\.deepseek\\.com(?:/v1)?/?");
    }

    static boolean officialKimi(Model model) {
        return model.cloud() && model.baseUrl().strip().matches("(?i)https://api\\.moonshot\\.(?:cn|ai)/v1/?");
    }

    private static boolean readable(String hex) {
        int rgb = Integer.parseInt(hex.substring(1), 16);
        return 0.2126 * (rgb >> 16) + 0.7152 * ((rgb >> 8) & 255) + 0.0722 * (rgb & 255) >= 195;
    }

    private static boolean rate(BigDecimal amount) {
        return amount == null || amount.signum() >= 0 && amount.compareTo(new BigDecimal("100000000")) <= 0 && amount.scale() <= 6;
    }

    public static Model find(List<Model> models, UUID id) {
        return models.stream().filter(model -> model.id().equals(id)).findFirst().orElse(null);
    }

    public static boolean valid(String value, int max) { return value != null && !value.isBlank() && value.length() <= max && value.indexOf(0) < 0; }
    public static void require(boolean condition, String message) { if (!condition) throw new ServiceException(400, message); }

    private static boolean isOrder(List<String> requested, List<String> items) {
        return requested != null && requested.size() == items.size()
                && new HashSet<>(requested).equals(new HashSet<>(items));
    }

    private static Configuration normalize(Configuration configuration) {
        Brand brand = configuration.brand();
        var templates = new ArrayList<>(configuration.templates());
        var ids = templates.stream().map(Template::id).collect(java.util.stream.Collectors.toSet());
        DEFAULT_TEMPLATES.stream().filter(template -> !ids.contains(template.id())).forEach(templates::add);
        if (brand == null) brand = defaults().brand();
        return new Configuration(configuration.models(), configuration.rules(), templates, configuration.policy(),
                new Brand(brand.name(), brand.background(), brand.logo(), mergeOrder(brand.order(), MODULES), mergeOrder(brand.navigationOrder(), NAVIGATION)));
    }

    private static List<String> mergeOrder(List<String> configured, List<String> supported) {
        if (configured == null) return supported;
        var order = new ArrayList<>(configured.stream().filter(supported::contains).distinct().toList());
        supported.stream().filter(item -> !order.contains(item)).toList().forEach(order::add);
        return order;
    }

    private static Configuration defaults() {
        return new Configuration(List.of(), List.of(), DEFAULT_TEMPLATES, new Policy(false, null, null, false),
                new Brand("AI DLC", "#F5F7FA", null, MODULES, NAVIGATION));
    }

    private static Template officeTemplate(int number, String purpose, String format, String name, String prompt) {
        return new Template(presetId(number), 1, purpose, name, prompt,
                null, true, null, null, null, format);
    }

    static UUID presetId(int number) { return UUID.fromString("3cc9109a-998f-43ea-ad1c-00000000000" + number); }

    public record State(long revision, Configuration configuration) {
        public State forAdministration() {
            return new State(revision, new Configuration(configuration.models().stream().map(Model::redactMisplacedKey).toList(),
                    configuration.rules(), configuration.templates(), configuration.policy(), configuration.brand()));
        }
    }
    public record Configuration(List<Model> models, List<Rule> rules, List<Template> templates, Policy policy, Brand brand) {}
    public record Model(UUID id, String name, String providerModel, String baseUrl, String kind, boolean cloud, boolean enabled,
                        BigDecimal inputRate, BigDecimal cachedRate, BigDecimal outputRate, Integer contextLimit, int rateLimit, UUID connection,
                        Boolean pending, Boolean keyConfigured, Integer maxInputTokens, Integer maxOutputTokens, List<String> uses) {
        public boolean ready() { return connection != null && !Boolean.TRUE.equals(pending); }
        boolean acceptsInput(int tokens) { return maxInputTokens == null || maxInputTokens == 0 || tokens <= maxInputTokens; }
        Integer outputLimit() { return maxOutputTokens == null || maxOutputTokens == 0 ? null : maxOutputTokens; }
        String identifier() { return providerModel == null ? "" : providerModel.substring(providerModel.indexOf('/') + 1).strip(); }
        boolean misplacedKey() { return cloud && CREDENTIAL_SHAPE.matcher(identifier()).matches(); }

        private Model redactMisplacedKey() {
            if (!misplacedKey()) return this;
            return new Model(id, name, providerModel.substring(0, providerModel.indexOf('/') + 1) + "[invalid-model-id]",
                    baseUrl, kind, cloud, enabled, inputRate, cachedRate, outputRate, contextLimit, rateLimit, connection, pending, keyConfigured,
                    maxInputTokens, maxOutputTokens, uses);
        }

        private Model connectionState(UUID connection, Boolean pending, Boolean keyConfigured) {
            return new Model(id, name, providerModel, baseUrl, kind, cloud, enabled, inputRate, cachedRate, outputRate,
                    contextLimit, rateLimit, connection, pending, keyConfigured, maxInputTokens, maxOutputTokens, uses);
        }
    }
    public record Rule(UUID id, String name, String purpose, Long projectId, String dataScope, int minimumInput,
                       int timeout, boolean enabled, List<UUID> models) {}
    public record Template(UUID id, Integer version, String purpose, String name, String prompt, UUID modelId, boolean enabled,
                           String projectType, String industry, String complexity, String format) {}
    public record Policy(boolean cloudEnabled, BigDecimal monthlyBudget, BigDecimal projectBudget, Boolean cloudTemplateTestEnabled) {
        boolean allowsTemplateCloud() { return cloudEnabled || Boolean.TRUE.equals(cloudTemplateTestEnabled); }
    }
    public record Brand(String name, String background, String logo, List<String> order, List<String> navigationOrder) {}
    public record History(long revision, String action) {}
    public record Selection(UUID rule, int timeout, List<Model> models) {}
    public record Edit(long revision, String action, Model model, Template template, List<Rule> rules,
                       Policy policy, Brand brand, Long restoreRevision, UUID modelId) {}
}
