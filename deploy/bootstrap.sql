\getenv admin_password DLC_ADMIN_PASSWORD
CREATE EXTENSION IF NOT EXISTS pgcrypto;

UPDATE system_tenant SET name = 'AI DLC'
WHERE id IN (SELECT tenant_id FROM system_users WHERE username = 'admin' AND deleted = 0);

UPDATE system_users SET password = crypt(:'admin_password', gen_salt('bf', 10))
WHERE username = 'admin' AND deleted = 0;

UPDATE system_users SET status = 1 WHERE username <> 'admin' AND deleted = 0;
