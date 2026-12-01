BEGIN;

CREATE TABLE IF NOT EXISTS dlc_directory_source (
    id uuid PRIMARY KEY,
    tenant_id bigint NOT NULL,
    name varchar(100) NOT NULL,
    provider varchar(12) NOT NULL CHECK (provider IN ('ad','entra')),
    config jsonb NOT NULL,
    secret text NOT NULL,
    interval_minutes integer NOT NULL DEFAULT 0 CHECK (interval_minutes BETWEEN 0 AND 10080),
    enabled boolean NOT NULL DEFAULT true,
    next_sync_at timestamptz,
    UNIQUE (tenant_id, id),
    UNIQUE (tenant_id, name)
);

CREATE TABLE IF NOT EXISTS dlc_directory_link (
    tenant_id bigint NOT NULL,
    source_id uuid NOT NULL,
    kind varchar(12) NOT NULL CHECK (kind IN ('company','department','post','user')),
    external_id varchar(100) NOT NULL,
    local_id bigint NOT NULL,
    external_name text NOT NULL,
    source_enabled boolean NOT NULL DEFAULT true,
    synced_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (tenant_id, source_id, kind, external_id),
    FOREIGN KEY (tenant_id, source_id) REFERENCES dlc_directory_source(tenant_id,id)
);

CREATE TABLE IF NOT EXISTS dlc_directory_run (
    id uuid PRIMARY KEY,
    tenant_id bigint NOT NULL,
    source_id uuid NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    state varchar(12) NOT NULL CHECK (state IN ('success','failed')),
    summary jsonb,
    error varchar(300),
    operator_id bigint,
    FOREIGN KEY (tenant_id, source_id) REFERENCES dlc_directory_source(tenant_id,id)
);
CREATE INDEX IF NOT EXISTS dlc_directory_run_source ON dlc_directory_run(tenant_id,source_id,created_at DESC);

COMMIT;
