package cn.iocoder.yudao.module.dlc.service;

import cn.iocoder.yudao.framework.common.exception.ServiceException;
import cn.iocoder.yudao.framework.common.util.json.JsonUtils;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;
import tools.jackson.databind.JsonNode;

import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.time.Duration;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.stream.Collectors;

@Component
public class DeliveryRenderer {
    private final HttpClient client = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(4)).build();
    private final URI endpoint;

    DeliveryRenderer(@Value("${dlc.render.url:}") String endpoint) {
        this.endpoint = endpoint.isBlank() ? null : URI.create(endpoint);
    }

    boolean enabled() { return endpoint != null; }

    byte[] html(String title, String source, JsonNode value, PrototypeStyle style) {
        if (!enabled()) return ArtifactFiles.html(title, source, value, style);
        return render("html", prototype(title, source, value, style), null);
    }

    byte[] snapshot(String title, String key, JsonNode value, PrototypeStyle style) {
        var payload = new LinkedHashMap<>(prototype(title, "定稿原型", value, style));
        payload.put("screen", key);
        return render("snapshot", payload, null);
    }

    private static Map<String, Object> prototype(String title, String source, JsonNode value, PrototypeStyle style) {
        var colors = style.theme();
        return Map.of("title", title, "source", source, "screens", value.path("screens"), "datasets", value.path("datasets"), "style", style,
                "theme", Map.of("primary", colors.primary(), "secondary", colors.secondary(), "background", colors.background(),
                        "dark", style.dark(), "onAccent", style.textOnAccent()));
    }

    void checkTemplate(Path file, JsonNode mapping) throws IOException {
        render("mapping", Map.of("mapping", mapping), HttpRequest.BodyPublishers.ofFile(file));
    }

    byte[] office(OfficeOutput.Task task, List<OfficeOutput.Section> sections, OfficeLibrary.Template template) throws IOException {
        if (!"pptx".equals(task.input().format()) || !enabled() || (template.body() != null && template.mapping() == null)) {
            return OfficeOutput.render(task, sections, template.body());
        }
        var input = task.input();
        var payload = new LinkedHashMap<String, Object>();
        payload.put("title", input.title());
        payload.put("subtitle", input.from() == null ? input.client() : input.from() + " 至 " + input.to());
        var pages = new ArrayList<>(sections);
        if (!task.metrics().isEmpty()) pages.addFirst(new OfficeOutput.Section("服务指标",
                task.metrics().entrySet().stream().map(item -> item.getKey() + " · " + item.getValue()).collect(Collectors.joining("\n")), "metrics"));
        payload.put("sections", pages);
        if (template.body() != null) payload.put("mapping", template.mapping());
        return render("pptx", payload, template.body() == null ? null : HttpRequest.BodyPublishers.ofByteArray(template.body()));
    }

    private byte[] render(String operation, Map<String, Object> payload, HttpRequest.BodyPublisher template) {
        if (!enabled()) throw new ServiceException(503, "交付渲染服务未配置。");
        byte[] json = JsonUtils.toJsonString(payload).getBytes(StandardCharsets.UTF_8);
        var publisher = HttpRequest.BodyPublishers.ofByteArray(json);
        if (template != null) {
            // The binary request starts with a four-byte metadata length, then JSON and the original PPTX archive.
            byte[] prefix = ByteBuffer.allocate(Integer.BYTES).putInt(json.length).array();
            publisher = HttpRequest.BodyPublishers.concat(HttpRequest.BodyPublishers.ofByteArray(prefix), publisher,
                    template);
        }
        try {
            var response = client.send(HttpRequest.newBuilder(endpoint.resolve("/" + operation)).timeout(Duration.ofSeconds(120))
                    .header("Content-Type", template == null ? "application/json" : "application/octet-stream").POST(publisher).build(),
                    HttpResponse.BodyHandlers.ofByteArray());
            if (response.statusCode() == 413) throw new ServiceException(400, "渲染内容超过交付渲染服务的处理上限。");
            if (response.statusCode() == 422) throw new ServiceException(400, "snapshot".equals(operation)
                    ? "原型截图失败。请检查渲染服务的 Chromium 和原型页面。" : "渲染校验失败。请检查样板页编号、内容槽位和模板格式。");
            if (response.statusCode() != 200 || response.body().length == 0
                    || (!"pptx".equals(operation) && response.body().length > 32 * 1024 * 1024)) {
                throw new ServiceException(503, "渲染服务未返回有效文件，请检查服务状态。");
            }
            return response.body();
        } catch (InterruptedException error) {
            Thread.currentThread().interrupt();
            throw new ServiceException(503, "文件渲染被中断，请重试。");
        } catch (IOException error) {
            throw new ServiceException(503, "无法连接交付渲染服务或渲染超时，请重试。");
        }
    }
}
