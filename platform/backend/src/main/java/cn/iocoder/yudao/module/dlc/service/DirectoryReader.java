package cn.iocoder.yudao.module.dlc.service;

import cn.iocoder.yudao.framework.common.exception.ServiceException;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

import javax.naming.Context;
import javax.naming.NamingException;
import javax.naming.directory.Attributes;
import javax.naming.directory.SearchControls;
import javax.naming.ldap.InitialLdapContext;
import javax.naming.ldap.LdapName;
import javax.naming.ldap.PagedResultsControl;
import javax.naming.ldap.PagedResultsResponseControl;
import java.io.IOException;
import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HexFormat;
import java.util.Hashtable;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.stream.Collectors;

import static cn.iocoder.yudao.module.dlc.service.AiSettings.require;
import static cn.iocoder.yudao.module.dlc.service.AiSettings.valid;

@Component
public class DirectoryReader {
    private static final JsonMapper JSON = JsonMapper.builder().build();
    private static final int MAX_USERS = 50_000;
    private final HttpClient client = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(8)).build();
    private final Set<String> ldapOrigins;
    private final URI authority;
    private final URI graph;

    DirectoryReader(@Value("${dlc.directory.ldap-origins:}") String ldapOrigins,
                    @Value("${dlc.directory.entra-authority:https://login.microsoftonline.com}") String authority,
                    @Value("${dlc.directory.entra-graph:https://graph.microsoft.com}") String graph) {
        this.ldapOrigins = Arrays.stream(ldapOrigins.split(",")).map(String::strip).filter(value -> !value.isBlank())
                .map(value -> ldapOrigin(uri(value))).collect(Collectors.toUnmodifiableSet());
        this.authority = serviceOrigin(authority);
        this.graph = serviceOrigin(graph);
    }

    Config checked(String provider, Config input) {
        require(input != null, "请填写连接配置。");
        String company = input.company() == null ? "" : input.company().strip();
        require(company.length() <= 200, "默认公司名称过长。");
        return switch (provider) {
            case "ad" -> {
                var address = uri(input.endpoint());
                require(ldapOrigins.contains(ldapOrigin(address)), "请先在部署配置中批准此 LDAPS 服务地址。");
                require(valid(input.baseDn(), 1000) && valid(input.bindAccount(), 300), "请填写 LDAP 搜索基准和只读绑定账号。");
                try { new LdapName(input.baseDn()); }
                catch (NamingException error) { throw failure(400, "LDAP 搜索基准 DN 无效。"); }
                yield new Config(address.toString(), input.baseDn().strip(), input.bindAccount().strip(), null, null, company);
            }
            case "entra" -> new Config(null, null, null, guid(input.tenantId()), guid(input.clientId()), company);
            default -> throw failure(400, "请选择 Active Directory 或 Microsoft Entra ID。");
        };
    }

    Snapshot read(String provider, Config settings, String secret, boolean sample) {
        var config = checked(provider, settings);
        try {
            return provider.equals("ad") ? ldap(config, secret, sample) : entra(config, secret, sample);
        } catch (javax.naming.AuthenticationException error) {
            throw failure(409, "AD 绑定认证失败。请检查只读账号和密码。");
        } catch (NamingException | IOException error) {
            throw failure(503, "目录请求失败。请检查域名、TLS 证书、搜索基准和网络连通性。");
        } catch (InterruptedException error) {
            Thread.currentThread().interrupt();
            throw failure(503, "目录同步已中断。");
        }
    }

    private Snapshot ldap(Config config, String secret, boolean sample) throws NamingException, IOException {
        var credentials = new Hashtable<String, Object>();
        credentials.put(Context.INITIAL_CONTEXT_FACTORY, "com.sun.jndi.ldap.LdapCtxFactory");
        credentials.put(Context.PROVIDER_URL, config.endpoint());
        credentials.put(Context.SECURITY_AUTHENTICATION, "simple");
        credentials.put(Context.SECURITY_PRINCIPAL, config.bindAccount());
        credentials.put(Context.SECURITY_CREDENTIALS, secret);
        credentials.put(Context.REFERRAL, "throw");
        credentials.put("com.sun.jndi.ldap.connect.timeout", "8000");
        credentials.put("com.sun.jndi.ldap.read.timeout", "15000");
        credentials.put("java.naming.ldap.attributes.binary", "objectGUID");
        var context = new InitialLdapContext(credentials, null);
        var result = new ArrayList<Person>();
        try {
            var search = new SearchControls();
            search.setSearchScope(SearchControls.SUBTREE_SCOPE);
            search.setTimeLimit(15000);
            search.setReturningAttributes(new String[]{"objectGUID","sAMAccountName","userPrincipalName","displayName","mail","company","department","title","userAccountControl"});
            byte[] cookie = null;
            do {
                context.setRequestControls(new javax.naming.ldap.Control[]{new PagedResultsControl(sample ? 1 : 500, cookie, true)});
                var rows = context.search(config.baseDn(), "(&(objectCategory=person)(objectClass=user))", search);
                try {
                    while (rows.hasMore()) {
                        var row = rows.next();
                        var attrs = row.getAttributes();
                        if (attrs.get("objectGUID") == null || !(attrs.get("objectGUID").get() instanceof byte[] id) || id.length != 16) {
                            throw failure(409, "AD 返回了缺少稳定标识的账户，请检查读取权限。");
                        }
                        String department = attr(attrs, "department");
                        List<String> departments = department.isBlank() ? units(row.getNameInNamespace(), config.baseDn()) : List.of(department);
                        int flags = Integer.parseInt(or(attr(attrs, "userAccountControl"), "0"));
                        result.add(new Person(HexFormat.of().formatHex(id), or(attr(attrs, "sAMAccountName"), attr(attrs, "userPrincipalName")),
                                attr(attrs, "displayName"), attr(attrs, "mail"), or(attr(attrs, "company"), config.company()),
                                departments, attr(attrs, "title"), (flags & 2) == 0));
                        limit(result.size());
                    }
                } finally { rows.close(); }
                cookie = null;
                var controls = context.getResponseControls();
                if (controls != null) for (var control : controls) {
                    if (control instanceof PagedResultsResponseControl page) cookie = page.getCookie();
                }
                if (!sample && Arrays.stream(controls == null ? new javax.naming.ldap.Control[0] : controls)
                        .noneMatch(PagedResultsResponseControl.class::isInstance)) throw failure(409, "AD 未返回分页控制，已暂停同步。");
            } while (!sample && cookie != null && cookie.length > 0);
            return new Snapshot(or(config.company(), "Active Directory"), result);
        } finally { context.close(); }
    }

    static List<String> units(String dn, String base) throws NamingException {
        var user = new LdapName(dn);
        var parent = new LdapName(base);
        if (!user.startsWith(parent)) return List.of();
        return user.getRdns().subList(parent.size(), user.size()).stream().filter(item -> "ou".equalsIgnoreCase(item.getType()))
                .map(item -> item.getValue().toString()).toList();
    }

    private Snapshot entra(Config config, String secret, boolean sample) throws IOException, InterruptedException {
        String scope = graph.toString() + "/.default";
        String body = "grant_type=client_credentials&client_id=" + config.clientId()
                + "&client_secret=" + encode(secret) + "&scope=" + encode(scope);
        var token = request(HttpRequest.newBuilder(authority.resolve("/" + config.tenantId() + "/oauth2/v2.0/token"))
                .header("Content-Type", "application/x-www-form-urlencoded").POST(HttpRequest.BodyPublishers.ofString(body)));
        String bearer = token.path("access_token").asText("");
        if (bearer.isBlank()) throw failure(409, "Entra 未返回应用访问令牌。");
        var org = graphGet(graph.resolve("/v1.0/organization?$select=id,displayName"), bearer);
        var organization = org.path("value").path(0);
        require(config.tenantId().equalsIgnoreCase(organization.path("id").asText()), "Entra 返回的组织与配置租户不一致。");
        String company = or(config.company(), org.path("value").path(0).path("displayName").asText("Microsoft Entra ID"));
        URI next = graph.resolve("/v1.0/users?$top=" + (sample ? 1 : 500)
                + "&$select=id,userPrincipalName,displayName,mail,companyName,department,jobTitle,accountEnabled,userType");
        var people = new ArrayList<Person>();
        var visited = new java.util.HashSet<URI>();
        do {
            if (!sameOrigin(graph, next) || !"/v1.0/users".equals(next.getPath()) || !visited.add(next) || visited.size() > 500) {
                throw failure(409, "Entra 分页地址无效，已暂停同步。");
            }
            var page = graphGet(next, bearer);
            require(page.path("value").isArray(), "Entra 用户列表格式无效。");
            for (var user : page.path("value")) {
                if ("Guest".equalsIgnoreCase(user.path("userType").asText())) continue;
                String department = user.path("department").asText("");
                people.add(new Person(guid(user.path("id").asText()), user.path("userPrincipalName").asText(""),
                        user.path("displayName").asText(""), user.path("mail").asText(""),
                        or(user.path("companyName").asText(""), company),
                        department.isBlank() ? List.of() : List.of(department), user.path("jobTitle").asText(""),
                        user.path("accountEnabled").asBoolean(false)));
                limit(people.size());
            }
            String address = page.path("@odata.nextLink").asText("");
            next = sample || address.isBlank() ? null : uri(address);
        } while (next != null);
        return new Snapshot(company, people);
    }

    private JsonNode graphGet(URI uri, String bearer) throws IOException, InterruptedException {
        return request(HttpRequest.newBuilder(uri).header("Authorization", "Bearer " + bearer).GET());
    }

    private JsonNode request(HttpRequest.Builder request) throws IOException, InterruptedException {
        var call = request.timeout(Duration.ofSeconds(20)).build();
        var response = client.send(call, HttpResponse.BodyHandlers.ofString());
        if (response.statusCode() == 429) {
            int seconds = response.headers().firstValue("Retry-After").filter(value -> value.matches("[1-9]")).map(Integer::parseInt).orElse(1);
            Thread.sleep(Duration.ofSeconds(seconds));
            response = client.send(call, HttpResponse.BodyHandlers.ofString());
        }
        if (response.statusCode() == 400 || response.statusCode() == 401 || response.statusCode() == 403) {
            throw failure(409, "Entra 拒绝访问。请核对租户、应用凭证、Graph 应用权限和管理员同意。");
        }
        if (response.statusCode() != 200) throw failure(503, "Entra 暂时无法完成请求。请检查连通性和限流状态。");
        return JSON.readTree(response.body());
    }

    private static String attr(Attributes attributes, String key) throws NamingException {
        var value = attributes.get(key);
        return value == null ? "" : value.get().toString();
    }

    private static URI uri(String value) {
        try { return URI.create(value == null ? "" : value.strip()); }
        catch (IllegalArgumentException error) { throw failure(400, "目录服务地址格式无效。"); }
    }

    private static URI serviceOrigin(String value) {
        var result = uri(value);
        require(result.getHost() != null && result.getUserInfo() == null && result.getQuery() == null && result.getFragment() == null
                && result.getPath().isEmpty() && ("https".equals(result.getScheme())
                || ("http".equals(result.getScheme()) && "127.0.0.1".equals(result.getHost()))), "目录认证服务地址无效。");
        return result;
    }

    private static String ldapOrigin(URI address) {
        require("ldaps".equalsIgnoreCase(address.getScheme()) && address.getHost() != null && address.getUserInfo() == null
                && address.getQuery() == null && address.getFragment() == null && (address.getPath().isEmpty() || "/".equals(address.getPath())),
                "AD 连接请使用已批准的 ldaps://域控地址:636。");
        return address.getHost().toLowerCase(Locale.ROOT) + ":" + (address.getPort() < 0 ? 636 : address.getPort());
    }

    private static boolean sameOrigin(URI expected, URI actual) {
        return expected.getScheme().equals(actual.getScheme()) && expected.getHost().equalsIgnoreCase(actual.getHost())
                && expected.getPort() == actual.getPort() && actual.getUserInfo() == null && actual.getFragment() == null;
    }

    private static String guid(String id) {
        require(id != null && id.matches("(?i)[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}"), "请填写有效的 Entra GUID。");
        return id.toLowerCase(Locale.ROOT);
    }

    private static String encode(String value) { return URLEncoder.encode(value, StandardCharsets.UTF_8); }
    private static String or(String value, String fallback) { return value == null || value.isBlank() ? fallback : value.strip(); }
    private static void limit(int size) { require(size <= MAX_USERS, "目录范围超过当前同步上限，请缩小范围。"); }
    private static ServiceException failure(int code, String text) { return new ServiceException(code, text); }

    public record Config(String endpoint, String baseDn, String bindAccount, String tenantId, String clientId, String company) {}
    record Person(String id, String account, String name, String email, String company, List<String> departments, String job, boolean enabled) {}
    record Snapshot(String company, List<Person> people) {}
}
