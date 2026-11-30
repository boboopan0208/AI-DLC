BEGIN;

CREATE TABLE IF NOT EXISTS dlc_knowledge_chat (
    id uuid PRIMARY KEY,
    tenant_id bigint NOT NULL,
    user_id bigint NOT NULL,
    title varchar(100) NOT NULL DEFAULT '新对话',
    last_turn integer NOT NULL DEFAULT 0,
    pending_id uuid,
    pending_since timestamptz,
    updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS dlc_knowledge_chat_owner ON dlc_knowledge_chat (tenant_id, user_id, updated_at DESC, id DESC);

CREATE TABLE IF NOT EXISTS dlc_knowledge_chat_turn (
    chat_id uuid NOT NULL REFERENCES dlc_knowledge_chat (id) ON DELETE CASCADE,
    number integer NOT NULL,
    request_id uuid NOT NULL,
    payload jsonb NOT NULL,
    PRIMARY KEY (chat_id, number),
    UNIQUE (chat_id, request_id)
);

COMMIT;
