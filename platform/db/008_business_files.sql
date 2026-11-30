BEGIN;
ALTER TABLE dlc_artifact_revision DROP CONSTRAINT IF EXISTS dlc_artifact_revision_kind_check;
ALTER TABLE dlc_artifact_revision ADD CONSTRAINT dlc_artifact_revision_kind_check
    CHECK (kind IN ('requirement', 'prototype', 'quote', 'proposal', 'operations'));
ALTER TABLE dlc_artifact_revision ADD COLUMN IF NOT EXISTS office_task jsonb;
CREATE TABLE IF NOT EXISTS dlc_office_layout (
    tenant_id bigint NOT NULL,
    id uuid NOT NULL,
    version integer NOT NULL,
    purpose varchar(20) NOT NULL,
    format varchar(8) NOT NULL,
    name varchar(120) NOT NULL,
    body bytea NOT NULL,
    PRIMARY KEY (tenant_id, id, version)
);
CREATE TABLE IF NOT EXISTS dlc_price_item (
    tenant_id bigint NOT NULL,
    code varchar(50) NOT NULL,
    name varchar(120) NOT NULL,
    unit varchar(24) NOT NULL,
    price numeric(16,2) NOT NULL CHECK (price >= 0),
    PRIMARY KEY (tenant_id, code)
);
COMMIT;
