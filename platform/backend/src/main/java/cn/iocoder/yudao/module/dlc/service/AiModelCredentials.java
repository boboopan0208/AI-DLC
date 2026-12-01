package cn.iocoder.yudao.module.dlc.service;

import cn.iocoder.yudao.framework.common.exception.ServiceException;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;

import javax.crypto.Cipher;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;
import javax.sql.DataSource;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.SecureRandom;
import java.util.Base64;
import java.util.UUID;

@Component
public class AiModelCredentials {
    private static final int NONCE_BYTES = 12;
    private final JdbcClient jdbc;
    private final SecureRandom random = new SecureRandom();
    private final SecretKeySpec encryptionKey;

    public AiModelCredentials(DataSource source, @Value("${dlc.ai.credential-key:}") String key) {
        jdbc = JdbcClient.create(source);
        if (key.isBlank()) {
            encryptionKey = null;
        } else {
            byte[] decoded = Base64.getDecoder().decode(key.strip());
            if (decoded.length != 32) throw new IllegalArgumentException("DLC_AI_CREDENTIAL_KEY must encode 32 bytes");
            encryptionKey = new SecretKeySpec(decoded, "AES");
        }
    }

    public void stage(long tenant, UUID connection, String key) {
        if (key == null) return;
        jdbc.sql("INSERT INTO dlc_ai_pending_credential (tenant_id, connection_id, encrypted_key) VALUES (:tenant, :id, :key)")
                .param("tenant", tenant).param("id", connection).param("key", seal(tenant, connection, key, "")).update();
    }

    String seal(long tenant, UUID connection, String key, String domain) {
        byte[] nonce = new byte[NONCE_BYTES];
        random.nextBytes(nonce);
        try {
            byte[] encrypted = cipher(Cipher.ENCRYPT_MODE, tenant, connection, nonce, domain).doFinal(key.getBytes(StandardCharsets.UTF_8));
            return Base64.getEncoder().encodeToString(ByteBuffer.allocate(nonce.length + encrypted.length)
                    .put(nonce).put(encrypted).array());
        } catch (GeneralSecurityException error) {
            throw unavailable();
        }
    }

    public String read(long tenant, UUID connection) {
        String stored = jdbc.sql("SELECT encrypted_key FROM dlc_ai_pending_credential WHERE tenant_id = :tenant AND connection_id = :id")
                .param("tenant", tenant).param("id", connection).query(String.class).optional().orElse(null);
        if (stored == null) return null;
        return unseal(tenant, connection, stored, "");
    }

    String unseal(long tenant, UUID connection, String stored, String domain) {
        try {
            var payload = ByteBuffer.wrap(Base64.getDecoder().decode(stored));
            byte[] nonce = new byte[NONCE_BYTES];
            payload.get(nonce);
            byte[] encrypted = new byte[payload.remaining()];
            payload.get(encrypted);
            byte[] key = cipher(Cipher.DECRYPT_MODE, tenant, connection, nonce, domain).doFinal(encrypted);
            return new String(key, StandardCharsets.UTF_8);
        } catch (GeneralSecurityException | IllegalArgumentException | java.nio.BufferUnderflowException error) {
            throw unavailable();
        }
    }

    public void remove(long tenant, UUID connection) {
        if (connection == null) return;
        jdbc.sql("DELETE FROM dlc_ai_pending_credential WHERE tenant_id = :tenant AND connection_id = :id")
                .param("tenant", tenant).param("id", connection).update();
    }

    private Cipher cipher(int mode, long tenant, UUID connection, byte[] nonce, String domain) throws GeneralSecurityException {
        if (encryptionKey == null) throw unavailable();
        var cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(mode, encryptionKey, new GCMParameterSpec(128, nonce));
        cipher.updateAAD((domain + tenant + ":" + connection).getBytes(StandardCharsets.UTF_8));
        return cipher;
    }

    private static ServiceException unavailable() {
        return new ServiceException(503, "无法处理待同步的模型密钥。请检查服务端密钥加密配置。");
    }
}
