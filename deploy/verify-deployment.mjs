import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

const base = process.env.DLC_TEST_URL || 'http://127.0.0.1:3210';
const password = process.env.DLC_ADMIN_PASSWORD;
assert.ok(password, 'Supply the administrator password through the environment.');
const headers = {};

async function send(path, data, method) {
  const result = await fetch(new URL(path, base), {
    method: method ?? (data ? 'POST' : 'GET'),
    headers: { ...headers, ...(data ? { 'content-type': 'application/json' } : {}) },
    body: data ? JSON.stringify(data) : undefined,
    signal: AbortSignal.timeout(30000)
  });
  assert.ok(result.ok, path + ' HTTP ' + result.status);
  return result;
}
async function api(path, data, method) {
  const body = await (await send('/admin-api' + path, data, method)).json();
  const detail = typeof body.msg === 'string' ? body.msg.replaceAll(password, '[hidden]').slice(0, 250) : '';
  assert.equal(body.code, 0, path + ' code ' + body.code + ' ' + detail);
  return body.data;
}
const html = await (await send('/dlc/plan')).text();
const asset = html.match(/<script[^>]+src="([^"]+)"/)?.[1];
assert.ok(asset, 'The static Vue app must be accessible on a deep link.');
assert.match((await send(asset)).headers.get('content-type') ?? '', /javascript/);

headers['tenant-id'] = String(await api('/system/tenant/get-id-by-name?name=AI%20DLC'));
const login = await api('/system/auth/login', { username: 'admin', password });
headers.authorization = 'Bearer ' + login.accessToken;
const settings = await api('/dlc/ai/admin');
const configured = await api('/dlc/ai/admin', { revision: settings.revision, action: 'model', model: {
  name: 'Synthetic Linux deployment check', kind: 'chat', cloud: false, enabled: true,
  baseUrl: 'http://fixture:49152/v1', providerModel: 'openai/fixture-deployment', rateLimit: 0
} });
const model = configured.configuration.models.at(-1);
assert.equal(model.pending, false);
await api('/dlc/ai/admin/models/' + model.id + '/probe', undefined, 'POST');

const project = await api('/dlc/projects', { name: 'Synthetic Linux deployment workspace' });
const template = (await api('/dlc/ai/projects/' + project.id + '/options?purpose=plan')).templates[0];
const planUrl = '/dlc/projects/' + project.id + '/plan';
const today = new Date().toISOString().slice(0, 10);
const generated = await api(planUrl + '/generate', {
  requestId: randomUUID(), settings: { purpose: 'plan', model: model.id, template: template.id, version: template.version },
  input: { mode: 'agile', goal: 'Synthetic delivery acceptance only', start: today, deadline: today, sources: [], answers: [] }
});
assert.equal(generated.selected.origin, 'ai');
assert.ok(generated.selected.document.tasks.length);
const file = await send('/admin-api' + planUrl + '/versions/1/export');
assert.match(file.headers.get('content-type') ?? '', /spreadsheetml/);
assert.equal(Buffer.from(await file.arrayBuffer()).readUInt32LE(0), 0x04034b50);
console.log('PASS: clean deployment, static workspace, login, real LiteLLM forwarding, plan generation and Excel export.');
