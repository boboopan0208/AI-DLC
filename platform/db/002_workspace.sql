BEGIN;

CREATE TABLE IF NOT EXISTS dlc_workspace (
    project_id bigint PRIMARY KEY REFERENCES dlc_project (id) ON DELETE CASCADE,
    document jsonb NOT NULL
);

CREATE TABLE IF NOT EXISTS dlc_project_member (
    project_id bigint NOT NULL REFERENCES dlc_project (id) ON DELETE CASCADE,
    user_id bigint NOT NULL,
    access varchar(12) NOT NULL CHECK (access IN ('editor', 'viewer')),
    PRIMARY KEY (project_id, user_id)
);
CREATE INDEX IF NOT EXISTS dlc_project_member_user_idx ON dlc_project_member (user_id, project_id);

CREATE TABLE IF NOT EXISTS dlc_attachment (
    id uuid PRIMARY KEY,
    project_id bigint NOT NULL REFERENCES dlc_project (id) ON DELETE CASCADE,
    name varchar(180) NOT NULL,
    body bytea NOT NULL CHECK (octet_length(body) BETWEEN 1 AND 4194304)
);

CREATE TABLE IF NOT EXISTS dlc_schema_migration (name text PRIMARY KEY);
WITH applied AS (
    INSERT INTO dlc_schema_migration (name) VALUES ('002_workspace_menus')
    ON CONFLICT DO NOTHING RETURNING name
)
UPDATE system_menu SET visible = false
WHERE parent_id = 0 AND deleted = 0 AND EXISTS (SELECT 1 FROM applied)
    AND path IN ('/member', '/mall', '/crm', '/erp', '/pay', '/report',
        '/wms', '/mes', '/oa', '/hrm', '/fms', '/pms', '/iot', '/im', '/mp', '/cms',
        'https://www.iocoder.cn', 'https://doc.iocoder.cn/', 'https://cloud.iocoder.cn');

UPDATE system_menu SET visible = false, status = 1
WHERE path = '/dlc/projects' AND component = 'dlc/projects/index' AND deleted = 0;

COMMIT;
