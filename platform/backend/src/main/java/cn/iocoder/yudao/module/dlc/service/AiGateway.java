package cn.iocoder.yudao.module.dlc.service;

import cn.iocoder.yudao.framework.common.exception.ServiceException;
import cn.iocoder.yudao.framework.common.util.json.JsonUtils;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.net.http.HttpTimeoutException;
import java.time.Duration;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;
import java.util.stream.Stream;

@Component
public class AiGateway {

    private static final JsonMapper RESPONSE = JsonMapper.builder().build();

    private final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(5)).build();
    private final URI endpoint;
    private final String adminKey;
    private final String callerKey;
    private final Set<String> internalOrigins;
    private final Set<String> cloudOrigins;

    public AiGateway(@Value("${dlc.ai.gateway-url:http://127.0.0.1:49151}") String endpoint,
                     @Value("${dlc.ai.gateway-admin-key:}") String adminKey,
                     @Value("${dlc.ai.gateway-caller-key:}") String callerKey,
                     @Value("${dlc.ai.internal-model-origins:http://127.0.0.1:11434,http://127.0.0.1:8000}") String internal,
                     @Value("${dlc.ai.cloud-model-origins:catalog}") String cloud) {
        this.endpoint = URI.create(endpoint);
        this.adminKey = adminKey;
        this.callerKey = callerKey.isBlank() ? adminKey : callerKey;
        internalOrigins = origins(internal);
        cloudOrigins = "catalog".equals(cloud) ? ModelProviders.defaultOrigins() : origins(cloud);
    }

    public void validateAddress(AiSettings.Model model) {
        URI provider = parseOrigin(model.baseUrl());
        Set<String> allowed = model.cloud() ? cloudOrigins : internalOrigins;
        if (!allowed.contains(origin(provider)) || model.cloud() && !"https".equals(provider.getScheme())) {
            throw new ServiceException(400, "模型地址未在对应内网或公网访问清单中。");
        }
    }

    public void register(long tenant, AiSettings.Model model, String key) {
        validateAddress(model);
        Map<String, Object> params = new LinkedHashMap<>();
        params.put("model", model.providerModel());
        params.put("api_base", model.baseUrl());
        if (model.rateLimit() > 0) params.put("rpm", model.rateLimit());
        if (key != null && !key.isBlank()) params.put("api_key", key);
        if (!params.containsKey("api_key") && model.providerModel().startsWith("openai/")) {
            if (model.cloud()) throw new ServiceException(400, "公网模型需要 API 密钥。");
            params.put("api_key", "local-model");
        }
        var payload = Map.of("model_name", alias(tenant, model.connection()), "litellm_params", params,
                "model_info", Map.of("id", model.connection().toString(), "mode", model.kind()));
        try {
            request("/model/new", "POST", adminKey, payload, 8);
        } catch (GatewayFailure error) {
            if ((error.status() != 400 && error.status() != 409) || !alreadyRegistered(tenant, model.connection())) throw error;
        }
    }

    public void updateProviderModel(AiSettings.Model model) {
        request("/model/" + model.connection() + "/update", "PATCH", adminKey,
                Map.of("litellm_params", Map.of("model", model.providerModel())), 8);
    }

    private boolean alreadyRegistered(long tenant, UUID connection) {
        String alias = alias(tenant, connection);
        try {
            JsonNode deployments = request("/model/info?model=" + alias, "GET", adminKey, Map.of(), 5).path("data");
            for (JsonNode deployment : deployments) {
                if (alias.equals(deployment.path("model_name").asText())
                        && connection.toString().equals(deployment.path("model_info").path("id").asText())) return true;
            }
        } catch (GatewayFailure ignored) {
            return false;
        }
        return false;
    }

    public JsonNode chat(long tenant, UUID model, String instruction, String context, Integer maxTokens, int timeout) {
        return chat(tenant, model, instruction, context, maxTokens, timeout, Map.of());
    }

    public JsonNode fileChat(long tenant, AiSettings.Model model, String instruction, String context, Integer maxTokens, int timeout, List<String> images) {
        var options = new LinkedHashMap<String, Object>();
        options.put("timeout", timeout);
        if (FileGeneration.deepSeek(model)) {
            options.put("response_format", Map.of("type", "json_object"));
            options.put("extra_body", Map.of("thinking", Map.of("type", "disabled")));
        } else options.putAll(structuredOptions(model));
        if (images.isEmpty()) return chat(tenant, model.connection(), instruction, context, maxTokens, timeout, options);
        var parts = new java.util.ArrayList<Map<String, ?>>();
        parts.add(Map.of("type", "text", "text", context));
        images.forEach(image -> parts.add(Map.of("type", "image_url", "image_url", Map.of("url", image))));
        return chat(tenant, model.connection(), instruction, parts, maxTokens, timeout, options);
    }

    public JsonNode probeChat(long tenant, AiSettings.Model model, String instruction, String sample, Integer maxTokens) {
        var options = structuredOptions(model);
        return chat(tenant, model.connection(), instruction, sample, maxTokens, options.isEmpty() ? 15 : 25, options);
    }

    JsonNode structuredChat(long tenant, AiSettings.Model model, String instruction, String context, Integer maxTokens, int timeout) {
        return chat(tenant, model.connection(), instruction, context, maxTokens, timeout, structuredOptions(model));
    }

    private static Map<String, ?> structuredOptions(AiSettings.Model model) {
        return AiSettings.officialKimi(model) && Set.of("kimi-k3.1-pro", "kimi-k3.1-pro-highspeed").contains(model.identifier())
                ? Map.of("reasoning_effort", "low") : Map.of();
    }

    private JsonNode chat(long tenant, UUID model, String instruction, Object context, Integer maxTokens, int timeout, Map<String, ?> options) {
        var payload = new LinkedHashMap<String, Object>(Map.of("model", alias(tenant, model),
                "messages", List.of(Map.of("role", "system", "content", instruction), Map.of("role", "user", "content", context)),
                "num_retries", 0, "disable_fallbacks", true));
        if (maxTokens != null) payload.put("max_tokens", maxTokens);
        payload.putAll(options);
        return request("/v1/chat/completions", "POST", callerKey, payload, timeout);
    }

    public JsonNode embed(long tenant, UUID model, List<String> values, int timeout) {
        return request("/v1/embeddings", "POST", callerKey, Map.of("model", alias(tenant, model), "input", values,
                "num_retries", 0, "disable_fallbacks", true), timeout);
    }

    private JsonNode request(String path, String method, String key, Map<String, ?> data, int timeout) {
        if (key.isBlank()) throw new GatewayFailure("gateway-unconfigured", 503);
        try {
            var request = HttpRequest.newBuilder(endpoint.resolve(path)).timeout(Duration.ofSeconds(timeout))
                    .header("Authorization", "Bearer " + key).header("Content-Type", "application/json")
                    .method(method, "GET".equals(method) ? HttpRequest.BodyPublishers.noBody()
                            : HttpRequest.BodyPublishers.ofString(JsonUtils.toJsonString(data))).build();
            var response = http.send(request, HttpResponse.BodyHandlers.ofString());
            int status = response.statusCode();
            if (status < 200 || status >= 300) throw new GatewayFailure(upstreamFailure(status, response.body()), status,
                    ModelRateLimit.retryAfter(response.headers().firstValue("Retry-After").orElse(null), Instant.now()));
            return RESPONSE.readTree(response.body());
        } catch (InterruptedException exception) {
            Thread.currentThread().interrupt();
            throw new GatewayFailure("interrupted", 503);
        } catch (HttpTimeoutException exception) {
            throw new GatewayFailure("gateway-timeout", 504);
        } catch (IOException exception) {
            throw new GatewayFailure("gateway-io", 503);
        } catch (tools.jackson.core.JacksonException exception) {
            throw new GatewayFailure("gateway-response", 502);
        }
    }

    private static String upstreamFailure(int status, String body) {
        if (status == 413) return "model-context-limit";
        if (status == 400 || status == 429) {
            try {
                var root = RESPONSE.readTree(body);
                if (root == null) return "upstream-" + status;
                var error = root.path("error");
                String code = error.path("code").asText("");
                if (status == 429) return ModelRateLimit.classify(code, error.path("type").asText(""),
                        error.path("message").asText(error.asText(root.path("message").asText(""))));
                String message = error.path("message").asText("").toLowerCase(java.util.Locale.ROOT);
                if ("context_length_exceeded".equals(code) || message.contains("maximum context length")
                        || message.contains("context window") || message.contains("context length exceeded")) return "model-context-limit";
            } catch (tools.jackson.core.JacksonException ignored) {
                // Keep raw upstream error bodies out of usage and task messages.
            }
        }
        return "upstream-" + status;
    }

    private static URI parseOrigin(String address) {
        try {
            URI uri = URI.create(address);
            if (uri.getHost() != null && uri.getRawUserInfo() == null && uri.getRawQuery() == null && uri.getRawFragment() == null
                    && Set.of("http", "https").contains(uri.getScheme())) return uri;
        } catch (IllegalArgumentException ignored) {
            // Return the same validation error for malformed provider URLs.
        }
        throw new ServiceException(400, "模型服务地址无效。");
    }

    private static String origin(URI uri) {
        return uri.getScheme() + "://" + uri.getRawAuthority().toLowerCase(java.util.Locale.ROOT);
    }

    private static Set<String> origins(String list) {
        return Stream.of(list.split(",")).map(String::strip).filter(value -> !value.isEmpty())
                .map(AiGateway::parseOrigin).map(AiGateway::origin).collect(Collectors.toUnmodifiableSet());
    }

    private static String alias(long tenant, UUID id) { return "dlc-" + tenant + "-" + id; }

    public static final class GatewayFailure extends RuntimeException {
        private final int status;
        private final long retryAfter;
        GatewayFailure(String reason, int status) { this(reason, status, 0); }
        GatewayFailure(String reason, int status, long retryAfter) {
            super(reason);
            this.status = status;
            this.retryAfter = retryAfter;
        }
        public int status() { return status; }
        long retryAfter() { return retryAfter; }
    }
}
