BEGIN;

CREATE TABLE IF NOT EXISTS dlc_skill (
    tenant_id bigint NOT NULL,
    id uuid NOT NULL,
    latest integer NOT NULL CHECK (latest > 0),
    enabled boolean NOT NULL DEFAULT true,
    PRIMARY KEY (tenant_id, id)
);

CREATE TABLE IF NOT EXISTS dlc_skill_version (
    tenant_id bigint NOT NULL,
    skill_id uuid NOT NULL,
    version integer NOT NULL CHECK (version > 0),
    name varchar(100) NOT NULL,
    description varchar(500) NOT NULL,
    modules jsonb NOT NULL,
    rules text NOT NULL,
    examples text NOT NULL,
    actor_id bigint,
    published_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (tenant_id, skill_id, version),
    FOREIGN KEY (tenant_id, skill_id) REFERENCES dlc_skill (tenant_id, id) ON DELETE CASCADE
);

ALTER TABLE dlc_ai_run ADD COLUMN IF NOT EXISTS skills jsonb NOT NULL DEFAULT '[]';

COMMIT;
