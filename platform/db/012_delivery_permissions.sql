BEGIN;

INSERT INTO system_menu (id,name,permission,type,sort,parent_id,path,icon,component,component_name,keep_alive,always_show)
VALUES
 (741000,'研发交付','',1,20,0,'/dlc','ep:folder-opened',NULL,'DlcWorkspace',false,true),
 (741001,'项目概览','dlc:overview',2,1,741000,'projects','ep:odometer','dlc/Workspace','DlcOverview',false,false),
 (741002,'需求管理','dlc:requirements',2,2,741000,'requirements','ep:document','dlc/Workspace','DlcRequirements',false,false),
 (741003,'原型管理','dlc:prototypes',2,3,741000,'prototypes','ep:monitor','dlc/Workspace','DlcPrototypes',false,false),
 (741004,'项目计划管理','dlc:plan',2,4,741000,'plan','ep:calendar','dlc/Workspace','DlcPlan',false,false),
 (741010,'知识库','',1,21,0,'/dlc-knowledge','ep:reading',NULL,'DlcKnowledgeRoot',false,true),
 (741011,'项目知识库','dlc:knowledge',2,1,741010,'library','ep:reading','dlc/KnowledgeLibrary','DlcKnowledge',false,false),
 (741020,'售前拓展','',1,22,0,'/dlc-sales','ep:suitcase',NULL,'DlcSalesRoot',false,true),
 (741021,'智能报价','dlc:quote',2,1,741020,'quotes','ep:money','dlc/BusinessDocuments','DlcQuotes',false,false),
 (741022,'售前方案','dlc:proposal',2,2,741020,'proposals','ep:document','dlc/BusinessDocuments','DlcProposals',false,false),
 (741030,'运维服务','',1,23,0,'/dlc-operations','ep:service',NULL,'DlcOperationsRoot',false,true),
 (741031,'运维报告','dlc:operations',2,1,741030,'reports','ep:document','dlc/BusinessDocuments','DlcOperations',false,false),
 (741040,'企业配置','',1,24,0,'/dlc-settings','ep:setting',NULL,'DlcAdminRoot',false,false),
 (741041,'企业 AI 与品牌配置','dlc:configuration',2,1,741040,'admin','ep:setting','dlc/Admin','DlcAdmin',false,false),
 (741050,'目录集成','dlc:directory',2,95,1,'directory','ep:connection','dlc/DirectorySettings','DlcDirectory',false,false)
ON CONFLICT (id) DO NOTHING;

WITH migration AS (
    INSERT INTO dlc_schema_migration(name) VALUES ('012_delivery_permissions') ON CONFLICT DO NOTHING RETURNING name
)
INSERT INTO system_role_menu (id,role_id,menu_id,tenant_id)
SELECT nextval('system_role_menu_seq'),r.id,m.id,r.tenant_id
FROM migration CROSS JOIN system_role r CROSS JOIN system_menu m
WHERE r.deleted=0 AND m.id BETWEEN 741000 AND 741050
  AND (m.id < 741040 OR r.code IN ('tenant_admin','super_admin'))
  AND NOT EXISTS (SELECT 1 FROM system_role_menu rm WHERE rm.role_id=r.id AND rm.menu_id=m.id AND rm.deleted=0);

WITH migration AS (
    INSERT INTO dlc_schema_migration(name) VALUES ('012_delivery_packages') ON CONFLICT DO NOTHING RETURNING name
)
UPDATE system_tenant_package t
SET menu_ids = (t.menu_ids::jsonb || '[741000,741001,741002,741003,741004,741010,741011,741020,741021,741022,741030,741031,741040,741041,741050]'::jsonb)::text
FROM migration WHERE t.deleted=0;

COMMIT;
