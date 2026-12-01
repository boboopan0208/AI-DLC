import assert from 'node:assert/strict'
import { once } from 'node:events'
import { after, test } from 'node:test'
import PptxGenJS from 'pptxgenjs'
import JSZip from 'jszip'

process.env.DLC_RENDER_PORT = '0'
process.env.DLC_RENDER_BIND = '127.0.0.1'
const { server } = await import('./server.mjs')
if (!server.listening) await once(server, 'listening')
after(() => new Promise(resolve => server.close(resolve)))
const base = `http://127.0.0.1:${server.address().port}`

function post(path, payload, template) {
  const metadata = Buffer.from(JSON.stringify(payload))
  const prefix = Buffer.alloc(4)
  prefix.writeUInt32BE(metadata.length)
  return fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/octet-stream' },
    body: Buffer.concat([prefix, metadata, template]) })
}

test('mapping and generating accept an archive beyond the JSON transport limit', async () => {
  const deck = new PptxGenJS()
  const mapping = ['cover', 'summary'].map((layout, index) => {
    const slide = deck.addSlide()
    slide.addText('模板标题', { objectName: 'title', x: 1, y: 1, w: 8, h: 1 })
    slide.addText('模板正文', { objectName: 'body', x: 1, y: 3, w: 8, h: 3 })
    return { layout, slide: index + 1, title: 'title', body: 'body' }
  })
  const zip = await JSZip.loadAsync(await deck.write({ outputType: 'nodebuffer' }))
  zip.file('docProps/test-size-padding.bin', Buffer.alloc(13 * 1024 * 1024))
  const template = await zip.generateAsync({ type: 'nodebuffer' })
  const validation = await post('/mapping', { mapping }, template)
  assert.equal(validation.status, 200)
  assert.equal((await validation.json()).valid, true)

  const rendered = await post('/pptx', { mapping, title: '生成标题', sections: [{ title: '验收摘要', text: '可编辑' }] }, template)
  assert.equal(rendered.status, 200)
  const file = await JSZip.loadAsync(await rendered.arrayBuffer())
  const slides = await Promise.all(Object.keys(file.files).filter(name => /^ppt\/slides\/slide\d+\.xml$/.test(name))
    .map(name => file.file(name).async('string')))
  assert.ok(slides.some(slide => slide.includes('生成标题')))
  assert.ok(slides.some(slide => slide.includes('验收摘要') && slide.includes('可编辑')))
})

test('template transport rejects invalid framing and oversized metadata', async () => {
  const empty = await post('/mapping', {}, Buffer.alloc(0))
  assert.equal(empty.status, 422)
  const oversized = await post('/mapping', { mapping: 'x'.repeat(1024 * 1024) }, Buffer.alloc(1))
  assert.equal(oversized.status, 413)
})
