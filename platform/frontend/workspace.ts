import request from '@/config/axios'
import { useUserStore } from '@/store/modules/user'
import { getTenantId, getVisitTenantId } from '@/utils/auth'
import { computed, watch } from 'vue'
import type { Ref } from 'vue'
import { useRoute } from 'vue-router'
import type { PrototypeStyle } from './prototypeStyle'

export interface Project {
  id: number
  name: string
  description: string
  createdAt: string | number
  access: Access
  shared: boolean
}

export interface Attachment { id: string; name: string }
export type Access = 'owner' | 'editor' | 'viewer'
export interface Member { username: string; name: string; access: Access }
export const sections = [
  ['goal', '业务目标'], ['scope', '范围与业务流程'], ['acceptance', '验收条件'], ['questions', '待确认事项']
] as const
type Section = typeof sections[number][0]
export type Fields = Record<Section, string>
export interface Version { number: number; fields: Fields & Partial<Record<string, string>>; date: string; author: string; fileId?: string }
export interface Requirement {
  id: string
  title: string
  brief: string
  projectType: string
  industry: string
  complexity: string
  attachment?: Attachment
  draft?: Fields
  versions: Version[]
  currentVersion?: number
}
export interface Source { id: string; number: number; title: string }
export interface PrototypePage { name: string; body: string; field: string; action: string }
export interface Prototype { id: string; name: string; source: Source; pages: PrototypePage[]; style?: PrototypeStyle }
export const statuses = ['待开始', '进行中', '阻塞', '已完成'] as const
export interface Task {
  id: string
  name: string
  milestone: string
  owner?: string
  start?: string
  end?: string
  status: typeof statuses[number]
}
export interface Plan { source?: Source; start: string; deadline?: string; tasks: Task[]; publishedAt?: string }
export interface View {
  access: Access
  members: Member[]
  allowExternalAi: boolean
  workspace: { revision: number; requirements: Requirement[]; prototypes: Prototype[]; plan?: Plan }
}
export interface WorkspaceProps {
  project: Project
  view: View
  busy: boolean
  change: (action: string, data?: object) => Promise<boolean>
  refreshWorkspace: () => Promise<void>
}

export const endpoint = '/dlc/projects'
export function useCurrentProject(projects: Ref<Project[]>) {
  const route = useRoute()
  const user = useUserStore()
  const key = computed(() => `dlc-project:${getVisitTenantId() ?? getTenantId()}:${user.getUser.id}`)
  const project = computed(() => {
    const id = route.query.project ?? sessionStorage.getItem(key.value)
    return projects.value.find(item => String(item.id) === id) ?? projects.value[0]
  })
  watch(project, value => {
    if (value && user.getUser.id) sessionStorage.setItem(key.value, String(value.id))
  }, { immediate: true })
  return project
}
export const roleLabel: Record<Access, string> = { owner: '项目负责人', editor: '可编辑', viewer: '仅查看' }
export const sourceKey = (source: Source) => `${source.id}:${source.number}`
export const sourceLabel = (source: Source) => `${source.title} · v${source.number}.0`
export const sources = (requirements: Requirement[]) => requirements.flatMap(requirement => {
  const current = requirement.currentVersion
  const versions = current ? [...requirement.versions].sort((a, b) => Number(b.number === current) - Number(a.number === current))
    : requirement.versions
  return versions.map(version => ({ id: requirement.id, number: version.number, title: requirement.title }))
})
export const latestVersion = (requirements: Requirement[], source: Source) => {
  const requirement = requirements.find(item => item.id === source.id)
  return requirement?.currentVersion ?? requirement?.versions[0]?.number ?? source.number
}
export const requirementLink = (project: Project, source: Source) => ({
  path: '/dlc/requirements', query: { project: project.id, requirement: source.id, version: source.number }
})
export const taskProgress = (tasks: Task[] = []) => tasks.length
  ? Math.round(tasks.filter(task => task.status === '已完成').length / tasks.length * 100)
  : 0

export async function upload(project: Project, file: File) {
  const data = new FormData()
  data.append('file', file)
  return request.post<Attachment>({ url: `${endpoint}/${project.id}/attachments`, headersType: 'multipart/form-data', data })
}

export async function downloadAttachment(project: Project, attachment: Attachment) {
  const file = await request.download<Blob>({ url: `${endpoint}/${project.id}/attachments/${attachment.id}` })
  const url = URL.createObjectURL(file)
  const link = document.createElement('a')
  link.href = url
  link.download = attachment.name
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
