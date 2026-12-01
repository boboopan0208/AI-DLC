package cn.iocoder.yudao.module.dlc.service;

import cn.iocoder.yudao.framework.common.exception.ServiceException;
import cn.iocoder.yudao.framework.common.util.json.JsonUtils;
import cn.iocoder.yudao.framework.datapermission.core.annotation.DataPermission;
import cn.iocoder.yudao.framework.tenant.core.util.TenantUtils;
import cn.iocoder.yudao.module.system.controller.admin.dept.vo.dept.DeptSaveReqVO;
import cn.iocoder.yudao.module.system.controller.admin.dept.vo.post.PostSaveReqVO;
import cn.iocoder.yudao.module.system.controller.admin.user.vo.user.UserSaveReqVO;
import cn.iocoder.yudao.module.system.service.dept.DeptService;
import cn.iocoder.yudao.module.system.service.dept.PostService;
import cn.iocoder.yudao.module.system.service.user.AdminUserService;
import jakarta.annotation.PostConstruct;
import jakarta.annotation.PreDestroy;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

import javax.sql.DataSource;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.OffsetDateTime;
import java.util.HashMap;
import java.util.HexFormat;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;

import static cn.iocoder.yudao.module.dlc.service.AiSettings.require;
import static cn.iocoder.yudao.module.dlc.service.AiSettings.valid;

@Service
public class DirectorySync {
    private static final String CREDENTIAL_DOMAIN = "directory:";
    private static final String COLUMNS = "id, tenant_id, name, provider, config::text, secret, interval_minutes, enabled, next_sync_at";
    private final JdbcClient jdbc;
    private final TransactionTemplate tx;
    private final DirectoryReader reader;
    private final AiModelCredentials credentials;
    private final AdminUserService users;
    private final DeptService depts;
    private final PostService posts;
    private final java.util.concurrent.ScheduledExecutorService scheduler = Executors.newSingleThreadScheduledExecutor(task -> {
        var thread = new Thread(task, "dlc-directory-sync");
        thread.setDaemon(true);
        return thread;
    });

    DirectorySync(DataSource source, PlatformTransactionManager transactions, DirectoryReader reader, AiModelCredentials credentials,
                  AdminUserService users, DeptService depts, PostService posts) {
        jdbc = JdbcClient.create(source);
        tx = new TransactionTemplate(transactions);
        this.reader = reader;
        this.credentials = credentials;
        this.users = users;
        this.depts = depts;
        this.posts = posts;
    }

    @PostConstruct
    void start() { scheduler.scheduleWithFixedDelay(this::runDue, 30, 60, TimeUnit.SECONDS); }
    @PreDestroy
    void stop() { scheduler.shutdownNow(); }

    public List<Source> sources(long tenant) {
        return jdbc.sql("SELECT " + COLUMNS + " FROM dlc_directory_source WHERE tenant_id=:tenant ORDER BY name")
                .param("tenant", tenant).query(Stored.class).list().stream().map(Stored::display).toList();
    }

    public List<Run> history(long tenant, UUID id) {
        load(tenant, id, false);
        return jdbc.sql("""
                SELECT id,created_at,state,summary::text AS result,error,operator_id FROM dlc_directory_run
                WHERE tenant_id=:tenant AND source_id=:id ORDER BY created_at DESC LIMIT 30
                """).param("tenant", tenant).param("id", id).query(RunRow.class).list().stream().map(RunRow::display).toList();
    }

    public Source save(long tenant, Save request) {
        var config = validate(request);
        return tx.execute(status -> {
            var previous = request.id() == null ? null : load(tenant, request.id(), true);
            if (previous != null && !sameIdentity(previous, request.provider(), config)) {
                throw new ServiceException(409, "连接来源标识已绑定。切换 AD 地址、搜索基准或 Entra 租户时，请新建连接。");
            }
            UUID id = previous == null ? UUID.randomUUID() : previous.id();
            String secret = request.secret() != null && !request.secret().isBlank()
                    ? credentials.seal(tenant, id, request.secret(), CREDENTIAL_DOMAIN) : previous == null ? null : previous.secret();
            require(secret != null, "请填写目录连接凭证。");
            jdbc.sql("""
                    INSERT INTO dlc_directory_source(id,tenant_id,name,provider,config,secret,interval_minutes,enabled,next_sync_at)
                    VALUES (:id,:tenant,:name,:provider,CAST(:config AS jsonb),:secret,:interval,:enabled,
                        CASE WHEN :enabled AND :interval>0 THEN now()+:interval * interval '1 minute' ELSE NULL END)
                    ON CONFLICT(id) DO UPDATE SET name=excluded.name,config=excluded.config,secret=excluded.secret,
                        interval_minutes=excluded.interval_minutes,enabled=excluded.enabled,next_sync_at=excluded.next_sync_at
                    WHERE dlc_directory_source.tenant_id=excluded.tenant_id
                    """).param("tenant", tenant).param("id", id).param("name", request.name().strip())
                    .param("provider", request.provider()).param("config", JsonUtils.toJsonString(config)).param("secret", secret)
                    .param("interval", request.intervalMinutes()).param("enabled", request.enabled()).update();
            return load(tenant, id, false).display();
        });
    }

    public Probe test(long tenant, Save request) {
        var config = validate(request);
        var saved = request.id() == null ? null : load(tenant, request.id(), false);
        String secret = request.secret();
        if (secret == null || secret.isBlank()) {
            require(saved != null && sameIdentity(saved, request.provider(), config), "请填写当前连接凭证。");
            secret = credentials.unseal(tenant, saved.id(), saved.secret(), CREDENTIAL_DOMAIN);
        }
        var result = reader.read(request.provider(), config, secret, true);
        return new Probe(result.company(), result.people().size());
    }

    @DataPermission(enable = false)
    public Summary synchronize(long tenant, UUID id, Long operator) {
        return synchronize(tenant, id, operator, false);
    }

    private Summary synchronize(long tenant, UUID id, Long operator, boolean scheduled) {
        var applied = new AtomicReference<Summary>();
        var started = new java.util.concurrent.atomic.AtomicBoolean();
        try {
            TenantUtils.execute(tenant, (Runnable) () -> applied.set(tx.execute(status -> {
                var source = load(tenant, id, true);
                if (scheduled && (source.nextSyncAt() == null || source.nextSyncAt().isAfter(OffsetDateTime.now()))) return null;
                require(source.enabled(), "请先启用此目录连接。");
                started.set(true);
                var snapshot = reader.read(source.provider(), source.settings(),
                        credentials.unseal(tenant, id, source.secret(), CREDENTIAL_DOMAIN), false);
                var summary = apply(source, snapshot);
                record(source, operator, summary, null);
                return summary;
            })));
        } catch (RuntimeException error) {
            if (!started.get()) throw error;
            String message = error instanceof ServiceException service ? service.getMessage() : "目录数据未写入。请检查本地账号、部门及岗位配置。";
            tx.executeWithoutResult(status -> record(load(tenant, id, true), operator, null, message));
            throw new ServiceException(409, message);
        }
        return applied.get();
    }

    private Summary apply(Stored source, DirectoryReader.Snapshot snapshot) {
        Set<String> unique = new java.util.HashSet<>();
        require(snapshot.people().stream().allMatch(person -> unique.add(person.id())), "目录返回了重复身份，同步已暂停。");
        var links = new HashMap<String, Link>();
        jdbc.sql("SELECT kind,external_id,local_id,source_enabled FROM dlc_directory_link WHERE tenant_id=:tenant AND source_id=:source")
                .param("tenant", source.tenantId()).param("source", source.id()).query(Link.class).list()
                .forEach(link -> links.put(link.kind() + ":" + link.externalId(), link));
        Map<String, Long> companies = new HashMap<>();
        Set<Long> departments = new LinkedHashSet<>();
        Set<Long> jobs = new LinkedHashSet<>();
        int created = 0, updated = 0, unchanged = 0, conflicts = 0, disabled = 0;
        if (snapshot.people().isEmpty()) return new Summary(0, 0, 0, 0, 0, 0, 0, 0, 0);
        for (var person : snapshot.people()) {
            String account = account(person);
            var link = links.get("user:" + person.id());
            var existing = link == null ? null : users.getUser(link.localId());
            if ((link != null && existing == null) || (link == null && users.getUserByUsername(account) != null)) {
                conflicts++;
                continue;
            }
            String company = person.company().isBlank() ? snapshot.company() : person.company();
            long root = companies.computeIfAbsent(company, name -> unit(source, links, "company", name, name, 0));
            long dept = root;
            String key = company;
            for (String segment : person.departments()) {
                key += "\u001f" + segment;
                dept = unit(source, links, "department", key, segment, dept);
                departments.add(dept);
            }
            Long post = person.job().isBlank() ? null : job(source, links, person.job());
            if (post != null) jobs.add(post);
            var input = new UserSaveReqVO();
            input.setUsername(existing == null ? account : existing.getUsername());
            input.setNickname(shortName(person.name().isBlank() ? person.account() : person.name(), 30));
            input.setDeptId(dept);
            input.setPostIds(post == null ? Set.of() : Set.of(post));
            String email = person.email().length() <= 50 && person.email().matches("[^\\s@]+@[^\\s@]+") ? person.email() : null;
            if (email != null && jdbc.sql("SELECT count(*) FROM system_users WHERE tenant_id=:tenant AND lower(email)=lower(:email) AND deleted=0 AND id<>:id")
                    .param("tenant", source.tenantId()).param("email", email).param("id", existing == null ? 0L : existing.getId()).query(Long.class).single() > 0) {
                email = existing == null ? null : existing.getEmail();
                conflicts++;
            }
            input.setEmail(email);
            long id;
            if (existing == null) {
                input.setPassword(UUID.randomUUID().toString().replace("-", "").substring(0, 16));
                id = users.createUser(input);
                created++;
            } else {
                id = existing.getId();
                input.setId(id);
                if (!java.util.Objects.equals(existing.getNickname(), input.getNickname()) || !java.util.Objects.equals(existing.getDeptId(), dept)
                        || !java.util.Objects.equals(existing.getEmail(), email == null ? existing.getEmail() : email)
                        || !java.util.Objects.equals(existing.getPostIds() == null ? Set.of() : existing.getPostIds(), input.getPostIds())) {
                    users.updateUser(input);
                    updated++;
                } else unchanged++;
            }
            if (!person.enabled() && (existing == null || existing.getStatus() == 0)) {
                users.updateUserStatus(id, 1);
                disabled++;
            }
            saveLink(source, links, "user", person.id(), id, person.account(), person.enabled());
        }
        return new Summary(snapshot.people().size(), companies.size(), departments.size(), jobs.size(), created, updated, unchanged, conflicts, disabled);
    }

    private long unit(Stored source, Map<String, Link> links, String kind, String key, String name, long parent) {
        String external = digest(key);
        var link = links.get(kind + ":" + external);
        if (link != null) return link.localId();
        String localName = shortName(name, 30);
        long id = jdbc.sql("SELECT id FROM system_dept WHERE tenant_id=:tenant AND parent_id=:parent AND name=:name AND deleted=0 AND status=0 ORDER BY id LIMIT 1")
                .param("tenant", source.tenantId()).param("parent", parent).param("name", localName).query(Long.class).optional().orElseGet(() -> {
                    var input = new DeptSaveReqVO();
                    input.setName(localName); input.setParentId(parent); input.setSort(0); input.setStatus(0);
                    return depts.createDept(input);
                });
        saveLink(source, links, kind, external, id, name, true);
        return id;
    }

    private long job(Stored source, Map<String, Link> links, String name) {
        String external = digest(name);
        var link = links.get("post:" + external);
        if (link != null) return link.localId();
        String localName = shortName(name, 50);
        long id = jdbc.sql("SELECT id FROM system_post WHERE tenant_id=:tenant AND name=:name AND deleted=0 AND status=0 ORDER BY id LIMIT 1")
                .param("tenant", source.tenantId()).param("name", localName).query(Long.class).optional().orElseGet(() -> {
                    var input = new PostSaveReqVO();
                    input.setName(localName); input.setCode("DIR-" + external.substring(0, 24)); input.setSort(0); input.setStatus(0);
                    return posts.createPost(input);
                });
        saveLink(source, links, "post", external, id, name, true);
        return id;
    }

    private void saveLink(Stored source, Map<String, Link> links, String kind, String external, long local, String name, boolean enabled) {
        jdbc.sql("""
                INSERT INTO dlc_directory_link(tenant_id,source_id,kind,external_id,local_id,external_name,source_enabled)
                VALUES (:tenant,:source,:kind,:external,:local,:name,:enabled)
                ON CONFLICT (tenant_id,source_id,kind,external_id) DO UPDATE SET
                    external_name=excluded.external_name,source_enabled=excluded.source_enabled,synced_at=now()
                """).param("tenant", source.tenantId()).param("source", source.id()).param("kind", kind).param("external", external)
                .param("local", local).param("name", name).param("enabled", enabled).update();
        links.put(kind + ":" + external, new Link(kind, external, local, enabled));
    }

    private void record(Stored source, Long actor, Summary summary, String error) {
        jdbc.sql("""
                INSERT INTO dlc_directory_run(id,tenant_id,source_id,state,summary,error,operator_id)
                VALUES (:run,:tenant,:source,:state,CAST(:summary AS jsonb),:error,:operator)
                """).param("run", UUID.randomUUID()).param("tenant", source.tenantId()).param("source", source.id())
                .param("state", summary == null ? "failed" : "success").param("summary", summary == null ? null : JsonUtils.toJsonString(summary))
                .param("error", error == null ? null : shortName(error, 300)).param("operator", actor).update();
        jdbc.sql("""
                UPDATE dlc_directory_source SET next_sync_at=CASE WHEN enabled AND interval_minutes>0
                    THEN now()+interval_minutes * interval '1 minute' ELSE NULL END WHERE tenant_id=:tenant AND id=:source
                """).param("tenant", source.tenantId()).param("source", source.id()).update();
    }

    private void runDue() {
        try {
            var due = jdbc.sql("""
                    SELECT d.id,d.tenant_id FROM dlc_directory_source d JOIN system_tenant t ON t.id=d.tenant_id
                    WHERE d.enabled AND d.next_sync_at<=now() AND t.deleted=0 AND t.status=0 ORDER BY d.next_sync_at LIMIT 5
                    """).query(Due.class).list();
            for (var source : due) {
                try { synchronize(source.tenantId(), source.id(), null, true); }
                catch (RuntimeException error) { /* Run errors are recorded without including credentials. */ }
            }
        } catch (RuntimeException error) {
            org.slf4j.LoggerFactory.getLogger(DirectorySync.class).warn("Directory schedule scan unavailable ({})", error.getClass().getSimpleName());
        }
    }

    private Stored load(long tenant, UUID id, boolean lock) {
        return jdbc.sql("SELECT " + COLUMNS + " FROM dlc_directory_source WHERE tenant_id=:tenant AND id=:id" + (lock ? " FOR UPDATE" : ""))
                .param("tenant", tenant).param("id", id).query(Stored.class).optional().orElseThrow(() -> new ServiceException(404, "找不到当前企业的目录连接。"));
    }

    private DirectoryReader.Config validate(Save request) {
        require(request != null && valid(request.name(), 100) && request.provider() != null && request.intervalMinutes() != null
                && (request.intervalMinutes() == 0 || request.intervalMinutes() >= 15 && request.intervalMinutes() <= 10080)
                && (request.secret() == null || request.secret().length() <= 4096), "请填写连接名称、服务类型和有效同步间隔。");
        return reader.checked(request.provider(), request.config());
    }

    private static boolean sameIdentity(Stored saved, String provider, DirectoryReader.Config next) {
        if (!saved.provider().equals(provider)) return false;
        var settings = saved.settings();
        return "entra".equals(provider) ? settings.tenantId().equals(next.tenantId())
                : settings.endpoint().equalsIgnoreCase(next.endpoint()) && settings.baseDn().equalsIgnoreCase(next.baseDn());
    }

    private static String shortName(String value, int length) {
        String name = value.strip();
        if (name.isEmpty()) return "目录账户";
        int count = name.codePointCount(0, name.length());
        return name.substring(0, name.offsetByCodePoints(0, Math.min(count, length)));
    }

    private static String account(DirectoryReader.Person person) {
        String value = person.account().split("@", 2)[0].toLowerCase(Locale.ROOT);
        return value.matches("[a-z0-9]{4,30}") ? value : "dir" + digest(person.id()).substring(0, 24);
    }

    private static String digest(String value) {
        try { return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8))); }
        catch (NoSuchAlgorithmException error) { throw new IllegalStateException(error); }
    }

    public record Save(UUID id, String name, String provider, DirectoryReader.Config config, String secret, Integer intervalMinutes, boolean enabled) {}
    public record Source(UUID id, String name, String provider, DirectoryReader.Config config, int intervalMinutes, boolean enabled, OffsetDateTime nextSyncAt) {}
    public record Probe(String company, int sampleUsers) {}
    public record Summary(int read, int companies, int departments, int posts, int created, int updated, int unchanged, int conflicts, int disabled) {}
    public record Run(UUID id, OffsetDateTime createdAt, String state, Summary result, String error, Long operatorId) {}
    private record Stored(UUID id, long tenantId, String name, String provider, String config, String secret, int intervalMinutes,
                          boolean enabled, OffsetDateTime nextSyncAt) {
        DirectoryReader.Config settings() { return JsonUtils.parseObject(config, DirectoryReader.Config.class); }
        Source display() { return new Source(id, name, provider, settings(), intervalMinutes, enabled, nextSyncAt); }
    }
    private record Link(String kind, String externalId, long localId, boolean sourceEnabled) {}
    private record Due(UUID id, long tenantId) {}
    private record RunRow(UUID id, OffsetDateTime createdAt, String state, String result, String error, Long operatorId) {
        Run display() { return new Run(id, createdAt, state, result == null ? null : JsonUtils.parseObject(result, Summary.class), error, operatorId); }
    }
}
