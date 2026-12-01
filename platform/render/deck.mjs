import PptxGenJS from 'pptxgenjs'
import AutomizerPackage from 'pptx-automizer'
import JSZip from 'jszip'

const { default: Automizer, modify } = AutomizerPackage
const kinds = new Set(['cover', 'summary', 'comparison', 'roadmap', 'architecture', 'risks', 'metrics'])
const theme = { navy: '112746', blue: '215AC5', pale: 'EDF3FE', text: '172B48', muted: '546784', white: 'FFFFFF' }
const heading = (value, limit) => String(value ?? '').trim().slice(0, limit)

function formatSections(sections) {
  if (!Array.isArray(sections) || sections.length > 17) throw new Error('Invalid deck sections')
  return sections.flatMap(section => {
    const title = heading(section.title, 100)
    const lines = String(section.text ?? '').split(/\r?\n/).flatMap(line => {
      const points = Array.from(line.trim())
      return Array.from({ length: Math.ceil(points.length / 65) }, (_, index) => points.slice(index * 65, (index + 1) * 65).join(''))
    })
    const pages = Math.max(Math.ceil(lines.length / 8), 1)
    return Array.from({ length: pages }, (_, page) => ({
      title: title + (page ? '（续）' : ''), text: lines.slice(page * 8, (page + 1) * 8).join('\n'),
      layout: kinds.has(section.layout) && section.layout !== 'cover' ? section.layout : 'summary'
    }))
  })
}

async function nativeDeck(input, pages) {
  const pptx = new PptxGenJS()
  pptx.layout = 'LAYOUT_WIDE'
  pptx.lang = 'zh-CN'
  pptx.title = heading(input.title, 120)
  pptx.defineSlideMaster({
    title: 'DLC', background: { color: theme.white },
    objects: [{ rect: { x: 0, y: 0, w: 13.333, h: 0.14, fill: { color: theme.blue }, line: { transparency: 100 } } }]
  })
  const cover = pptx.addSlide()
  cover.background = { color: theme.navy }
  cover.addShape(pptx.ShapeType.rect, { x: 0.82, y: 2.05, w: 0.7, h: 0.09, fill: { color: '7EA9FF' }, line: { transparency: 100 } })
  cover.addText(pptx.title, { x: 0.82, y: 2.33, w: 11.7, h: 2.05, color: theme.white, fontSize: 38, fontFace: 'Microsoft YaHei', margin: 0, fit: 'shrink', bold: true })
  cover.addText(heading(input.subtitle, 180), { x: 0.85, y: 5.46, w: 11.3, h: 0.7, color: 'C3D5F7', fontSize: 17, fontFace: 'Microsoft YaHei', margin: 0, fit: 'shrink' })
  for (const [index, page] of pages.entries()) {
    const slide = pptx.addSlide({ masterName: 'DLC' })
    const add = (text, box) => slide.addText(text, { fontFace: 'Microsoft YaHei', margin: 0, fit: 'shrink', ...box })
    add(page.title, { x: 0.72, y: 0.5, w: 11.8, h: 0.88, color: theme.navy, fontSize: 29, bold: true })
    const parts = page.text.split('\n').filter(Boolean)
    if (['comparison', 'roadmap', 'architecture', 'metrics'].includes(page.layout) && parts.length >= 2 && parts.length <= 6) {
      const columns = parts.length === 2 || parts.length === 4 ? 2 : 3
      const width = (11.88 - (columns - 1) * 0.22) / columns
      const height = parts.length > columns ? 2.45 : 4.7
      for (const [n, part] of parts.entries()) {
        const x = 0.72 + (n % columns) * (width + 0.22)
        const y = 1.68 + Math.floor(n / columns) * (height + 0.16)
        slide.addShape(pptx.ShapeType.roundRect, { x, y, w: width, h: height, rectRadius: 0.1,
          fill: { color: theme.pale }, line: { color: 'DAE5F6' } })
        add(String(n + 1).padStart(2, '0'), { x: x + 0.21, y: y + 0.2, w: 0.65, h: 0.38, color: theme.blue, fontSize: 15, bold: true })
        add(part, { x: x + 0.22, y: y + 0.73, w: width - 0.44, h: height - 0.92, color: theme.text, fontSize: 19, valign: 'top' })
      }
    } else {
      slide.addShape(pptx.ShapeType.rect, { x: 0.73, y: 1.7, w: 0.06, h: 4.77, fill: { color: theme.blue }, line: { transparency: 100 } })
      add(page.text, { x: 1.02, y: 1.74, w: 11.3, h: 4.68, color: theme.text, fontSize: 19, valign: 'top', breakLine: false })
    }
    add(String(index + 2).padStart(2, '0'), { x: 11.93, y: 6.98, w: 0.55, h: 0.3, color: theme.muted, fontSize: 11, align: 'right' })
  }
  return pptx.write({ outputType: 'nodebuffer', compression: true })
}

export async function checkMapping(buffer, mapping) {
  if (!Array.isArray(mapping) || mapping.length < 2 || mapping.length > 7) throw new Error('Invalid slide mapping')
  const zip = await JSZip.loadAsync(buffer)
  const entries = Object.keys(zip.files).filter(name => !zip.files[name].dir)
  if (entries.some(name => /(?:vbaProject|\/activeX\/|\/embeddings\/(?![^/]+\.xlsx$))/i.test(name))) throw new Error('Active content is not supported')
  for (const name of entries.filter(item => item.endsWith('.rels'))) {
    if (/TargetMode\s*=\s*["']External["']|relationships\/oleObject/i.test(await zip.file(name).async('string'))) throw new Error('External slide relationships are not supported')
  }
  const kindsSeen = new Set()
  const automizer = new Automizer({}).loadRoot(buffer).load(buffer, 'enterprise')
  const info = await automizer.getInfo()
  for (const row of mapping) {
    if (!kinds.has(row.layout) || kindsSeen.has(row.layout) || !Number.isInteger(row.slide) || row.slide < 1
        || !row.title || !row.body || row.title === row.body || row.title.length > 100 || row.body.length > 100) throw new Error('Invalid slide or slot')
    const shapes = info.slideByNumber('enterprise', row.slide).elements
    if ([row.title, row.body].some(name => shapes.filter(shape => shape.name === name).length !== 1)) throw new Error('Cannot find uniquely named slide slots')
    kindsSeen.add(row.layout)
  }
  if (!kindsSeen.has('cover') || !kindsSeen.has('summary')) throw new Error('A cover and summary slide are required')
}

export async function presentation(input, template) {
  const pages = formatSections(input.sections)
  if (!template) return nativeDeck(input, pages)
  await checkMapping(template, input.mapping)
  const mapped = new Map(input.mapping.map(row => [row.layout, row]))
  const deck = new Automizer({ removeExistingSlides: true, autoImportSlideMasters: true }).loadRoot(template).load(template, 'enterprise')
  for (const page of [{ layout: 'cover', title: input.title, text: input.subtitle }, ...pages]) {
    const row = mapped.get(page.layout) ?? mapped.get('summary')
    deck.addSlide('enterprise', row.slide, slide => {
      slide.modifyElement(row.title, [modify.setText(page.title)])
      slide.modifyElement(row.body, [modify.setText(page.text ?? '')])
    })
  }
  const file = await deck.getJSZip()
  return file.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' })
}
