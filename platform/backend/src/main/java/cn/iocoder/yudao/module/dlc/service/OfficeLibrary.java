package cn.iocoder.yudao.module.dlc.service;

import cn.iocoder.yudao.framework.common.exception.ServiceException;
import cn.iocoder.yudao.framework.common.util.json.JsonUtils;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.jdbc.core.support.SqlBinaryValue;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.multipart.MultipartFile;
import lombok.extern.slf4j.Slf4j;
import tools.jackson.databind.JsonNode;

import javax.sql.DataSource;
import java.io.IOException;
import java.math.BigDecimal;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;

import static cn.iocoder.yudao.module.dlc.service.AiSettings.require;
import static cn.iocoder.yudao.module.dlc.service.AiSettings.valid;

@Service
@Slf4j
public class OfficeLibrary {
    private static final int SMALL_TEMPLATE_BYTES = 4 * 1024 * 1024;
    private static final Map<String, Integer> UPLOAD_LIMITS = Map.of("docx", SMALL_TEMPLATE_BYTES, "xlsx", SMALL_TEMPLATE_BYTES);
    private final JdbcClient jdbc;
    private final DeliveryRenderer renderer;

    OfficeLibrary(DataSource source, DeliveryRenderer renderer) {
        jdbc = JdbcClient.create(source);
        this.renderer = renderer;
    }

    public List<Layout> layouts(long tenant) {
        return jdbc.sql("""
                SELECT DISTINCT ON (id) id, version, purpose, format, name FROM dlc_office_layout
                WHERE tenant_id = :tenant ORDER BY id, version DESC
                """).param("tenant", tenant).query(Layout.class).list();
    }

    public Map<String, Integer> uploadLimits() {
        return UPLOAD_LIMITS;
    }

    @Transactional
    public Layout saveLayout(long tenant, UUID id, String purpose, String format, String name, String mapping, MultipartFile file) {
        require(OfficeOutput.formats(purpose).contains(format) && valid(name, 120), "请选择适用的生成模块、文件格式和版式名称。");
        require(file.getOriginalFilename() != null && file.getOriginalFilename().toLowerCase(Locale.ROOT).endsWith("." + format)
                && !file.isEmpty(), "请选择非空的 ." + format + " 版式文件。");
        Integer limit = UPLOAD_LIMITS.get(format);
        require(limit == null || file.getSize() <= limit, "此版式文件最大支持 4 MB。");
        JsonNode slots = null;
        if (mapping != null && !mapping.isBlank()) {
            require("pptx".equals(format) && mapping.length() <= 5000, "请填写有效的 PPT 样板页映射。");
            try { slots = JsonUtils.parseObject(mapping, JsonNode.class); }
            catch (RuntimeException error) { throw new ServiceException(400, "PPT 样板页映射不是有效的 JSON。"); }
            require(slots != null && slots.isArray(), "PPT 样板页映射必须为 JSON 数组。");
        } else mapping = null;
        Path upload = null;
        try {
            upload = Files.createTempFile("dlc-office-template-", "." + format);
            file.transferTo(upload.toFile());
            OfficeOutput.checkLayout(format, upload);
            if (slots != null) renderer.checkTemplate(upload, slots);
            try (var input = Files.newInputStream(upload)) {
                return insertLayout(tenant, id, purpose, format, name, mapping, new SqlBinaryValue(input, Files.size(upload)));
            }
        } catch (IOException error) {
            log.warn("Could not process uploaded Office template, format={}, size={}", format, file.getSize(), error);
            throw new ServiceException(503, "无法处理上传的临时文件，请检查服务存储空间并重试。");
        } finally {
            if (upload != null) {
                try { Files.deleteIfExists(upload); }
                catch (IOException error) { log.warn("Could not remove temporary Office template", error); }
            }
        }
    }

    private Layout insertLayout(long tenant, UUID id, String purpose, String format, String name, String mapping, SqlBinaryValue body) {
        UUID layout = id == null ? UUID.randomUUID() : id;
        jdbc.sql("SELECT pg_advisory_xact_lock(hashtextextended(:key, 0))")
                .param("key", tenant + ":" + layout).query((rs, number) -> true).single();
        int previous = jdbc.sql("SELECT COALESCE(MAX(version), 0) FROM dlc_office_layout WHERE tenant_id=:tenant AND id=:id AND purpose=:purpose AND format=:format")
                .param("tenant", tenant).param("id", layout).param("purpose", purpose).param("format", format).query(Integer.class).single();
        require(id == null || previous > 0, "找不到相同模块和格式的版式。");
        return jdbc.sql("""
                INSERT INTO dlc_office_layout (tenant_id, id, version, purpose, format, name, body, mapping)
                VALUES (:tenant, :id, :version, :purpose, :format, :name, :body, CAST(:mapping AS jsonb)) RETURNING id, version, purpose, format, name
                """).param("tenant", tenant).param("id", layout).param("version", previous + 1).param("purpose", purpose)
                .param("format", format).param("name", name.strip()).param("body", body).param("mapping", mapping).query(Layout.class).single();
    }

    byte[] body(long tenant, String purpose, String format, Reference layout) {
        return template(tenant, purpose, format, layout).body();
    }

    Template template(long tenant, String purpose, String format, Reference layout) {
        if (layout == null) return new Template(null, null);
        return jdbc.sql("SELECT body, mapping::text AS slots FROM dlc_office_layout WHERE tenant_id=:tenant AND id=:id AND version=:version AND purpose=:purpose AND format=:format")
                .param("tenant", tenant).param("id", layout.id()).param("version", layout.version()).param("purpose", purpose).param("format", format)
                .query((rs, index) -> {
                    String slots = rs.getString("slots");
                    return new Template(rs.getBytes("body"), slots == null ? null : JsonUtils.parseObject(slots, JsonNode.class));
                }).optional().orElseThrow(() -> new ServiceException(404, "找不到此格式的企业版式版本。"));
    }

    public List<Price> prices(long tenant) {
        return jdbc.sql("SELECT code, name, unit, price FROM dlc_price_item WHERE tenant_id=:tenant ORDER BY code")
                .param("tenant", tenant).query(Price.class).list();
    }

    public void savePrice(long tenant, Price item) {
        require(valid(item.code(), 50) && valid(item.name(), 120) && valid(item.unit(), 24) && item.price() != null
                && item.price().scale() <= 2 && item.price().signum() >= 0 && item.price().compareTo(new BigDecimal("100000000000")) < 0,
                "请填写货号、名称、单位和有效的不含税单价。");
        jdbc.sql("""
                INSERT INTO dlc_price_item (tenant_id, code, name, unit, price) VALUES (:tenant, :code, :name, :unit, :price)
                ON CONFLICT (tenant_id, code) DO UPDATE SET name=excluded.name, unit=excluded.unit, price=excluded.price
                """).param("tenant", tenant).param("code", item.code().strip()).param("name", item.name().strip())
                .param("unit", item.unit().strip()).param("price", item.price()).update();
    }

    public record Layout(UUID id, int version, String purpose, String format, String name) {}
    public record Reference(UUID id, int version) {}
    record Template(byte[] body, JsonNode mapping) {}
    public record Price(String code, String name, String unit, BigDecimal price) {}
}
