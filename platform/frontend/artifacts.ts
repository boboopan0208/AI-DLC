import { ElMessage } from 'element-plus'
import request from '@/config/axios'
import { endpoint } from './workspace'
import type { SkillRef } from './ai'
import type { PrototypeStyle } from './prototypeStyle'

export type ArtifactKind = 'requirement' | 'prototype' | 'quote' | 'proposal' | 'operations'
export interface ArtifactRevision {
  id: string
  kind: ArtifactKind
  artifactId: string
  baseId?: string
  feedback: string
  status: 'queued' | 'running' | 'succeeded' | 'failed'
  number?: number
  publishedNumber?: number
  model?: string
  error?: string
  createdAt: string
  cloud: boolean
  style?: PrototypeStyle
  skills?: SkillRef[]
  basePublished?: number
  format?: string
  title?: string
  source?: string
  sourceVersion?: number
}

export const prdSections = [
  ['goal', '业务目标'], ['scope', '范围与边界'], ['roles', '用户角色与权限'], ['flows', '业务流程'],
  ['features', '功能需求'], ['exceptions', '异常场景'], ['acceptance', '验收标准'], ['questions', '待确认事项']
] as const

export const artifactVersions = (project: number) => `${endpoint}/${project}/artifact-versions`
const url = artifactVersions
export const versionsOf = (project: number, kind: ArtifactKind, artifact?: string) =>
  request.get<ArtifactRevision[]>({ url: url(project), params: { kind, artifact } })
export const enqueue = (project: number, data: object) => request.post<ArtifactRevision>({ url: url(project), data })
export const enqueueDelivery = (project: number, data: object[]) =>
  request.post<ArtifactRevision[]>({ url: url(project) + '/delivery', data })
export const enqueuePrototypePair = (project: number, data: object[]) =>
  request.post<ArtifactRevision[]>({ url: `${url(project)}/prototype-pair`, data })
export const retryArtifact = (project: number, id: string, allowCloud: boolean, model?: string) =>
  request.post<ArtifactRevision>({ url: `${url(project)}/${id}/retry`, params: { allowCloud, model } })
export const publishArtifact = (project: number, id: string) => request.post<number>({ url: `${url(project)}/${id}/publish` })
export const readPrd = (project: number, id: string) => request.get<Record<string, string>>({ url: `${url(project)}/${id}/content` })
export const artifactFile = (project: number, id: string) => `${url(project)}/${id}/file`
export const legacyHtml = (project: number, id: string) => `${endpoint}/${project}/legacy-prototypes/${id}/file`

export async function downloadArtifact(path: string, name: string) {
  const file = await request.download<Blob>({ url: path })
  const object = URL.createObjectURL(file)
  const link = document.createElement('a')
  link.href = object
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(object), 1000)
}

export async function previewHtml(path: string, title: string) {
  const tab = window.open('about:blank', '_blank')
  if (!tab) { ElMessage.warning('请允许打开新页签后重试。'); return }
  tab.opener = null
  try {
    tab.document.title = title
    tab.document.body.textContent = '正在加载原型文件…'
    const file = await request.download<Blob>({ url: path })
    if (tab.closed) return
    const object = URL.createObjectURL(new Blob([file], { type: 'text/html;charset=utf-8' }))
    const frame = tab.document.createElement('iframe')
    frame.title = title
    frame.sandbox.add('allow-scripts')
    frame.src = object
    frame.style.cssText = 'display:block;width:100%;height:100vh;border:0'
    frame.addEventListener('load', () => URL.revokeObjectURL(object), { once: true })
    tab.document.body.style.margin = '0'
    tab.document.body.replaceChildren(frame)
  } catch {
    tab.close()
  }
}
