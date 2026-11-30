package cn.iocoder.yudao.module.dlc.service;

import cn.iocoder.yudao.framework.common.exception.ServiceException;
import cn.iocoder.yudao.framework.common.util.json.JsonUtils;
import tools.jackson.databind.JsonNode;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import javax.sql.DataSource;
import java.util.Comparator;
import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.regex.Pattern;

@Service
public class KnowledgeService {
    private static final Pattern TERMS = Pattern.compile("[\\p{IsHan}]+|[\\p{L}\\p{N}]{2,}");
    private static final String DOCUMENT_ACCESS = """
            (d.enterprise_shared AND CAST(:project AS bigint) IS NULL OR EXISTS (
                SELECT 1 FROM dlc_project q WHERE q.tenant_id = :tenant
                  AND (CAST(:project AS bigint) IS NULL OR q.id = :project)
                  AND (q.owner_user_id = :user OR EXISTS (SELECT 1 FROM dlc_project_member m WHERE m.project_id = q.id AND m.user_id = :user))
                  AND (d.project_id = q.id OR d.enterprise_shared OR EXISTS (
                    SELECT 1 FROM dlc_knowledge_grant g WHERE g.document_id = d.id AND g.target_project_id = q.id))))
            """;
    private final JdbcClient jdbc;
    private final WorkspaceRepository projects;
    private final WorkspaceService workspaces;
    private final WeKnora weknora;

    public KnowledgeService(DataSource source, WorkspaceRepository projects, WorkspaceService workspaces, WeKnora weknora) {
        jdbc = JdbcClient.create(source);
        this.projects = projects;
        this.workspaces = workspaces;
        this.weknora = weknora;
    }

    @Transactional
    public List<Document> list(long tenant, long user, long project) {
        projects.access(tenant, user, project);
        return visible(tenant, project);
    }

    @Transactional
    public Document add(long tenant, long user, long project, Import request) {
        var actor = projects.access(tenant, user, project);
        if ("viewer".equals(actor.access())) throw new ServiceException(403, "当前项目权限仅可查看。");
        String title;
        String version;
        List<DocumentMaterial.Part> parts;
        if (request.attachment() != null) {
            var attachment = projects.attachment(project, request.attachment());
            title = attachment.name();
            version = "1.0";
            try { parts = DocumentMaterial.parts(attachment); }
            catch (ServiceException noLocalText) {
                if (!weknora.configured()) throw noLocalText;
                parts = List.of();
            }
        } else {
            WorkspaceService.Requirement requirement = workspaces.view(tenant, user, project).workspace().requirements().stream()
                    .filter(item -> item.id().equals(request.requirement())).findFirst().orElseThrow(KnowledgeService::notFound);
            var revision = requirement.versions().stream().filter(item -> request.version() != null && item.number() == request.version()).findFirst()
                    .orElseThrow(KnowledgeService::notFound);
            title = requirement.title();
            version = "v" + revision.number() + ".0";
            parts = List.of(new DocumentMaterial.Part("正文", "业务目标\n" + revision.fields().get("goal") + "\n\n范围与业务流程\n"
                    + revision.fields().get("scope") + "\n\n验收条件\n" + revision.fields().get("acceptance")
                    + "\n\n待确认事项\n" + revision.fields().get("questions")));
        }
        UUID id = UUID.randomUUID();
        jdbc.sql("""
                INSERT INTO dlc_knowledge_document(id, tenant_id, project_id, attachment_id, title, version)
                VALUES (:id, :tenant, :project, :attachment, :title, :version)
                """).param("id", id).param("tenant", tenant).param("project", project).param("attachment", request.attachment())
                .param("title", title).param("version", version).update();
        int ordinal = 1;
        for (var part : parts) {
            int[] points = part.text().codePoints().limit(90000).toArray();
            for (int start = 0; start < points.length && ordinal <= 1200; start += 750) {
                int size = Math.min(points.length - start, 900);
                String fragment = new String(points, start, size).strip();
                if (!fragment.isEmpty()) {
                    String heading = part.location() + " · 片段 " + ordinal;
                    jdbc.sql("INSERT INTO dlc_knowledge_chunk(document_id, ordinal, heading, content) VALUES (:id, :ordinal, :heading, :content)")
                            .param("id", id).param("ordinal", ordinal++).param("heading", heading).param("content", fragment).update();
                }
                if (start + size == points.length) break;
            }
        }
        return visible(tenant, project).stream().filter(item -> item.id().equals(id)).findFirst().orElseThrow();
    }

    @Transactional
    public List<Long> grant(long tenant, long user, long project, UUID document, long targetProject, boolean enabled) {
        var actor = projects.access(tenant, user, project);
        if (!"owner".equals(actor.access())) throw new ServiceException(403, "只有资料项目负责人可以调整引用授权。");
        findOwned(tenant, project, document);
        int target = jdbc.sql("SELECT count(*) FROM dlc_project WHERE id = :target AND tenant_id = :tenant AND id <> :project")
                .param("target", targetProject).param("tenant", tenant).param("project", project).query(Integer.class).single();
        if (target == 0) throw notFound();
        String sql = enabled ? "INSERT INTO dlc_knowledge_grant(document_id, target_project_id) VALUES (:id, :target) ON CONFLICT DO NOTHING"
                : "DELETE FROM dlc_knowledge_grant WHERE document_id = :id AND target_project_id = :target";
        jdbc.sql(sql).param("id", document).param("target", targetProject).update();
        return grants(document);
    }

    @Transactional
    public List<Long> grants(long tenant, long user, long project, UUID document) {
        var actor = projects.access(tenant, user, project);
        if (!"owner".equals(actor.access())) throw new ServiceException(403, "只有资料项目负责人可以查看授权。");
        findOwned(tenant, project, document);
        return grants(document);
    }

    private List<Long> grants(UUID document) {
        return jdbc.sql("SELECT target_project_id FROM dlc_knowledge_grant WHERE document_id = :id ORDER BY target_project_id")
                .param("id", document).query(Long.class).list();
    }

    private void findOwned(long tenant, long project, UUID document) {
        jdbc.sql("SELECT id FROM dlc_knowledge_document WHERE id = :id AND tenant_id = :tenant AND project_id = :project")
                .param("id", document).param("tenant", tenant).param("project", project).query(UUID.class).optional()
                .orElseThrow(KnowledgeService::notFound);
    }

    public List<Chunk> chunks(long tenant, long project, List<UUID> ids) {
        if (ids == null || ids.isEmpty()) return List.of();
        AiSettings.require(ids.size() <= 10 && ids.stream().noneMatch(java.util.Objects::isNull), "每次最多引用 10 份有权限的文档。");
        Set<UUID> allowed = new HashSet<>(visible(tenant, project).stream().map(Document::id).toList());
        if (!allowed.containsAll(ids)) throw new ServiceException(403, "所选知识资料没有引用权限或授权已撤销。");
        return jdbc.sql("""
                SELECT d.id, d.project_id, p.name AS project_name, d.title, d.version, c.ordinal, c.heading, c.content,
                    c.embedding_model, c.embedding::text AS embedding
                FROM dlc_knowledge_document d JOIN dlc_project p ON p.id = d.project_id
                JOIN dlc_knowledge_chunk c ON c.document_id = d.id
                WHERE d.tenant_id = :tenant AND d.id IN (:ids)
                  AND (d.enterprise_shared OR d.project_id = :project OR EXISTS (SELECT 1 FROM dlc_knowledge_grant g
                      WHERE g.document_id = d.id AND g.target_project_id = :project))
                ORDER BY d.id, c.ordinal LIMIT 1200
                """).param("tenant", tenant).param("ids", ids).param("project", project).query(Chunk.class).list();
    }

    public boolean remoteAvailable() { return weknora.configured(); }

    public List<Document> enterpriseDocuments(long tenant) {
        return jdbc.sql("""
                SELECT d.id, d.project_id, p.name AS project_name, d.title, d.version, d.enterprise_shared,
                    (d.weknora_id IS NOT NULL) AS remote_linked,
                    EXISTS(SELECT 1 FROM dlc_knowledge_chunk c WHERE c.document_id = d.id AND c.embedding_model IS NOT NULL) AS vector_indexed
                FROM dlc_knowledge_document d JOIN dlc_project p ON p.id = d.project_id
                WHERE d.tenant_id = :tenant AND d.enterprise_shared ORDER BY d.created_at DESC
                """).param("tenant", tenant).query(Document.class).list();
    }

    @Transactional
    public void shareEnterprise(long tenant, long user, long project, UUID document, boolean shared) {
        if ("viewer".equals(projects.access(tenant, user, project).access())) throw new ServiceException(403, "当前项目权限仅可查看。");
        findOwned(tenant, project, document);
        jdbc.sql("UPDATE dlc_knowledge_document SET enterprise_shared = :shared WHERE id = :id AND tenant_id = :tenant AND project_id = :project")
                .param("id", document).param("tenant", tenant).param("project", project).param("shared", shared).update();
    }

    @Transactional
    public void sync(long tenant, long user, long project, UUID document) {
        if ("viewer".equals(projects.access(tenant, user, project).access())) throw new ServiceException(403, "当前项目权限仅可查看。");
        findOwned(tenant, project, document);
        var source = jdbc.sql("SELECT attachment_id, weknora_id FROM dlc_knowledge_document WHERE id = :id")
                .param("id", document).query(RemoteSource.class).single();
        if (source.weknoraId() != null) return;
        byte[] body;
        String extension;
        if (source.attachmentId() != null) {
            var attachment = projects.attachment(project, source.attachmentId());
            body = attachment.body();
            extension = attachment.name().substring(attachment.name().lastIndexOf('.'));
        } else {
            body = String.join("\n\n", jdbc.sql("SELECT content FROM dlc_knowledge_chunk WHERE document_id = :id ORDER BY ordinal")
                    .param("id", document).query(String.class).list()).getBytes(StandardCharsets.UTF_8);
            extension = ".md";
        }
        String external = weknora.upload(document + extension, body);
        jdbc.sql("UPDATE dlc_knowledge_document SET weknora_id = :external WHERE id = :id")
                .param("external", external).param("id", document).update();
    }

    public List<Citation> query(long tenant, long user, Long project, boolean enterprise, LocalDate from, LocalDate to, String question) {
        if (project != null) projects.access(tenant, user, project);
        var visible = jdbc.sql("""
                SELECT d.id, d.project_id, p.name AS project_name, d.title, d.version, d.weknora_id
                FROM dlc_knowledge_document d JOIN dlc_project p ON p.id = d.project_id AND p.tenant_id = d.tenant_id
                WHERE d.tenant_id = :tenant AND (NOT :enterprise OR d.enterprise_shared)
                  AND (CAST(:from AS date) IS NULL OR d.created_at >= (CAST(:from AS timestamp) AT TIME ZONE 'Asia/Shanghai'))
                  AND (CAST(:to AS date) IS NULL OR d.created_at < (CAST(:to AS timestamp) AT TIME ZONE 'Asia/Shanghai') + interval '1 day')
                  AND
                """ + DOCUMENT_ACCESS).param("tenant", tenant).param("user", user).param("project", project).param("enterprise", enterprise)
                .param("from", from).param("to", to).query(VisibleDocument.class).list();
        if (visible.isEmpty()) return List.of();
        List<Citation> remoteCitations = remoteSearch(visible, question);
        Set<String> tokens = terms(question);
        var local = visible.stream().map(VisibleDocument::id).toList();
        List<Chunk> matches = tokens.isEmpty() ? List.of() : jdbc.sql("""
                SELECT d.id, d.project_id, p.name AS project_name, d.title, d.version, c.ordinal, c.heading, c.content,
                    c.embedding_model, c.embedding::text AS embedding
                FROM dlc_knowledge_document d JOIN dlc_project p ON p.id = d.project_id
                JOIN dlc_knowledge_chunk c ON c.document_id = d.id
                WHERE d.tenant_id = :tenant AND d.id IN (:ids)
                  AND EXISTS (SELECT 1 FROM unnest(string_to_array(:tokens, ' ')) AS token(term)
                              WHERE position(token.term in lower(c.content)) > 0)
                """).param("tenant", tenant).param("ids", local).param("tokens", String.join(" ", tokens)).query(Chunk.class).list();
        return merge(remoteCitations, search(matches, question, null, null));
    }

    Set<UUID> authorizedDocuments(long tenant, long user, java.util.Collection<UUID> ids) {
        if (ids.isEmpty()) return Set.of();
        return new HashSet<>(jdbc.sql("SELECT d.id FROM dlc_knowledge_document d WHERE d.tenant_id=:tenant AND d.id IN (:ids) AND "
                        + DOCUMENT_ACCESS).param("tenant", tenant).param("user", user).param("project", null)
                .param("ids", ids).query(UUID.class).list());
    }

    List<Citation> remoteReferences(long tenant, long project, List<UUID> ids, String input) {
        if (!weknora.configured() || ids.isEmpty()) return List.of();
        var linked = jdbc.sql("""
                SELECT d.id, d.project_id, p.name AS project_name, d.title, d.version, d.weknora_id
                FROM dlc_knowledge_document d JOIN dlc_project p ON p.id = d.project_id AND p.tenant_id = d.tenant_id
                WHERE d.tenant_id = :tenant AND d.id IN (:ids) AND d.weknora_id IS NOT NULL
                    AND (d.project_id = :project OR d.enterprise_shared OR EXISTS (SELECT 1 FROM dlc_knowledge_grant g
                        WHERE g.document_id = d.id AND g.target_project_id = :project))
                """).param("tenant", tenant).param("project", project).param("ids", ids).query(VisibleDocument.class).list();
        return remoteSearch(linked, input.codePoints().limit(2000).collect(StringBuilder::new, StringBuilder::appendCodePoint, StringBuilder::append).toString());
    }

    private List<Citation> remoteSearch(List<VisibleDocument> visible, String question) {
        var remote = new HashMap<String, VisibleDocument>();
        visible.stream().filter(item -> item.weknoraId() != null).forEach(item -> remote.put(item.weknoraId(), item));
        var remoteCitations = new java.util.ArrayList<Citation>();
        List<String> remoteIds = remote.keySet().stream().sorted().toList();
        for (int start = 0; start < remoteIds.size(); start += 100) {
            var result = weknora.search(question, remoteIds.subList(start, Math.min(start + 100, remoteIds.size())));
            if (result != null && result.isArray()) for (JsonNode row : result) {
                var source = remote.get(row.path("knowledge_id").asText());
                String content = row.path("content").asText();
                if (source != null && !content.isBlank()) {
                    var meta = row.path("metadata");
                    String location = meta.path("sheet_name").asText();
                    if (location.isBlank()) location = meta.hasNonNull("page") ? "第 " + meta.path("page").asText() + " 页"
                            : "检索片段" + (row.hasNonNull("chunk_index") ? " " + row.path("chunk_index").asText() : "");
                    remoteCitations.add(new Citation(source.id(), source.projectId(), source.projectName(), source.title(),
                            source.version(), location, content.substring(0, Math.min(content.length(), 2000))));
                }
            }
        }
        return remoteCitations;
    }

    static List<Citation> merge(List<Citation> remote, List<Citation> local) {
        return java.util.stream.Stream.concat(remote.stream().limit(4), local.stream()).distinct().limit(8).toList();
    }

    public void index(UUID document, UUID model, List<double[]> vectors) {
        for (int i = 0; i < vectors.size(); i++) {
            jdbc.sql("UPDATE dlc_knowledge_chunk SET embedding_model = :model, embedding = CAST(:vector AS jsonb) WHERE document_id = :id AND ordinal = :ordinal")
                    .param("model", model).param("vector", JsonUtils.toJsonString(vectors.get(i)))
                    .param("id", document).param("ordinal", i + 1).update();
        }
    }

    public List<Citation> search(List<Chunk> chunks, String query, UUID model, double[] vector) {
        Set<String> terms = terms(query);
        return chunks.stream().map(chunk -> {
            Set<String> present = terms(chunk.content());
            long exact = terms.stream().filter(present::contains).count();
            double semantic = model != null && model.equals(chunk.embeddingModel())
                    ? cosine(vector, JsonUtils.parseObject(chunk.embedding(), double[].class)) : 0;
            return Map.entry(chunk, Math.max(exact == 0 ? 0 : Math.min(1, exact / 6.0), semantic >= .48 ? semantic : 0));
        }).filter(item -> item.getValue() > 0).sorted(Map.Entry.<Chunk, Double>comparingByValue(Comparator.reverseOrder()))
                .limit(5).map(item -> {
                    Chunk chunk = item.getKey();
                    return new Citation(chunk.id(), chunk.projectId(), chunk.projectName(), chunk.title(), chunk.version(), chunk.heading(), chunk.content());
                }).toList();
    }

    private List<Document> visible(long tenant, long project) {
        return jdbc.sql("""
                SELECT d.id, d.project_id, p.name AS project_name, d.title, d.version, d.enterprise_shared,
                    (d.weknora_id IS NOT NULL) AS remote_linked,
                    EXISTS(SELECT 1 FROM dlc_knowledge_chunk c WHERE c.document_id = d.id AND c.embedding_model IS NOT NULL) AS vector_indexed
                FROM dlc_knowledge_document d JOIN dlc_project p ON p.id = d.project_id
                WHERE d.tenant_id = :tenant AND (d.enterprise_shared OR d.project_id = :project OR EXISTS (SELECT 1 FROM dlc_knowledge_grant g
                    WHERE g.document_id = d.id AND g.target_project_id = :project)) ORDER BY d.created_at DESC
                """).param("tenant", tenant).param("project", project).query(Document.class).list();
    }

    private static Set<String> terms(String input) {
        Set<String> tokens = new HashSet<>();
        var matcher = TERMS.matcher(input.toLowerCase(Locale.ROOT));
        while (matcher.find()) {
            String term = matcher.group();
            if (Character.UnicodeScript.of(term.codePointAt(0)) == Character.UnicodeScript.HAN) {
                int[] points = term.codePoints().toArray();
                for (int i = 1; i < points.length; i++) tokens.add(new String(points, i - 1, 2));
            } else tokens.add(term);
        }
        return tokens;
    }

    private static double cosine(double[] one, double[] two) {
        if (one == null || two == null || one.length != two.length) return 0;
        double dot = 0, left = 0, right = 0;
        for (int i = 0; i < one.length; i++) {
            dot += one[i] * two[i]; left += one[i] * one[i]; right += two[i] * two[i];
        }
        return left > 0 && right > 0 ? dot / Math.sqrt(left * right) : 0;
    }

    private static ServiceException notFound() { return new ServiceException(404, "找不到对应的知识资料、项目或需求版本。"); }

    public record Import(UUID attachment, String requirement, Integer version) {}
    public record Document(UUID id, long projectId, String projectName, String title, String version, boolean vectorIndexed,
                           boolean enterpriseShared, boolean remoteLinked) {}
    public record Chunk(UUID id, long projectId, String projectName, String title, String version, int ordinal, String heading,
                        String content, UUID embeddingModel, String embedding) {}
    public record Citation(UUID documentId, long projectId, String project, String document, String version, String location, String excerpt) {}
    private record RemoteSource(UUID attachmentId, String weknoraId) {}
    private record VisibleDocument(UUID id, long projectId, String projectName, String title, String version, String weknoraId) {}
}
