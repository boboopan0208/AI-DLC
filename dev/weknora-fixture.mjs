import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';

const records = new Map();
const calls = [];
createServer(async (request, response) => {
  const send = (status, body) => response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
  if (request.headers['x-api-key'] !== 'weknora-fixture-key') return send(401, {});
  if (request.url === '/calls') return send(200, calls);
  const parts = [];
  for await (const part of request) parts.push(part);
  const body = Buffer.concat(parts).toString('utf8');
  if (request.url === '/api/v1/knowledge-bases/fixture-library/knowledge/file') {
    const evidence = body.match(/巡检标识 ([0-9a-f]+)/)?.[1];
    if (!evidence) return send(400, {});
    const id = randomUUID();
    records.set(id, evidence);
    return send(200, { success: true, data: { id } });
  }
  if (request.url === '/api/v1/knowledge-search') {
    const query = JSON.parse(body);
    if (query.knowledge_base_ids || !Array.isArray(query.knowledge_ids) || query.knowledge_ids.length === 0) return send(400, {});
    calls.push(query);
    return send(200, { success: true, data: [
      ...query.knowledge_ids.filter(id => records.get(id) === query.query).map(id => ({
        knowledge_id: id, content: 'WeKnora 引擎验收 ' + records.get(id), metadata: { page: 2 }
      })),
      { knowledge_id: 'unauthorized-fixture-document', content: '不应进入答复的检索结果' }
    ] });
  }
  return send(404, {});
}).listen(49155, '127.0.0.1');
