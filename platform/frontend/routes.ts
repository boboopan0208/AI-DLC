import { Layout } from '@/utils/routerHelper'

export const modules = [
  { path: 'projects', name: 'DlcOverview', title: '项目概览', icon: 'ep:odometer' },
  { path: 'requirements', name: 'DlcRequirements', title: '需求管理', icon: 'ep:document' },
  { path: 'prototypes', name: 'DlcPrototypes', title: '原型管理', icon: 'ep:monitor' },
  { path: 'plan', name: 'DlcPlan', title: '项目计划管理', icon: 'ep:calendar' }
] as const

const routes: AppRouteRecordRaw = {
  path: '/dlc',
  component: Layout,
  name: 'DlcWorkspace',
  redirect: '/dlc/projects',
  meta: { title: '研发交付', icon: 'ep:folder-opened' },
  children: [...modules.map(({ path, name, title, icon }) => ({
    path,
    name,
    component: () => import('./Workspace.vue'),
    meta: { title, icon, noCache: true }
  })), { path: 'knowledge', name: 'DlcLegacyKnowledge', redirect: to => ({ path: '/dlc-knowledge/library', query: to.query }), meta: { hidden: true } }]
}

export const knowledgeRoute: AppRouteRecordRaw = {
  path: '/dlc-knowledge', component: Layout, name: 'DlcKnowledgeRoot', redirect: '/dlc-knowledge/library',
  meta: { title: '知识库', icon: 'ep:reading' },
  children: [{ path: 'library', name: 'DlcKnowledge', component: () => import('./KnowledgeLibrary.vue'),
    meta: { title: '知识库', icon: 'ep:reading', noCache: true } }]
}

export const salesRoute: AppRouteRecordRaw = {
  path: '/dlc-sales', component: Layout, name: 'DlcSalesRoot', redirect: '/dlc-sales/quotes',
  meta: { title: '售前拓展', icon: 'ep:suitcase' },
  children: [
    { path: 'quotes', name: 'DlcQuotes', component: () => import('./BusinessDocuments.vue'),
      meta: { title: '智能报价', icon: 'ep:money', noCache: true } },
    { path: 'proposals', name: 'DlcProposals', component: () => import('./BusinessDocuments.vue'),
      meta: { title: '售前方案', icon: 'ep:document', noCache: true } }
  ]
}

export const operationsRoute: AppRouteRecordRaw = {
  path: '/dlc-operations', component: Layout, name: 'DlcOperationsRoot', redirect: '/dlc-operations/reports',
  meta: { title: '运维服务', icon: 'ep:service', alwaysShow: true },
  children: [{ path: 'reports', name: 'DlcOperations', component: () => import('./BusinessDocuments.vue'),
    meta: { title: '运维报告', icon: 'ep:document', noCache: true } }]
}

export const adminRoute: AppRouteRecordRaw = {
  path: '/dlc-settings', component: Layout, name: 'DlcAdminRoot', redirect: '/dlc-settings/admin',
  meta: { title: '企业配置', icon: 'ep:setting' },
  children: [{ path: 'admin', name: 'DlcAdmin', component: () => import('./Admin.vue'), meta: { title: '企业配置', icon: 'ep:setting', noCache: true } }]
}

export default routes
