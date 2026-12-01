import request from '@/config/axios'
import { downloadArtifact } from './artifacts'
import { endpoint, sourceKey } from './workspace'
import type { Access, Project, Source } from './workspace'
import type { SkillRef } from './ai'

export const planModes = { waterfall: '瀑布模式', agile: '敏捷模式' } as const
export const planStates = ['待开始', '进行中', '阻塞', '已完成'] as const
export const planPriorities = { low: '低', normal: '普通', high: '高', urgent: '紧急' } as const
export type PlanMode = keyof typeof planModes
export type TaskState = typeof planStates[number]
export type Priority = keyof typeof planPriorities
export interface Member { id: number; username: string; name: string; access: Access }
export interface Assignee { id: number; name: string }
export interface Sprint { id: string; name: string; start: string; end: string; capacity?: number }
export interface ScheduledTask {
  id: string; name: string; phase: string; milestone: string; iteration?: string; priority: Priority
  start?: string; end?: string; estimatedHours?: number; assignees: Assignee[]; lead?: number
  dependencies: string[]; requirements: string[]; legacyOwner?: string; initialStatus?: TaskState
}
export interface PlanDocument {
  mode: PlanMode; goal: string; start: string; deadline: string; sources: Source[]; iterations: Sprint[]; tasks: ScheduledTask[]
}
export interface PlanVersion {
  number: number; basedOn?: number; origin: 'manual' | 'ai' | 'simulation' | 'legacy'; note: string
  author: string; savedAt: string; publishedAt?: string
}
export interface PlanSnapshot extends PlanVersion {
  document: PlanDocument
  provenance?: { run: string; model: string; templateVersion: number; routeRevision: number;
    documents: { id: string; title: string; version: string; location: string }[]; skills: (SkillRef & { name: string })[] }
}
export interface Execution { taskId: string; status: TaskState; actualHours: number; actualCompletedAt?: string }
export interface PlanIssue { severity: 'error' | 'warning'; task?: string; message: string }
export interface PlanState {
  access: Access; actorId: number; activeVersion?: number; latestVersion: number; versions: PlanVersion[]
  members: Member[]; selected?: PlanSnapshot; executions: Execution[]; issues: PlanIssue[]
}
export interface PlanInput {
  mode: PlanMode; goal: string; start: string; deadline: string; sources: { id: string; number: number }[]
  constraints: string; sprintDays?: number; capacity?: number; answers: { question: string; answer: string }[]
}
export interface LogEntry { taskId: string; actorId: number; author: string; workDate: string; hours: number; note: string; recordedAt: string }
export interface Timeline {
  changes: { beforeStatus: TaskState; afterStatus: TaskState; author: string; changedAt: string; completedBefore?: string; completedAfter?: string }[]
  hours: LogEntry[]
}

const url = (project: number) => endpoint + '/' + project + '/plan'
export const getPlan = (project: number, version?: number) => request.get<PlanState>({ url: url(project), params: { version } })
export const savePlan = (project: number, data: object) => request.post<PlanState>({ url: url(project) + '/versions', data })
export const publishPlan = (project: number, version: number, expectedActive?: number) =>
  request.post<PlanState>({ url: url(project) + '/versions/' + version + '/publish', data: { expectedActive } })
export const getPlanGuide = (project: number, data: object) =>
  request.post<{ questions: string[] }>({ url: url(project) + '/guide', data, timeout: 290000 })
export const generatePlan = (project: number, data: object) => request.post<PlanState>({ url: url(project) + '/generate', data, timeout: 290000 })
export const taskTimeline = (project: number, version: number, task: string) =>
  request.get<Timeline>({ url: url(project) + '/versions/' + version + '/tasks/' + task + '/timeline' })
export const changeStatus = (project: number, task: string, data: object) =>
  request.post<PlanState>({ url: url(project) + '/tasks/' + task + '/status', data })
export const recordHours = (project: number, task: string, data: object) =>
  request.post<PlanState>({ url: url(project) + '/tasks/' + task + '/hours', data })
export const exportPlan = (project: Project, version: number) =>
  downloadArtifact(url(project.id) + '/versions/' + version + '/export', project.name + '-项目计划-v' + version + '.xlsx')

export const planOrigin = { manual: '人工修订', ai: 'AI 生成', simulation: '模拟生成', legacy: '历史计划' } as const
export const statusType = (status: TaskState) => status === '已完成' ? 'success' : status === '阻塞' ? 'danger' : status === '进行中' ? 'primary' : 'info'
export const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T
export const today = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' })
const dayMs = 86400000
export const dayIndex = (value: string) => Date.parse(value + 'T00:00:00Z') / dayMs
export const dayLabel = (value: number) => new Date(value * dayMs).toISOString().slice(0, 10)
export const shiftDay = (value: string, days: number) => dayLabel(dayIndex(value) + days)
export const taskAssignees = (task: ScheduledTask) => task.assignees.map(item => item.name).join('、') || task.legacyOwner || '待分配'
export const agileGroup = (doc: PlanDocument, task: ScheduledTask) =>
  doc.iterations.find(sprint => sprint.id === task.iteration)?.name ?? '待办池'
export const sourcesFor = (doc: PlanDocument) => doc.sources.map(sourceKey)

export interface PlanDiff {
  id: string; name: string; type: '新增任务' | '移出计划' | '调整任务'
  changes: { label: string; before: string; after: string }[]
}
export function comparePlans(before: PlanDocument | undefined, after: PlanDocument) {
  const oldTasks = new Map(before?.tasks.map(item => [item.id, item]) ?? [])
  const newTasks = new Map(after.tasks.map(item => [item.id, item]))
  const differences: PlanDiff[] = []
  const taskNames = (document: PlanDocument, task: ScheduledTask) =>
    task.dependencies.map(id => document.tasks.find(item => item.id === id)?.name ?? id).join('、')
  const grouping = (document: PlanDocument, task: ScheduledTask) =>
    document.mode === 'agile' ? agileGroup(document, task) : [task.phase, task.milestone].filter(Boolean).join(' / ')
  const field = (label: string, before: string | undefined, after: string | undefined) =>
    (before || '') === (after || '') ? [] : [{ label, before: before || '—', after: after || '—' }]
  const planChanges = [
    ...field('计划模式', before && planModes[before.mode], planModes[after.mode]),
    ...field('项目目标', before?.goal, after.goal),
    ...field('项目开始日期', before?.start, after.start),
    ...field('目标交付日', before?.deadline, after.deadline),
    ...field('关联需求', before && sourcesFor(before).join('、'), sourcesFor(after).join('、')),
    ...field('迭代排期', before?.iterations.map(item => item.name + ' ' + item.start + ' 至 ' + item.end + (item.capacity == null ? '' : ' · ' + item.capacity + 'h')).join('、'),
      after.iterations.map(item => item.name + ' ' + item.start + ' 至 ' + item.end + (item.capacity == null ? '' : ' · ' + item.capacity + 'h')).join('、'))
  ]
  for (const next of after.tasks) {
    const previous = oldTasks.get(next.id)
    if (!previous || !before) {
      differences.push({ id: next.id, name: next.name, type: '新增任务', changes: [] })
      continue
    }
    const changes = [
      ...field('名称', previous.name, next.name),
      ...field('阶段／迭代', grouping(before, previous), grouping(after, next)),
      ...field('计划开始', previous.start, next.start),
      ...field('初始状态', previous.initialStatus ?? '待开始', next.initialStatus ?? '待开始'),
      ...field('计划结束', previous.end, next.end),
      ...field('责任人', taskAssignees(previous), taskAssignees(next)),
      ...field('主负责人', previous.assignees.find(person => person.id === previous.lead)?.name,
        next.assignees.find(person => person.id === next.lead)?.name),
      ...field('优先级', planPriorities[previous.priority], planPriorities[next.priority]),
      ...field('预估工时', previous.estimatedHours?.toString(), next.estimatedHours?.toString()),
      ...field('前置任务', taskNames(before, previous), taskNames(after, next)),
      ...field('关联需求', previous.requirements.join('、'), next.requirements.join('、'))
    ]
    if (changes.length) differences.push({ id: next.id, name: next.name, type: '调整任务', changes })
  }
  for (const previous of oldTasks.values()) {
    if (!newTasks.has(previous.id)) differences.push({ id: previous.id, name: previous.name, type: '移出计划', changes: [] })
  }
  return { planChanges, differences }
}
