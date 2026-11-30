ALTER TABLE dlc_knowledge_document ADD COLUMN IF NOT EXISTS enterprise_shared boolean NOT NULL DEFAULT false;
ALTER TABLE dlc_knowledge_document ADD COLUMN IF NOT EXISTS weknora_id text;
CREATE INDEX IF NOT EXISTS dlc_knowledge_shared ON dlc_knowledge_document (tenant_id, project_id) WHERE enterprise_shared;
