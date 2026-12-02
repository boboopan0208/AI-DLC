import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { test } from 'node:test'
import PptxGenJS from 'pptxgenjs'
import JSZip from 'jszip'
import { checkMapping, presentation } from './deck.mjs'
import { prototypeHtml } from './prototype.mjs'
import { applyChanges } from './prototype-state.mjs'

test('prototype mutations read form values and roll back unsuccessful batches', () => {
  const data = { requests: [{ id: 'r1', status: '待处理' }], orders: [] }
  const changes = [
    { dataset: 'orders', operation: 'create', values: { summary: { field: '说明' } } },
    { dataset: 'requests', operation: 'update', expect: { status: '待处理' },
      values: { status: '已派工', order: { created: 'orders' }, summary: { previous: 'summary' } } }
  ]
  const fields = new Map([['说明', '检查照明']])
  const select = { dataset: 'requests', id: 'r1' }
  const next = applyChanges(data, changes, fields, select, () => 'w1')
  assert.deepEqual(next, { requests: [{ id: 'r1', status: '已派工', order: 'w1', summary: '检查照明' }],
    orders: [{ id: 'w1', summary: '检查照明' }] })
  assert.deepEqual(data, { requests: [{ id: 'r1', status: '待处理' }], orders: [] })
  assert.equal(applyChanges(next, changes, fields, select, () => 'w2'), null)
  assert.equal(next.orders.length, 1)
  assert.equal(applyChanges(data, changes, new Map(), select, () => 'w1'), null)
})

test('HTML is self-contained, renders only known controls, and escapes model output', async () => {
  const html = await prototypeHtml({
    title: '采购申请 <script>alert(1)</script>', source: '来源 PRD · 采购 v2.0',
    style: { platform: 'mini-program', preset: 'workflow', palette: 'green' },
    theme: { primary: '#087656', secondary: '#0F766E', background: '#ECF6F1' },
    screens: [
      { key: 'create', name: '申请', navigation: true, fields: [{ label: '货号', type: 'text', required: true }],
        actions: [{ label: '复核', target: 'review' }] },
      { key: 'review', name: '复核', actions: [{ label: '返回', target: 'create' }],
        blocks: [{ type: 'table', title: '采购明细', columns: ['产品'], rows: [['巡检服务']] }] },
      { key: 'aside', name: '归档记录', actions: [{ label: '无效', target: 'outside' }] }
    ]
  })
  const scripts = [...html.matchAll(/<script>([\s\S]+?)<\/script>/g)]
  assert.equal(scripts.length, 1)
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/)
  assert.ok(html.includes('sha256-' + createHash('sha256').update(scripts[0][1]).digest('base64')))
  assert.match(html, /data-platform="mini-program"/)
  assert.match(html, /aria-label="页面目录"/)
  assert.match(html, /data-target="review"/)
  const field = html.match(/<input[^>]*data-field="货号"[^>]*>/)?.[0] ?? ''
  assert.match(field, /\btype="text"/)
  assert.match(field, /\brequired\b/)
  assert.match(html, /巡检服务/)
  assert.doesNotMatch(html, /data-target="outside"/)
})

test('the built-in PowerPoint deck has a native cover and editable structured layout', async () => {
  const bytes = await presentation({ title: '企业方案', subtitle: '定稿来源', sections: [
    { title: '对比', text: '手工录入\n自动化复核', layout: 'comparison' }
  ] })
  const file = await JSZip.loadAsync(bytes)
  assert.match(await file.file('ppt/slides/slide1.xml').async('string'), /企业方案/)
  const slide = await file.file('ppt/slides/slide2.xml').async('string')
  assert.match(slide, /手工录入/)
  assert.match(slide, /自动化复核/)
  assert.match(slide, /<p:sp>/)
})

test('prototype rendering preserves all pages for single-screen and large prototypes', async () => {
  for (const count of [1, 28]) {
    const screens = Array.from({ length: count }, (_, index) => ({ key: `screen-${index + 1}`, name: `页面 ${index + 1}` }));
    const html = await prototypeHtml({ title: '客户管理', source: '虚构需求', screens, theme: {}, style: { platform: 'mini-program' } });
    assert.equal([...html.matchAll(/data-page="screen-\d+"/g)].length, count);
    if (count > 1) {
      assert.match(html, /aria-label="页面目录"/);
      assert.match(html, /href="#screen-28"/);
    }
  }
})

async function styledTemplate() {
  const ppt = new PptxGenJS()
  ppt.layout = 'LAYOUT_WIDE'
  for (const caption of ['封面', '摘要']) {
    const page = ppt.addSlide()
    page.background = { color: 'A03256' }
    page.addText(caption, { objectName: 'dlc_title', x: 1, y: 1, w: 9, h: 1 })
    page.addText('正文样板', { objectName: 'dlc_body', x: 1, y: 3, w: 9, h: 3 })
    page.addText('企业品牌标记', { x: 1, y: 7, w: 9, h: 0.4 })
  }
  return ppt.write({ outputType: 'nodebuffer' })
}
const mapping = [
  { layout: 'cover', slide: 1, title: 'dlc_title', body: 'dlc_body' },
  { layout: 'summary', slide: 2, title: 'dlc_title', body: 'dlc_body' }
]

test('template pages keep brand objects and receive editable replacements', async () => {
  const template = await styledTemplate()
  const bytes = await presentation({ title: '自动化采购', subtitle: '采购项目', sections: [{ title: '关键结论', text: '审批可追溯' }],
    mapping }, template)
  const document = await JSZip.loadAsync(bytes)
  const slides = await Promise.all(Object.keys(document.files).filter(name => /^ppt\/slides\/slide\d+\.xml$/.test(name))
    .map(name => document.file(name).async('string')))
  assert.ok(slides.some(slide => slide.includes('自动化采购') && slide.includes('企业品牌标记') && slide.includes('A03256')))
  assert.ok(slides.some(slide => slide.includes('关键结论') && slide.includes('审批可追溯')))
  await assert.rejects(checkMapping(template, mapping.map(row => ({ ...row, title: 'missing' }))), /uniquely named/)
})

test('template registration rejects external file relationships', async () => {
  const zip = await JSZip.loadAsync(await styledTemplate())
  zip.file('ppt/slides/_rels/slide1.xml.rels', '<Relationship TargetMode="External" Target="https://example.invalid/file"/>')
  await assert.rejects(checkMapping(await zip.generateAsync({ type: 'nodebuffer' }), mapping), /External slide/)
})
