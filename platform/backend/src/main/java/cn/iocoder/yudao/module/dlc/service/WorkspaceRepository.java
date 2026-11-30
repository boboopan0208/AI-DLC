package cn.iocoder.yudao.module.dlc.service;

import cn.iocoder.yudao.framework.common.exception.ServiceException;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

import javax.sql.DataSource;
import java.util.List;
import java.util.UUID;

@Repository
public class WorkspaceRepository {

    private final JdbcClient jdbc;

    public WorkspaceRepository(DataSource dataSource) {
        jdbc = JdbcClient.create(dataSource);
    }

    public Actor access(long tenant, long user, long project) {
        jdbc.sql("SELECT id FROM dlc_project WHERE id = :project AND tenant_id = :tenant FOR UPDATE")
                .param("project", project).param("tenant", tenant).query(Long.class).optional()
                .orElseThrow(WorkspaceRepository::unknownProject);
        return jdbc.sql("""
                SELECT CASE WHEN p.owner_user_id = :user THEN 'owner' ELSE m.access END AS access,
                    u.nickname AS name, p.allow_external_ai
                FROM dlc_project p
                JOIN system_users u ON u.id = :user AND u.tenant_id = :tenant AND u.status = 0 AND u.deleted = 0
                LEFT JOIN dlc_project_member m ON m.project_id = p.id AND m.user_id = :user
                WHERE p.id = :project AND p.tenant_id = :tenant
                    AND (p.owner_user_id = :user OR m.user_id IS NOT NULL)
                """)
                .param("project", project).param("tenant", tenant).param("user", user)
                .query(Actor.class).optional()
                .orElseThrow(WorkspaceRepository::unknownProject);
    }

    private static ServiceException unknownProject() {
        return new ServiceException(404, "项目不存在或当前账号无权访问。");
    }

    public String document(long project) {
        return jdbc.sql("SELECT document::text FROM dlc_workspace WHERE project_id = :project")
                .param("project", project).query(String.class).optional().orElse(null);
    }

    public void save(long project, String document) {
        jdbc.sql("""
                INSERT INTO dlc_workspace (project_id, document) VALUES (:project, CAST(:document AS jsonb))
                ON CONFLICT (project_id) DO UPDATE SET document = excluded.document
                """).param("project", project).param("document", document).update();
    }

    public void allowExternal(long project, boolean allowed) {
        jdbc.sql("UPDATE dlc_project SET allow_external_ai = :allowed WHERE id = :project")
                .param("allowed", allowed).param("project", project).update();
    }

    public List<Member> members(long project) {
        return planMembers(project).stream().map(item -> new Member(item.username(), item.name(), item.access())).toList();
    }

    public List<PlanMember> planMembers(long project) {
        return jdbc.sql("""
                SELECT u.id, u.username, u.nickname AS name,
                    CASE WHEN p.owner_user_id = u.id THEN 'owner' ELSE m.access END AS access
                FROM dlc_project p
                JOIN system_users u ON u.tenant_id = p.tenant_id AND u.status = 0 AND u.deleted = 0
                LEFT JOIN dlc_project_member m ON m.project_id = p.id AND m.user_id = u.id
                WHERE p.id = :project AND (p.owner_user_id = u.id OR m.user_id IS NOT NULL)
                ORDER BY (p.owner_user_id = u.id) DESC, u.username
                """).param("project", project).query(PlanMember.class).list();
    }

    boolean hasVersionedPlan(long project) {
        return jdbc.sql("SELECT project_id FROM dlc_project_plan WHERE project_id=:project").param("project", project)
                .query(Long.class).optional().isPresent();
    }

    public record PlanMember(long id, String username, String name, String access) {}

    public void share(long project, long tenant, long owner, String username, String access) {
        long member = jdbc.sql("""
                SELECT id FROM system_users WHERE tenant_id = :tenant AND username = :username
                    AND status = 0 AND deleted = 0 AND id <> :owner
                """).param("tenant", tenant).param("username", username).param("owner", owner)
                .query(Long.class).optional().orElseThrow(() -> new ServiceException(400, "请输入本企业内其他已启用用户的登录名。"));
        if ("remove".equals(access)) {
            jdbc.sql("DELETE FROM dlc_project_member WHERE project_id = :project AND user_id = :member")
                    .param("project", project).param("member", member).update();
            return;
        }
        jdbc.sql("""
                INSERT INTO dlc_project_member (project_id, user_id, access) VALUES (:project, :member, :access)
                ON CONFLICT (project_id, user_id) DO UPDATE SET access = excluded.access
                """).param("project", project).param("member", member).param("access", access).update();
    }

    public void addAttachment(long project, Attachment attachment) {
        jdbc.sql("INSERT INTO dlc_attachment (id, project_id, name, body) VALUES (:id, :project, :name, :body)")
                .param("id", attachment.id()).param("project", project).param("name", attachment.name())
                .param("body", attachment.body()).update();
    }

    public Attachment attachment(long project, UUID id) {
        return jdbc.sql("SELECT id, name, body FROM dlc_attachment WHERE project_id = :project AND id = :id")
                .param("project", project).param("id", id).query(Attachment.class).optional()
                .orElseThrow(() -> new ServiceException(404, "找不到来源素材。"));
    }

    public record Actor(String access, String name, boolean allowExternalAi) {}
    public record Member(String username, String name, String access) {}
    public record Attachment(UUID id, String name, byte[] body) {}
}
