import { ref } from 'vue'

export const navigationLabels: Record<string, string> = {
  home: '首页', delivery: '研发交付', knowledge: '知识库', sales: '售前拓展', operations: '运维服务',
  company: '企业配置', system: '系统管理', infrastructure: '基础设施', workflow: '工作流程'
}
const navigationPaths: Record<string, string> = {
  '/': 'home', '/dlc': 'delivery', '/dlc-knowledge': 'knowledge', '/dlc-sales': 'sales', '/dlc-operations': 'operations',
  '/dlc-settings': 'company', '/system': 'system', '/infra': 'infrastructure', '/bpm': 'workflow'
}

export interface Brand { name: string; background: string; logo?: string; order: string[]; navigationOrder: string[] }
export const blankBrand = (): Brand => ({ name: 'AI DLC', background: '#F5F7FA',
  order: ['projects', 'requirements', 'prototypes', 'plan'], navigationOrder: Object.keys(navigationLabels) })
export const brand = ref<Brand>(blankBrand())
export const adminRoles = ['tenant_admin', 'super_admin']

export function orderNavigation(routes: AppRouteRecordRaw[], configuration: Brand): AppRouteRecordRaw[] {
  const positions = new Map((configuration.navigationOrder ?? Object.keys(navigationLabels)).map((key, index) => [key, index]))
  const rank = (route: AppRouteRecordRaw) => route.meta?.hidden ? Number.MAX_SAFE_INTEGER
    : positions.get(navigationPaths[route.path]) ?? Number.MAX_SAFE_INTEGER
  return [...routes].sort((a, b) => rank(a) - rank(b)).map(route => route.name !== 'DlcWorkspace' ? route : {
    ...route, children: [...(route.children || [])].sort((a, b) => configuration.order.indexOf(a.path) - configuration.order.indexOf(b.path))
  })
}

let pending = 0
export async function loadBrand(tenantName?: string, tenantId?: number) {
  const version = ++pending
  const url = new URL(`${import.meta.env.VITE_BASE_URL}${import.meta.env.VITE_API_URL}/dlc/ai/brand`, location.origin)
  if (tenantName) url.searchParams.set('tenantName', tenantName)
  const response = await fetch(url, { headers: tenantId ? { 'tenant-id': String(tenantId) } : {}, signal: AbortSignal.timeout(4000) })
  const result = await response.json() as { code: number; data?: Brand }
  if (version === pending && result.code === 0 && result.data) brand.value = result.data
}
