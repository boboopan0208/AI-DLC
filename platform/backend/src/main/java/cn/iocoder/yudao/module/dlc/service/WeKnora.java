package cn.iocoder.yudao.module.dlc.service;

import cn.iocoder.yudao.framework.common.exception.ServiceException;
import tools.jackson.databind.JsonNode;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.core.io.ByteArrayResource;
import org.springframework.http.MediaType;
import org.springframework.http.client.JdkClientHttpRequestFactory;
import org.springframework.stereotype.Component;
import org.springframework.util.LinkedMultiValueMap;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientException;

import java.net.URI;
import java.net.http.HttpClient;
import java.time.Duration;
import java.util.List;
import java.util.Map;

@Component
class WeKnora {
    private final RestClient client;
    private final String library;

    WeKnora(@Value("${dlc.weknora.api-url:}") String url, @Value("${dlc.weknora.api-key:}") String key,
            @Value("${dlc.weknora.library-id:}") String library) {
        this.library = library;
        if (url.isBlank() || key.isBlank() || library.isBlank()) {
            client = null;
            return;
        }
        URI uri = URI.create(url);
        if (!List.of("http", "https").contains(uri.getScheme()) || uri.getHost() == null
                || uri.getUserInfo() != null || uri.getQuery() != null || uri.getFragment() != null
                || !library.matches("[A-Za-z0-9_-]+")) throw new IllegalArgumentException("Invalid WeKnora configuration");
        var http = new JdkClientHttpRequestFactory(HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(4)).build());
        http.setReadTimeout(Duration.ofSeconds(15));
        client = RestClient.builder().baseUrl(url.strip().replaceFirst("/+$", "")).requestFactory(http)
                .defaultHeader("X-API-Key", key).build();
    }

    boolean configured() { return client != null; }

    String upload(String filename, byte[] content) {
        if (!configured()) throw new ServiceException(409, "尚未配置企业知识检索服务。");
        var parts = new LinkedMultiValueMap<String, Object>();
        parts.add("file", new ByteArrayResource(content) {
            @Override public String getFilename() { return filename; }
        });
        parts.add("process_config", "{\"summary_enabled\":false}");
        try {
            JsonNode result = client.post().uri("/knowledge-bases/{id}/knowledge/file", library)
                    .contentType(MediaType.MULTIPART_FORM_DATA).body(parts).retrieve()
                    .onStatus(status -> status.value() == 409, (request, response) -> {}).body(JsonNode.class);
            String id = result == null ? "" : result.path("data").path("id").asText();
            if (id.isBlank()) throw unavailable();
            return id;
        } catch (RestClientException error) { throw unavailable(); }
    }

    JsonNode search(String query, List<String> ids) {
        if (!configured() || ids.isEmpty()) return null;
        try {
            JsonNode result = client.post().uri("/knowledge-search").contentType(MediaType.APPLICATION_JSON)
                    .body(Map.of("query", query, "knowledge_ids", ids, "match_count", 8))
                    .retrieve().body(JsonNode.class);
            return result == null ? null : result.path("data");
        } catch (RestClientException error) { return null; }
    }

    private static ServiceException unavailable() { return new ServiceException(503, "WeKnora 索引服务暂不可用，请稍后同步。"); }
}
