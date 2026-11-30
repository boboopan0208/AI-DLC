import request from '@/config/axios'
import type { SkillRef } from './ai'

export type BusinessKind = 'quote' | 'proposal' | 'operations'
export type OfficeFormat = 'docx' | 'pptx' | 'xlsx'
export const officeFormats: Record<BusinessKind, OfficeFormat[]> = { quote: ['xlsx'], proposal: ['pptx'], operations: ['docx', 'pptx'] }
export const officeNames: Record<OfficeFormat, string> = { docx: 'Word', pptx: 'PPT', xlsx: 'Excel' }
export const businessNames: Record<BusinessKind, string> = { quote: '智能报价', proposal: '售前方案', operations: '运维报告' }
export interface LayoutRef { id: string; version: number }
export interface OfficeLayout extends LayoutRef { purpose: BusinessKind; format: OfficeFormat; name: string }
export interface Price { code: string; name: string; unit: string; price: number }
export interface OfficeOptions { layouts: OfficeLayout[]; prices: Price[] }
export interface Section { title: string; text: string }
export interface OfficeInput {
  format: OfficeFormat; title: string; layout?: LayoutRef; client: string; notes: string
  industry: string; size: string; competitors: string; from?: string; to?: string; materials: string[]
  quantities: { code: string; quantity: number }[]; tax: number; discount: number
  metrics: { tickets?: number; withinSla?: number; responseMinutes?: number }
}
export interface OfficeDraft { input: OfficeInput; template?: string; documents?: string[]; model?: string; skills?: SkillRef[] }
export interface OfficeContent {
  sections: Section[]
  lines: { code: string; name: string; unit: string; quantity: number; unitPrice: number; net: number; tax: number; total: number }[]
  metrics: Record<string, string>
}
export const loadOffice = () => request.get<OfficeOptions>({ url: '/dlc/office' })
