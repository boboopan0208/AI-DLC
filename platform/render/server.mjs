import { createServer } from 'node:http'
import { checkMapping, presentation } from './deck.mjs'
import { prototypeHtml } from './prototype.mjs'
import { capturePrototype } from './prototype-capture.mjs'

const jsonLimit = 12 * 1024 * 1024
const metadataLimit = 1024 * 1024
const types = {
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  html: 'text/html; charset=utf-8',
  mapping: 'application/json', snapshot: 'image/png'
}
const handlers = {
  pptx: presentation,
  html: prototypeHtml,
  snapshot: capturePrototype,
  mapping: async (input, template) => {
    await checkMapping(template, input.mapping)
    return '{"valid":true}'
  }
}

export const server = createServer({ requestTimeout: 90_000 }, async (request, response) => {
  if (request.method === 'GET' && request.url === '/health') return response.writeHead(200).end('OK')
  const kind = request.url?.slice(1)
  if (request.method !== 'POST' || !Object.hasOwn(handlers, kind)) return response.writeHead(404).end()
  const type = request.headers['content-type']?.split(';')[0]
  const binary = type === 'application/octet-stream' && kind !== 'html'
  if (!binary && (type !== 'application/json' || kind === 'mapping')) return response.writeHead(415).end()
  if (!binary && Number(request.headers['content-length']) > jsonLimit) return response.writeHead(413).end()
  try {
    const chunks = []
    let size = 0
    for await (const chunk of request) {
      size += chunk.length
      if (!binary && size > jsonLimit) { response.writeHead(413).end(); return }
      chunks.push(chunk)
    }
    const body = Buffer.concat(chunks, size)
    chunks.length = 0
    let metadata = body
    let template
    if (binary) {
      if (body.length < 4) return response.writeHead(422).end()
      const length = body.readUInt32BE(0)
      if (length > metadataLimit) return response.writeHead(413).end()
      if (length === 0 || body.length <= 4 + length) return response.writeHead(422).end()
      metadata = body.subarray(4, 4 + length)
      template = body.subarray(4 + length)
    }
    const result = await handlers[kind](JSON.parse(metadata.toString('utf8')), template)
    response.writeHead(200, { 'content-type': types[kind], 'cache-control': 'no-store' }).end(result)
  } catch {
    response.writeHead(422).end('Invalid render input or template')
  }
})

server.listen(Number(process.env.DLC_RENDER_PORT ?? 49158), process.env.DLC_RENDER_BIND ?? '127.0.0.1')
