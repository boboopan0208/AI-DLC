BEGIN;

CREATE TABLE IF NOT EXISTS dlc_artifact_revision (
    id uuid PRIMARY KEY,
    project_id bigint NOT NULL REFERENCES dlc_project (id) ON DELETE CASCADE,
    tenant_id bigint NOT NULL,
    actor_id bigint NOT NULL,
    kind varchar(20) NOT NULL CHECK (kind IN ('requirement', 'prototype')),
    artifact_id varchar(36) NOT NULL,
    base_id uuid REFERENCES dlc_artifact_revision (id),
    request jsonb NOT NULL,
    feedback varchar(4000) NOT NULL DEFAULT '',
    status varchar(16) NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'running', 'succeeded', 'failed')),
    number integer,
    published_number integer,
    body bytea,
    content jsonb,
    run_id uuid,
    model varchar(120),
    error varchar(500),
    created_at timestamptz NOT NULL DEFAULT now(),
    started_at timestamptz,
    completed_at timestamptz,
    UNIQUE (project_id, kind, artifact_id, number)
);

CREATE INDEX IF NOT EXISTS dlc_artifact_revision_lookup ON dlc_artifact_revision (project_id, kind, artifact_id, created_at DESC);
CREATE INDEX IF NOT EXISTS dlc_artifact_revision_queue ON dlc_artifact_revision (created_at, id) WHERE status = 'queued';

COMMIT;
