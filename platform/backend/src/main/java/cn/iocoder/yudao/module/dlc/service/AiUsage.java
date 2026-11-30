package cn.iocoder.yudao.module.dlc.service;

import cn.iocoder.yudao.framework.common.exception.ServiceException;
import cn.iocoder.yudao.framework.common.util.json.JsonUtils;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.databind.JsonNode;

import javax.sql.DataSource;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.util.List;
import java.util.Map;
import java.util.UUID;

@Service
public class AiUsage {

    private static final ZoneId ZONE = ZoneId.of("Asia/Shanghai");
    private final JdbcClient jdbc;

    public AiUsage(DataSource dataSource) { jdbc = JdbcClient.create(dataSource); }

    public void start(Run run, List<?> citations) {
        start(run, citations, List.of());
    }

    public void start(Run run, List<?> citations, List<SkillHub.Stamp> skills) {
        jdbc.sql("""
                INSERT INTO dlc_ai_run (id, tenant_id, project_id, actor_id, purpose, template_id, template_version,
                     route_revision, rule_id, status, searched_knowledge, knowledge_hit, citations, skills)
                VALUES (:id, :tenant, :project, :actor, :purpose, :template, :version, :revision, :rule, 'running',
                    :searched, :hit, CAST(:citations AS jsonb), CAST(:skills AS jsonb))
                """).param("id", run.id()).param("tenant", run.tenant()).param("project", run.project())
                .param("actor", run.actor()).param("purpose", run.purpose()).param("template", run.template())
                .param("version", run.version()).param("revision", run.revision()).param("rule", run.rule())
                .param("searched", run.searched()).param("hit", !citations.isEmpty()).param("citations", JsonUtils.toJsonString(citations))
                .param("skills", JsonUtils.toJsonString(skills)).update();
    }

    public void record(UUID run, AiSettings.Model model, Attempt value) {
        jdbc.sql("""
                INSERT INTO dlc_ai_attempt (run_id, model_id, model_name, success, duration_ms, input_tokens,
                    output_tokens, cached_tokens, cost, cost_basis, failure)
                VALUES (:run, :model, :name, :success, :duration, :input, :output, :cached, :cost, :basis, :failure)
                """).param("run", run).param("model", model.id()).param("name", model.name())
                .param("success", value.success()).param("duration", value.duration()).param("input", value.input())
                .param("output", value.output()).param("cached", value.cached()).param("cost", value.cost())
                .param("basis", value.basis()).param("failure", value.failure()).update();
    }

    public void finish(UUID run, String status) {
        jdbc.sql("UPDATE dlc_ai_run SET status = :status WHERE id = :run").param("run", run).param("status", status).update();
    }

    @Transactional
    public void reserve(Run run, AiSettings.Policy policy, BigDecimal amount) {
        BigDecimal projectBudget = run.project() == null ? null : policy.projectBudget();
        if (policy.monthlyBudget() == null && projectBudget == null) return;
        if (amount == null) throw new ServiceException(409, "已启用硬预算，请先为该模型配置完整单价。");
        jdbc.sql("SELECT pg_advisory_xact_lock(hashtextextended('dlc.ai.budget:' || CAST(:tenant AS text), 0))")
                .param("tenant", run.tenant()).query((rs, row) -> true).single();
        LocalDate month = month();
        BigDecimal total = spend(run.tenant(), null, month, true).add(amount);
        BigDecimal projectTotal = projectBudget == null ? BigDecimal.ZERO : spend(run.tenant(), run.project(), month, true).add(amount);
        if (policy.monthlyBudget() != null && total.compareTo(policy.monthlyBudget()) > 0
                || projectBudget != null && projectTotal.compareTo(projectBudget) > 0) {
            throw new ServiceException(409, "本月 AI 预算不足，此次调用未发送。");
        }
        jdbc.sql("""
                INSERT INTO dlc_ai_reservation (tenant_id, run_id, project_id, period, amount, expires_at)
                VALUES (:tenant, :run, :project, :period, :amount, CURRENT_TIMESTAMP + INTERVAL '5 minutes')
                """).param("tenant", run.tenant()).param("run", run.id()).param("project", run.project())
                .param("period", month).param("amount", amount).update();
    }

    public void release(Run run) {
        jdbc.sql("DELETE FROM dlc_ai_reservation WHERE tenant_id = :tenant AND run_id = :run")
                .param("tenant", run.tenant()).param("run", run.id()).update();
    }

    public void output(UUID run, Object value) {
        jdbc.sql("UPDATE dlc_ai_run SET output = CAST(:output AS jsonb), status = 'success' WHERE id = :run")
                .param("run", run).param("output", JsonUtils.toJsonString(value)).update();
    }

    public JsonNode adopt(long tenant, long project, long actor, UUID run, String purpose) {
        return jdbc.sql("""
                UPDATE dlc_ai_run SET adopted = true WHERE id = :run AND tenant_id = :tenant AND project_id = :project
                    AND actor_id = :actor AND status = 'success' AND purpose = :purpose AND adopted = false AND output IS NOT NULL
                RETURNING output::text
                """).param("run", run).param("tenant", tenant).param("project", project).param("actor", actor)
                .param("purpose", purpose).query(String.class).optional().map(value -> JsonUtils.parseObject(value, JsonNode.class))
                .orElseThrow(() -> new ServiceException(404, "找不到可采纳的生成记录。"));
    }

    public void attach(UUID run, String artifact) {
        jdbc.sql("UPDATE dlc_ai_run SET artifact = :artifact WHERE id = :run")
                .param("artifact", artifact).param("run", run).update();
    }

    public Artifact artifact(long tenant, long project, String kind, String id, UUID versionId) {
        return jdbc.sql("""
                SELECT r.id, r.route_revision, r.template_version, r.citations::text AS citations, r.skills::text AS skills,
                    (SELECT a.model_name FROM dlc_ai_attempt a WHERE a.run_id = r.id AND a.success ORDER BY a.id DESC LIMIT 1) AS model
                FROM dlc_ai_run r WHERE r.tenant_id = :tenant AND r.project_id = :project AND r.purpose = :kind
                    AND r.artifact = :artifact AND (r.adopted OR CAST(:version AS uuid) IS NOT NULL)
                    AND (CAST(:version AS uuid) IS NULL OR EXISTS (
                        SELECT 1 FROM dlc_artifact_revision v WHERE v.project_id=:project AND v.id=CAST(:version AS uuid) AND v.run_id=r.id))
                ORDER BY r.created_at DESC LIMIT 1
                """).param("tenant", tenant).param("project", project).param("kind", kind).param("artifact", id).param("version", versionId)
                .query((rs, row) -> new Artifact((UUID) rs.getObject("id"), rs.getLong("route_revision"), rs.getInt("template_version"),
                        rs.getString("model"), JsonUtils.parseObject(rs.getString("citations"), JsonNode.class),
                        JsonUtils.parseArray(rs.getString("skills"), SkillHub.Stamp.class))).optional().orElse(null);
    }

    public Report report(long tenant, Long project, int days, AiSettings.Policy policy) {
        OffsetDateTime since = OffsetDateTime.now(ZONE).minusDays(Math.clamp(days, 1, 90));
        String scoped = project == null ? "" : " AND r.project_id = :project";
        var args = new java.util.HashMap<String, Object>(Map.of("tenant", tenant, "since", since));
        if (project != null) args.put("project", project);
        var summary = jdbc.sql("""
                SELECT count(*) FILTER (WHERE r.purpose IN ('requirement','prototype','plan','quote','proposal','operations','knowledge')) AS runs,
                    count(*) FILTER (WHERE r.status = 'success' AND r.purpose IN ('requirement','prototype','plan','quote','proposal','operations','knowledge')) AS successes,
                    count(*) FILTER (WHERE r.adopted) AS adopted,
                    count(*) FILTER (WHERE r.searched_knowledge) AS searches,
                    count(*) FILTER (WHERE r.knowledge_hit) AS hits
                FROM dlc_ai_run r WHERE r.tenant_id = :tenant AND r.created_at >= :since
                """ + scoped).params(args).query(Summary.class).single();
        var rows = jdbc.sql("""
                SELECT a.model_name AS model, r.purpose, a.cost_basis AS basis, count(*) AS calls,
                    count(*) FILTER (WHERE a.success) AS successes,
                    count(DISTINCT r.id) FILTER (WHERE r.adopted AND a.success) AS adopted,
                    sum(a.input_tokens) AS input, sum(a.output_tokens) AS output,
                    sum(a.cached_tokens) AS cached, sum(a.input_tokens) FILTER (WHERE a.cached_tokens IS NOT NULL) AS cache_input,
                    sum(a.cost) AS cost, count(*) FILTER (WHERE a.cost IS NULL) AS unknown_cost,
                    CAST(percentile_disc(0.95) WITHIN GROUP (ORDER BY a.duration_ms) AS bigint) AS p95
                FROM dlc_ai_attempt a JOIN dlc_ai_run r ON a.run_id = r.id
                WHERE r.tenant_id = :tenant AND r.created_at >= :since
                """ + scoped + " GROUP BY a.model_name, r.purpose, a.cost_basis ORDER BY calls DESC")
                .params(args).query(ModelUsage.class).list();
        var details = jdbc.sql("""
                SELECT r.id, r.project_id, r.purpose, r.status, r.adopted, r.route_revision, r.template_version,
                    r.created_at, a.model_name AS model, a.duration_ms, a.input_tokens, a.output_tokens,
                    a.cached_tokens, a.cost, a.cost_basis, a.failure
                FROM dlc_ai_run r LEFT JOIN dlc_ai_attempt a ON a.run_id = r.id
                WHERE r.tenant_id = :tenant AND r.created_at >= :since
                """ + scoped + " ORDER BY r.created_at DESC, a.id LIMIT 500").params(args).query(Detail.class).list();
        var trend = jdbc.sql("""
                SELECT CAST(r.created_at AT TIME ZONE 'Asia/Shanghai' AS date) AS day,
                    count(*) AS calls, sum(a.input_tokens) AS input, sum(a.output_tokens) AS output, sum(a.cost) AS cost
                FROM dlc_ai_run r JOIN dlc_ai_attempt a ON a.run_id = r.id
                WHERE r.tenant_id = :tenant AND r.created_at >= :since
                """ + scoped + " GROUP BY 1 ORDER BY 1").params(args).query(Trend.class).list();
        BigDecimal budget = project == null ? policy.monthlyBudget() : policy.projectBudget();
        BigDecimal current = spend(tenant, project, month(), false);
        return new Report(summary, rows, details, trend, budget, current, budget != null && current.compareTo(budget.multiply(new BigDecimal("0.8"))) >= 0);
    }

    private BigDecimal spend(long tenant, Long project, LocalDate period, boolean includeReservations) {
        var args = new java.util.HashMap<String, Object>(Map.of("tenant", tenant, "period", period,
                "since", period.atStartOfDay(ZONE).toOffsetDateTime(), "end", period.plusMonths(1).atStartOfDay(ZONE).toOffsetDateTime()));
        String scoped = project == null ? "" : " AND project_id = :project";
        if (project != null) args.put("project", project);
        BigDecimal billed = jdbc.sql("""
                SELECT coalesce(sum(a.cost), 0) FROM dlc_ai_attempt a JOIN dlc_ai_run r ON a.run_id = r.id
                WHERE r.tenant_id = :tenant AND r.created_at >= :since AND r.created_at < :end
                """ + scoped).params(args).query(BigDecimal.class).single();
        if (!includeReservations) return billed;
        return billed.add(jdbc.sql("""
                SELECT coalesce(sum(amount), 0) FROM dlc_ai_reservation
                WHERE tenant_id = :tenant AND period = :period AND expires_at > CURRENT_TIMESTAMP
                """ + scoped).params(args).query(BigDecimal.class).single());
    }

    private static LocalDate month() { return LocalDate.now(ZONE).withDayOfMonth(1); }

    public static BigDecimal cost(AiSettings.Model model, Long input, Long output, Long cached) {
        if (input == null || output == null || model.inputRate() == null || model.outputRate() == null) return null;
        long discounted = cached == null || model.cachedRate() == null ? 0 : Math.clamp(cached, 0, input);
        return model.inputRate().multiply(BigDecimal.valueOf(input - discounted))
                .add(model.outputRate().multiply(BigDecimal.valueOf(output)))
                .add(discounted == 0 ? BigDecimal.ZERO : model.cachedRate().multiply(BigDecimal.valueOf(discounted)))
                .movePointLeft(6).setScale(10, RoundingMode.HALF_UP);
    }

    public record Run(UUID id, long tenant, Long project, long actor, String purpose, UUID template, Integer version,
                      long revision, UUID rule, boolean searched) {}
    public record Attempt(boolean success, long duration, Long input, Long output, Long cached, BigDecimal cost, String basis, String failure) {}
    public record Summary(long runs, long successes, long adopted, long searches, long hits) {}
    public record ModelUsage(String model, String purpose, String basis, long calls, long successes, long adopted, Long input, Long output,
                             Long cached, Long cacheInput, BigDecimal cost, long unknownCost, long p95) {}
    public record Detail(UUID id, Long projectId, String purpose, String status, boolean adopted, long routeRevision, Integer templateVersion,
                         OffsetDateTime createdAt, String model, Long durationMs, Long inputTokens, Long outputTokens, Long cachedTokens,
                         BigDecimal cost, String costBasis, String failure) {}
    public record Trend(LocalDate day, long calls, Long input, Long output, BigDecimal cost) {}
    public record Report(Summary summary, List<ModelUsage> models, List<Detail> details, List<Trend> trend, BigDecimal budget,
                         BigDecimal monthSpend, boolean nearBudget) {}
    public record Artifact(UUID id, long routeRevision, int templateVersion, String model, JsonNode citations, List<SkillHub.Stamp> skills) {}
}
