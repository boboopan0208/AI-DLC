import { ElMessageBox } from 'element-plus'
import { h } from 'vue'
import request from '@/config/axios'
import type { Brand } from './brand'
export { blankBrand, brand } from './brand'
export type { Brand } from './brand'

export const ai = '/dlc/ai'
export const modelUseLabels: Record<string, string> = { requirement: '需求文档', prototype: '交互原型', plan: '项目计划', quote: '智能报价',
  proposal: '售前方案', operations: '运维报告', knowledge: '智能问答', vision: '识别设计截图', code: '代码生成', testing: '软件测试', polish: 'AI 润色' }
export const purposeLabels: Record<string, string> = { ...modelUseLabels, embedding: '知识库向量', test: '模板试跑', all: '全部场景' }
export const moduleLabels: Record<string, string> = { projects: '项目概览', requirements: '需求管理', prototypes: '原型管理', plan: '项目计划管理' }
export interface Model { id?: string; name: string; providerModel: string; baseUrl: string; kind: string; cloud: boolean; enabled: boolean; inputRate?: number; cachedRate?: number; outputRate?: number; contextLimit?: number; maxInputTokens?: number; maxOutputTokens?: number; rateLimit: number; connection?: string; pending?: boolean; keyConfigured?: boolean; uses?: string[] }
export interface ModelProvider { id: string; label: string; base: string; example: string; adapter: string; keyLabel: string; help: string; kinds: string[] }
export interface Rule { id: string; name: string; purpose: string; projectId?: number; dataScope?: string; minimumInput: number; timeout: number; enabled: boolean; models: string[] }
export interface Template { id?: string; version: number; purpose: string; name: string; prompt: string; modelId?: string; enabled: boolean; projectType?: string; industry?: string; complexity?: string; format?: string }
export interface Policy { cloudEnabled: boolean; monthlyBudget?: number; projectBudget?: number; cloudTemplateTestEnabled?: boolean }
export interface Configuration { models: Model[]; rules: Rule[]; templates: Template[]; policy: Policy; brand: Brand }
export interface Settings { revision: number; configuration: Configuration }
export interface KnowledgeDocument { id: string; projectId: number; projectName: string; title: string; version: string; vectorIndexed: boolean; enterpriseShared: boolean; remoteLinked: boolean }
export interface Citation { documentId: string; projectId: number; project: string; document: string; version: string; location: string; excerpt: string }
export interface ModelChoice { id: string; name: string; cloud: boolean; recommended?: boolean }
export interface SkillRef { id: string; version: number }
export interface SkillChoice extends SkillRef { name: string; description: string; latest: boolean }
export interface SkillStamp extends SkillRef { name: string }
export interface ArtifactInfo { model: string; templateVersion: number; routeRevision: number; citations: Citation[]; skills?: SkillStamp[] }
export interface GenerationOptions { templates: (Pick<Template, 'id' | 'version' | 'name' | 'projectType' | 'industry' | 'complexity' | 'format'> & { defaultSkill?: string })[]; models: ModelChoice[]; documents: KnowledgeDocument[]; skills: SkillChoice[] }
export interface GenerationResult { id: string; model: string; routeRevision: number; templateVersion: number; value: Record<string, unknown>; citations: Citation[] }
export interface UsageReport {
  summary: { runs: number; successes: number; adopted: number; searches: number; hits: number }
  models: { model: string; purpose: string; basis?: string; calls: number; successes: number; adopted: number; input?: number; output?: number; cached?: number; cacheInput?: number; cost?: number; unknownCost: number; p95: number }[]
  details: { id: string; projectId?: number; purpose: string; status: string; adopted: boolean; routeRevision: number; templateVersion?: number; createdAt: string; model?: string; durationMs?: number; inputTokens?: number; outputTokens?: number; cachedTokens?: number; cost?: number; costBasis?: string; failure?: string }[]
  trend: { day: string; calls: number; input?: number; output?: number; cost?: number }[]
  budget?: number
  monthSpend: number
  nearBudget: boolean
}


export function generationOptions(project: number, purpose: string) {
  return request.get<GenerationOptions>({ url: `${ai}/projects/${project}/options`, params: { purpose } })
}

export function artifactInfo(project: number, kind: string, id: string, versionId?: string) {
  return request.get<ArtifactInfo | null>({ url: `${ai}/projects/${project}/artifact`, params: { kind, id, versionId } })
}

export function polishSection(project: number, data: { requirement?: string; purpose?: 'proposal'; section: string; text: string; model?: string;
  allowCloud: boolean; draft?: boolean; reference?: string; source?: string; sourceVersion?: number }) {
  return request.post<{ text: string; model: string; changed: boolean }>({ url: `${ai}/projects/${project}/polish`, timeout: 100000, data })
}

export interface ModelSelection { model?: string; cloud: boolean }
export interface GenerationChoice extends ModelSelection { template?: string; documents: string[]; skills: SkillRef[]; fallbackModel?: string }
export const mockChoice = (skills: SkillRef[] = []): GenerationChoice => ({ documents: [], cloud: false, skills })
export const requirementOptions = [
  { key: 'projectType', label: '项目类型', values: ['企业应用', '数据平台', '移动应用', '其他'] },
  { key: 'industry', label: '客户行业', values: ['通用', '制造', '金融', '零售', '政企', '其他'] },
  { key: 'complexity', label: '文档复杂度', values: ['简版', '标准版', '详细版'] }
] as const

export function confirmCloudUsage(content: string, model?: ModelChoice, extra = '', fallback?: ModelChoice) {
  const named = [model, fallback].filter(item => item?.cloud).map(item => `「${item!.name}」`).join('或')
  const destination = named ? `公网模型${named}` : '网关匹配的公网模型'
  return ElMessageBox.confirm(`本次操作可能将${content}发送至${destination}并产生用量。${extra}确认继续？`, '确认公网调用', {
    type: 'warning', confirmButtonText: '确认并继续', cancelButtonText: '取消', closeOnClickModal: false
  }).then(() => true, () => false)
}

export async function generationRequest(purpose: string, options: GenerationOptions | undefined, choice: GenerationChoice,
  inputs: object, revision = false, extra = '') {
  const template = options?.templates.find(item => item.id === choice.template)
  if (!template) throw new Error('Template unavailable')
  const model = options?.models?.find(item => item.id === choice.model)
  const fallback = purpose === 'prototype' && model ? options?.models.find(item => item.id === choice.fallbackModel && item.id !== model.id) : undefined
  const preset = options?.skills?.find(item => item.id === template.defaultSkill && item.latest)
  const skills = preset && !choice.skills.some(item => item.id === preset.id)
    ? [...choice.skills, { id: preset.id, version: preset.version }] : choice.skills
  const allowCloud = choice.model ? Boolean(model?.cloud || fallback?.cloud) : choice.cloud
  const source = ((purpose === 'quote' || purpose === 'proposal') && 'source' in inputs && inputs.source ? '所选定稿需求、' : '') +
    (purpose === 'requirement' ? '需求简述及本次上传素材的提取文本'
    : purpose === 'quote' ? '采购需求、报价条目及用于匹配的目录名称和货号'
    : ['proposal', 'operations'].includes(purpose) ? '任务信息及上传素材的提取文本' : '所选需求版本的内容')
  const references = choice.documents.length ? '及参考资料的相关片段' : ''
  const revisionContent = revision ? (purpose === 'plan' ? '，以及现有计划和修改意见' : '，以及本次所选历史版本和修改意见') : ''
  const skillContent = skills.length ? '，以及所选技能的规则和示例' : ''
  if (allowCloud && !await confirmCloudUsage(`模板提示词、${source}${references}${revisionContent}${skillContent}`, model,
    (references && (!model || model.cloud) ? '检索查询也可能发送至用于该资料索引的公网向量模型。' : '') + extra, fallback)) return null
  return { ...inputs, purpose, template: template.id, version: template.version, documents: choice.documents, model: choice.model,
    fallbackModel: fallback?.id, allowCloud, skills }
}

export async function generate(project: number, purpose: string, options: GenerationOptions | undefined,
  choice: GenerationChoice, inputs: object, revision = false) {
  if (!choice.template) return ''
  const data = await generationRequest(purpose, options, choice, inputs, revision)
  if (!data) return null
  const result = await request.post<GenerationResult>({ url: `${ai}/projects/${project}/generate`, timeout: 290000,
    data })
  const labels: Record<string, string> = { goal: '业务目标', scope: '范围与业务流程', acceptance: '验收条件', questions: '待确认事项' }
  const entries = Object.entries(result.value).filter(([key]) => key in labels || key === 'pages' || key === 'tasks')
  const preview = entries.map(([key, value]) => {
    if (typeof value === 'string') return h('section', [h('strong', labels[key]), h('p', { style: 'white-space:pre-wrap;margin:5px 0 14px;' }, value)])
    const rows = Array.isArray(value) ? value : []
    return h('ol', rows.map(item => h('li', `${item.name} · ${item.body || `${item.milestone} · ${item.start} 至 ${item.end}`}`)))
  })
  const review = await ElMessageBox.confirm(h('div', { class: 'dlc-stack' }, [
    h('p', `${result.model} · 模板 v${result.templateVersion} · 规则配置 #${result.routeRevision}`),
    revision && purpose === 'plan' ? h('p', '采纳后，新的任务清单将替换当前任务，计划转为草案。') : null,
    h('div', { style: 'max-height:350px; overflow:auto;' }, preview),
    result.citations.length ? h('ul', result.citations.map(citation => h('li', `${citation.project} / ${citation.document} / ${citation.version} / ${citation.location}`))) : null
  ]), '确认生成结果', { confirmButtonText: '采纳草稿', cancelButtonText: '取消', closeOnClickModal: false }).then(() => true, () => false)
  return review ? result.id : null
}
