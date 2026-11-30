package cn.iocoder.yudao.module.dlc.service;

import cn.iocoder.yudao.framework.common.exception.ServiceException;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.multipart.MultipartFile;

import javax.sql.DataSource;
import java.io.IOException;
import java.math.BigDecimal;
import java.util.List;
import java.util.Locale;
import java.util.UUID;

import static cn.iocoder.yudao.module.dlc.service.AiSettings.require;
import static cn.iocoder.yudao.module.dlc.service.AiSettings.valid;

@Service
public class OfficeLibrary {
    private final JdbcClient jdbc;

    OfficeLibrary(DataSource source) { jdbc = JdbcClient.create(source); }

    public List<Layout> layouts(long tenant) {
        return jdbc.sql("""
                SELECT DISTINCT ON (id) id, version, purpose, format, name FROM dlc_office_layout
                WHERE tenant_id = :tenant ORDER BY id, version DESC
                """).param("tenant", tenant).query(Layout.class).list();
    }

    @Transactional
    public Layout saveLayout(long tenant, UUID id, String purpose, String format, String name, MultipartFile file) throws IOException {
        require(OfficeOutput.formats(purpose).contains(format) && valid(name, 120), "请选择适用的生成模块、文件格式和版式名称。");
        require(file.getOriginalFilename() != null && file.getOriginalFilename().toLowerCase(Locale.ROOT).endsWith("." + format)
                && !file.isEmpty() && file.getSize() <= 4 * 1024 * 1024, "请上传匹配格式且不超过 4 MB 的 Office 文件。");
        byte[] body = file.getBytes();
        OfficeOutput.checkLayout(format, body);
        UUID layout = id == null ? UUID.randomUUID() : id;
        jdbc.sql("SELECT pg_advisory_xact_lock(hashtextextended(:key, 0))")
                .param("key", tenant + ":" + layout).query((rs, number) -> true).single();
        int previous = jdbc.sql("SELECT COALESCE(MAX(version), 0) FROM dlc_office_layout WHERE tenant_id=:tenant AND id=:id AND purpose=:purpose AND format=:format")
                .param("tenant", tenant).param("id", layout).param("purpose", purpose).param("format", format).query(Integer.class).single();
        require(id == null || previous > 0, "找不到相同模块和格式的版式。");
        return jdbc.sql("""
                INSERT INTO dlc_office_layout (tenant_id, id, version, purpose, format, name, body)
                VALUES (:tenant, :id, :version, :purpose, :format, :name, :body) RETURNING id, version, purpose, format, name
                """).param("tenant", tenant).param("id", layout).param("version", previous + 1).param("purpose", purpose)
                .param("format", format).param("name", name.strip()).param("body", body).query(Layout.class).single();
    }

    byte[] body(long tenant, String purpose, String format, Reference layout) {
        if (layout == null) return null;
        return jdbc.sql("SELECT body FROM dlc_office_layout WHERE tenant_id=:tenant AND id=:id AND version=:version AND purpose=:purpose AND format=:format")
                .param("tenant", tenant).param("id", layout.id()).param("version", layout.version()).param("purpose", purpose).param("format", format)
                .query(byte[].class).optional().orElseThrow(() -> new ServiceException(404, "找不到此格式的企业版式版本。"));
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
    public record Price(String code, String name, String unit, BigDecimal price) {}
}
