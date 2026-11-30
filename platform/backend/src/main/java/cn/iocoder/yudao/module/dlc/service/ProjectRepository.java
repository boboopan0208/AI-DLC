package cn.iocoder.yudao.module.dlc.service;

import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

import javax.sql.DataSource;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.List;

@Repository
public class ProjectRepository {

    private static final String PROJECT_SCOPE = """
            FROM dlc_project p
            LEFT JOIN dlc_project_member m ON m.project_id = p.id AND m.user_id = :user
            """;
    private static final String PROJECT_ACCESS = "(p.owner_user_id = :user OR m.user_id IS NOT NULL)";
    private static final String ROLE = "CASE WHEN p.owner_user_id = :user THEN 'owner' ELSE m.access END";
    private final JdbcClient jdbc;

    public ProjectRepository(DataSource dataSource) {
        this.jdbc = JdbcClient.create(dataSource);
    }

    public List<Project> list(long tenantId, long userId) {
        return jdbc.sql("""
                    SELECT p.id, p.name, p.description, p.created_at, %s AS access,
                        EXISTS (SELECT 1 FROM dlc_project_member collaborator
                            JOIN system_users u ON u.id = collaborator.user_id AND u.tenant_id = p.tenant_id
                                AND u.status = 0 AND u.deleted = 0
                            WHERE collaborator.project_id = p.id) AS shared
                    %s
                    WHERE p.tenant_id = :tenant AND %s
                    ORDER BY p.id DESC
                """.formatted(ROLE, PROJECT_SCOPE, PROJECT_ACCESS))
                .param("tenant", tenantId)
                .param("user", userId)
                .query(Project.class)
                .list();
    }

    public Dashboard dashboard(long tenantId, long userId, boolean enterprise) {
        return jdbc.sql("""
                WITH scoped AS (
                    SELECT p.id, p.name, p.description, %s AS access, w.document
                    %s
                    LEFT JOIN dlc_workspace w ON w.project_id = p.id
                    WHERE p.tenant_id = :tenant AND (:enterprise OR %s)
                ), material AS (
                    SELECT id, name, description, access,
                        COALESCE(NULLIF(document->'requirements', 'null'::jsonb), '[]'::jsonb) AS requirements,
                        COALESCE(NULLIF(document->'prototypes', 'null'::jsonb), '[]'::jsonb) AS prototypes,
                        COALESCE(NULLIF(document->'plan'->'tasks', 'null'::jsonb), '[]'::jsonb) AS tasks,
                        COALESCE(jsonb_typeof(document->'plan') = 'object', false) AS has_plan,
                        document->'plan'->>'publishedAt' IS NOT NULL AS published
                    FROM scoped
                ), metrics AS (
                    SELECT material.*, jsonb_array_length(prototypes) AS prototype_count,
                        req.confirmed, req.drafts, jsonb_array_length(tasks) AS task_count, progress.completed
                    FROM material
                    CROSS JOIN LATERAL (
                        SELECT count(*) FILTER (WHERE jsonb_array_length(COALESCE(NULLIF(entry->'versions', 'null'::jsonb), '[]'::jsonb)) > 0) AS confirmed,
                            count(*) FILTER (WHERE jsonb_typeof(entry->'draft') = 'object') AS drafts
                        FROM jsonb_array_elements(requirements) AS entries(entry)
                    ) req
                    CROSS JOIN LATERAL (
                        SELECT count(*) FILTER (WHERE task->>'status' = '已完成') AS completed
                        FROM jsonb_array_elements(tasks) AS entries(task)
                    ) progress
                ), totals AS (
                    SELECT count(*) AS all_projects, COALESCE(sum(confirmed), 0) AS all_confirmed,
                        COALESCE(sum(prototype_count), 0) AS all_prototypes,
                        COALESCE(sum(task_count) FILTER (WHERE :enterprise OR access <> 'viewer' OR published), 0) AS all_tasks,
                        COALESCE(sum(completed) FILTER (WHERE :enterprise OR access <> 'viewer' OR published), 0) AS all_completed
                    FROM metrics
                )
                SELECT totals.*, listed.id, listed.name, listed.description, listed.access, listed.confirmed, listed.drafts,
                    listed.prototype_count, listed.has_plan, listed.published, listed.task_count, listed.completed,
                    upcoming.milestone, upcoming.due
                FROM totals
                LEFT JOIN metrics listed ON listed.access IS NOT NULL
                LEFT JOIN LATERAL (
                    SELECT task->>'milestone' AS milestone, max(task->>'end') AS due
                    FROM jsonb_array_elements(listed.tasks) AS entries(task)
                    WHERE listed.access <> 'viewer' OR listed.published
                    GROUP BY task->>'milestone'
                    HAVING bool_or(task->>'status' IS DISTINCT FROM '已完成') AND max(task->>'end') >= :today
                    ORDER BY due, milestone LIMIT 1
                ) upcoming ON true
                ORDER BY CASE listed.access WHEN 'owner' THEN 0 WHEN 'editor' THEN 1 ELSE 2 END, listed.id DESC
                """.formatted(ROLE, PROJECT_SCOPE, PROJECT_ACCESS))
                .param("tenant", tenantId).param("user", userId).param("enterprise", enterprise)
                .param("today", LocalDate.now(ZoneId.of("Asia/Shanghai")).toString())
                .query(rs -> {
                    rs.next(); // The aggregate returns one row even when the project list is empty.
                    var totals = new Totals(rs.getLong("all_projects"), rs.getLong("all_confirmed"), rs.getLong("all_prototypes"),
                            rs.getLong("all_tasks"), rs.getLong("all_completed"));
                    var projects = new ArrayList<Card>();
                    do {
                        long id = rs.getLong("id");
                        if (rs.wasNull()) break;
                        String access = rs.getString("access");
                        boolean viewer = "viewer".equals(access);
                        boolean published = rs.getBoolean("published");
                        boolean showPlan = !viewer || published;
                        projects.add(new Card(id, rs.getString("name"), rs.getString("description"), access,
                                rs.getLong("confirmed"), viewer ? 0 : rs.getLong("drafts"), rs.getInt("prototype_count"),
                                showPlan && rs.getBoolean("has_plan"), published, showPlan ? rs.getInt("task_count") : 0,
                                showPlan ? rs.getLong("completed") : 0, rs.getString("milestone"), rs.getString("due")));
                    } while (rs.next());
                    return new Dashboard(enterprise, totals, projects);
                });
    }

    public Project create(long tenantId, long ownerId, String name, String description) {
        return jdbc.sql("""
                    INSERT INTO dlc_project (tenant_id, owner_user_id, name, description)
                    VALUES (:tenant, :owner, :name, :description)
                    RETURNING id, name, description, created_at, 'owner' AS access, false AS shared
                """)
                .param("tenant", tenantId)
                .param("owner", ownerId)
                .param("name", name)
                .param("description", description)
                .query(Project.class)
                .single();
    }

    public record Project(long id, String name, String description, OffsetDateTime createdAt,
                          String access, boolean shared) {
    }

    public record Dashboard(boolean enterprise, Totals totals, List<Card> projects) {}
    public record Totals(long projects, long confirmed, long prototypes, long tasks, long completed) {}
    public record Card(long id, String name, String description, String access, long confirmed, long drafts,
                       int prototypes, boolean hasPlan, boolean published, int tasks, long completed,
                       String milestone, String due) {}
}
