BEGIN;

CREATE TABLE IF NOT EXISTS dlc_ai_pending_credential (
    tenant_id bigint NOT NULL,
    connection_id uuid NOT NULL,
    encrypted_key text NOT NULL,
    PRIMARY KEY (tenant_id, connection_id)
);

COMMIT;
