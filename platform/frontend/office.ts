import request from '@/config/axios'
import type { SkillRef } from './ai'
import type { ArtifactRevision } from './artifacts'

export type BusinessKind = 'quote' | 'proposal' | 'operations'
export type OfficeFormat = 'docx' | 'pptx' | 'xlsx'
export const officeFormats: Record<BusinessKind, OfficeFormat[]> = { quote: ['xlsx'], proposal: ['pptx'], operations: ['docx', 'pptx'] }
export const officeNames: Record<OfficeFormat, string> = { docx: 'Word', pptx: 'PPT', xlsx: 'Excel' }
export const businessNames: Record<BusinessKind, string> = { quote: '智能报价', proposal: '售前方案', operations: '运维报告' }
export const businessPaths: Record<BusinessKind, string> = { quote: '/dlc-sales/quotes', proposal: '/dlc-sales/proposals', operations: '/dlc-operations/reports' }
export const businessRouteNames: Record<BusinessKind, string> = { quote: 'DlcQuotes', proposal: 'DlcProposals', operations: 'DlcOperations' }
export const officeStates = { queued: '排队中', running: '生成中', failed: '失败', succeeded: '待确认' }
export const officeState = (row: ArtifactRevision) => row.publishedNumber ? '已确认' : officeStates[row.status]
export interface LayoutRef { id: string; version: number }
export interface OfficeLayout extends LayoutRef { purpose: BusinessKind; format: OfficeFormat; name: string }
export interface Price { code: string; name: string; unit: string; price: number }
export interface OfficeOptions { layouts: OfficeLayout[]; prices: Price[]; uploadLimits?: Partial<Record<OfficeFormat, number>> }
export interface Section { title: string; text: string; layout?: string; screen?: string }
export interface ApprovedPrototype { id: string; title: string; number: number; requirement: string; requirementVersion: number }
export interface QuoteRole { name: string; people: number }
export interface QuoteEffort { category: string; role: string; people: number; daysPerPerson: number; basis: string }
export const personDays = (item: QuoteEffort) => Math.round(item.people * item.daysPerPerson * 10) / 10
export const validQuantity = (value: string | number) => /^\d+(?:\.\d)?$/.test(String(value)) && Number(value) > 0 && Number(value) < 10_000_000
export interface OfficeInput {
  format: OfficeFormat; title: string; layout?: LayoutRef; client: string; notes: string
  industry: string; size: string; competitors: string; from?: string; to?: string; materials: string[]
  outline?: string; approach?: string; effort?: QuoteEffort[]; prototypeVersion?: string
  quantities: { code: string; quantity: number | string }[]; tax: number; discount: number
  metrics: { tickets?: number; withinSla?: number; responseMinutes?: number }
}
export interface OfficeDraft {
  input: OfficeInput; template?: string; documents?: string[]; model?: string; skills?: SkillRef[]; source?: string; sourceVersion?: number
}
export interface OfficeContent {
  sections: Section[]
  prototype?: ApprovedPrototype & { pages: { key: string; name: string }[] }
  effort?: QuoteEffort[]
  lines: { code: string; name: string; unit: string; quantity: number; unitPrice: number; net: number; tax: number; total: number }[]
  metrics: Record<string, string>
}
export const loadOffice = () => request.get<OfficeOptions>({ url: '/dlc/office' })
export const approvedPrototypes = (project: number) => request.get<ApprovedPrototype[]>({ url: `/dlc/projects/${project}/approved-prototypes` })
