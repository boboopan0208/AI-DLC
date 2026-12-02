package cn.iocoder.yudao.module.dlc.service;

import cn.iocoder.yudao.framework.common.exception.ServiceException;
import cn.iocoder.yudao.framework.common.util.json.JsonUtils;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import javax.sql.DataSource;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.OffsetDateTime;
import java.util.HashSet;
import java.util.List;
import java.util.UUID;

import static cn.iocoder.yudao.module.dlc.service.AiSettings.require;
import static cn.iocoder.yudao.module.dlc.service.AiSettings.valid;

@Service
public class SkillHub {
    private static final String VERSIONS = """
            SELECT v.skill_id, v.version, v.name, v.description, v.modules::text, v.rules, v.examples, v.published_at,
                   s.enabled, s.latest
            FROM dlc_skill s JOIN dlc_skill_version v ON v.tenant_id=s.tenant_id AND v.skill_id=s.id
            WHERE s.tenant_id=:tenant
            """;
    private static final List<Seed> BUILT_INS = List.of(
            seed("00000000-0000-4000-8000-000000000001", "PRD 编写规范", "为功能、异常和验收条件建立追溯关系。", "requirement",
                    "为功能需求分配稳定编号。说明角色权限、前置条件、业务规则、异常处理和状态变化，验收标准使用相同编号并给出可验证的通过条件。"),
            seed("00000000-0000-4000-8000-000000000002", "小程序设计规范", "围绕手机端核心任务安排页面和交互。", "prototype",
                    "优先呈现首要任务，减少重复输入。补齐空白、校验失败、等待及提交成功状态，业务允许返回或重试时提供清晰入口。遵守所选终端和样式。"),
            seed("00000000-0000-4000-8000-000000000003", "项目计划拆解", "按业务交付物和验证节点拆分任务。", "plan",
                    "从交付物倒推里程碑。任务名称包含动作和交付物，负责人使用已有项目角色，安排联调、验收及必要的缓冲，所有日期落在任务要求的范围内。"),
            seed(DeliveryPresets.PROTOTYPE_SKILL, "通用高保真原型设计", "按业务实体、操作与状态组织各行业原型。", "prototype", DeliveryPresets.PROTOTYPE_RULES),
            seed(DeliveryPresets.SLIDES_SKILL, "售前演示 PPT 设计", "从定稿原型与需求提炼逐页演示方案。", "proposal", DeliveryPresets.SLIDES_RULES));

    private final JdbcClient jdbc;

    public SkillHub(DataSource dataSource) { jdbc = JdbcClient.create(dataSource); }

    @Transactional
    public List<Version> list(long tenant) {
        seedDefaults(tenant);
        return jdbc.sql(VERSIONS + " ORDER BY s.latest=v.version DESC, v.skill_id, v.version DESC")
                .param("tenant", tenant).query(SkillHub::version).list();
    }

    @Transactional
    public List<Choice> options(long tenant, String purpose) {
        seedDefaults(tenant);
        return jdbc.sql(VERSIONS + " AND s.enabled AND v.modules @> jsonb_build_array(CAST(:purpose AS text)) ORDER BY v.name, v.version DESC")
                .param("tenant", tenant).param("purpose", purpose).query(SkillHub::version).list().stream()
                .map(item -> new Choice(item.id(), item.version(), item.name(), item.description(), item.latest() == item.version())).toList();
    }

    public List<Version> resolve(long tenant, String purpose, List<Ref> references) {
        if (references == null || references.isEmpty()) return List.of();
        require(references.size() <= 8, "每个任务最多可选择 8 项技能。");
        var ids = new HashSet<UUID>();
        return references.stream().map(ref -> {
            require(ref != null && ref.id() != null && ref.version() > 0 && ids.add(ref.id()), "同一技能请选择一个有效版本。");
            return jdbc.sql(VERSIONS + " AND s.enabled AND v.skill_id=:id AND v.version=:version AND v.modules @> jsonb_build_array(CAST(:purpose AS text))")
                    .param("tenant", tenant).param("id", ref.id()).param("version", ref.version()).param("purpose", purpose)
                    .query(SkillHub::version).optional().orElseThrow(() -> new ServiceException(409, "所选技能版本已停用或不适用于本任务，请重新选择。"));
        }).toList();
    }

    @Transactional
    public Version publish(long tenant, long actor, Edit input) {
        seedDefaults(tenant);
        require(valid(input.name(), 100) && valid(input.rules(), 24000) && input.modules() != null && !input.modules().isEmpty()
                && input.modules().size() <= AiSettings.PURPOSES.size()
                && input.modules().stream().allMatch(module -> module != null && AiSettings.PURPOSES.contains(module))
                && new HashSet<>(input.modules()).size() == input.modules().size()
                && optional(input.description(), 500) && optional(input.examples(), 24000), "请检查技能名称、适用模块、规则和示例。");
        UUID id = input.id() == null ? UUID.randomUUID() : input.id();
        int version;
        if (input.id() == null) {
            add(tenant, id);
            version = 1;
        } else {
            version = jdbc.sql("""
                    UPDATE dlc_skill SET latest=latest+1,enabled=true
                    WHERE tenant_id=:tenant AND id=:id AND latest=:expected RETURNING latest
                    """).param("tenant", tenant).param("id", id).param("expected", input.expectedVersion()).query(Integer.class).optional()
                    .orElseThrow(() -> new ServiceException(409, "技能版本已变更，请刷新后重试。"));
        }
        insertVersion(tenant, actor, id, version, input);
        return jdbc.sql(VERSIONS + " AND v.skill_id=:id AND v.version=:version")
                .param("tenant", tenant).param("id", id).param("version", version).query(SkillHub::version).single();
    }

    @Transactional
    public void toggle(long tenant, UUID id, int expectedVersion, boolean enabled) {
        require(jdbc.sql("UPDATE dlc_skill SET enabled=:enabled WHERE tenant_id=:tenant AND id=:id AND latest=:version")
                .param("enabled", enabled).param("tenant", tenant).param("id", id).param("version", expectedVersion).update() == 1,
                "技能版本已变更，请刷新后重试。");
    }

    private void seedDefaults(long tenant) {
        for (Seed seed : BUILT_INS) {
            if (add(tenant, seed.id()) != 0) insertVersion(tenant, null, seed.id(), 1, seed.input());
        }
    }

    private int add(long tenant, UUID id) {
        return jdbc.sql("INSERT INTO dlc_skill (tenant_id,id,latest) VALUES (:tenant,:id,1) ON CONFLICT DO NOTHING")
                .param("tenant", tenant).param("id", id).update();
    }

    private void insertVersion(long tenant, Long actor, UUID id, int version, Edit input) {
        jdbc.sql("""
                INSERT INTO dlc_skill_version (tenant_id,skill_id,version,name,description,modules,rules,examples,actor_id)
                VALUES (:tenant,:id,:version,:name,:description,CAST(:modules AS jsonb),:rules,:examples,:actor)
                """).param("tenant", tenant).param("id", id).param("version", version).param("name", input.name().strip())
                .param("description", clean(input.description())).param("modules", JsonUtils.toJsonString(input.modules()))
                .param("rules", input.rules().strip()).param("examples", clean(input.examples())).param("actor", actor).update();
    }

    private static Version version(ResultSet rs, int row) throws SQLException {
        return new Version(rs.getObject("skill_id", UUID.class), rs.getInt("version"), rs.getString("name"), rs.getString("description"),
                JsonUtils.parseArray(rs.getString("modules"), String.class), rs.getString("rules"), rs.getString("examples"),
                rs.getObject("published_at", OffsetDateTime.class), rs.getBoolean("enabled"), rs.getInt("latest"));
    }

    private static Seed seed(String id, String name, String description, String module, String rules) {
        return new Seed(UUID.fromString(id), new Edit(null, 0, name, description, List.of(module), rules, ""));
    }

    private static boolean optional(String value, int limit) { return value == null || value.length() <= limit && value.indexOf(0) < 0; }
    private static String clean(String value) { return value == null ? "" : value.strip(); }

    public record Ref(UUID id, int version) {}
    public record Stamp(UUID id, int version, String name) {}
    public record Choice(UUID id, int version, String name, String description, boolean latest) {}
    public record Version(UUID id, int version, String name, String description, List<String> modules, String rules, String examples,
                          OffsetDateTime publishedAt, boolean enabled, int latest) {
        Stamp stamp() { return new Stamp(id, version, name); }
    }
    public record Edit(UUID id, int expectedVersion, String name, String description, List<String> modules, String rules, String examples) {}
    private record Seed(UUID id, Edit input) {}
}
