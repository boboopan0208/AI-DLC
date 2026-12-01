import assert from 'node:assert/strict';
import test from 'node:test';
import { checkModels } from './check-models.mjs';

const settings = { gateway: 'http://127.0.0.1:49151', adminKey: 'test-management', callerKey: 'test-caller' };
const model = (name, extra = {}) => ({ name, tenant: 1, connection: name, kind: 'chat', ...extra });
const reply = (body, status = 200) => new Response(JSON.stringify(body), { status });

test('matches enabled deployments, checks text and vectors, and retries temporary upstream failures once', async () => {
  const seen = [];
  const result = await checkModels({ ...settings, models: [model('primary', { kimi: true }), model('vector', { kind: 'embedding' }),
    model('pending', { pending: true }), model('missing'), model('denied'), model('overloaded')], fetcher: async (url, options) => {
    if (url.pathname === '/model/info') {
      assert.equal(options.headers.authorization, 'Bearer test-management');
      return reply({ data: ['primary', 'vector', 'denied', 'overloaded'].map(name => ({ model_name: 'dlc-1-' + name })) });
    }
    assert.equal(options.headers.authorization, 'Bearer test-caller');
    const payload = JSON.parse(options.body);
    seen.push(payload.model);
    if (payload.model.endsWith('denied')) return reply({ error: 'private' }, 401);
    if (payload.model.endsWith('overloaded')) return reply({ error: 'private' }, 503);
    if (url.pathname === '/v1/embeddings') return reply({ data: [{ embedding: [0.5] }] });
    assert.equal(payload.reasoning_effort, 'low');
    assert.equal(payload.messages[1].content, 'DLC connection test');
    if (seen.filter(alias => alias === payload.model).length === 1) return reply({}, 500);
    return reply({ choices: [{ message: { content: 'OK' } }] });
  } });
  assert.deepEqual(result, { gateway: 'OK', models: [
    { name: 'primary', status: 'OK' }, { name: 'vector', status: 'OK' }, { name: 'pending', status: 'NOT_SYNCED' },
    { name: 'missing', status: 'MISSING_DEPLOYMENT' }, { name: 'denied', status: 'AUTHENTICATION_FAILED' },
    { name: 'overloaded', status: 'HTTP_503' }
  ] });
  assert.equal(seen.filter(name => name === 'dlc-1-denied').length, 1);
  assert.equal(seen.filter(name => name === 'dlc-1-overloaded').length, 2);
});

test('reports a gateway outage and empty provider responses without exposing error text', async () => {
  assert.deepEqual(await checkModels({ ...settings, models: [model('primary')], fetcher: async () => {
    throw new DOMException('private network error', 'TimeoutError');
  } }), { gateway: 'TIMEOUT', models: [] });
  const result = await checkModels({ ...settings, adminKey: undefined, models: [model('primary')], fetcher: async url => {
    if (url.pathname === '/health/liveliness') return reply({});
    return reply({ choices: [{ message: { content: '   ' } }] });
  } });
  assert.equal(result.models[0].status, 'EMPTY_MODEL_OUTPUT');
});

test('disables thinking for the official DeepSeek startup probe', async () => {
  const result = await checkModels({ ...settings, models: [model('deepseek', { deepSeek: true }), model('generic')],
    fetcher: async (url, options) => {
      if (url.pathname === '/model/info') return reply({ data: [{ model_name: 'dlc-1-deepseek' }, { model_name: 'dlc-1-generic' }] });
      const payload = JSON.parse(options.body);
      assert.equal(payload.extra_body?.thinking?.type === 'disabled', payload.model === 'dlc-1-deepseek');
      return reply({ choices: [{ message: { content: 'OK' } }] });
    }
  });
  assert.deepEqual(result.models, [{ name: 'deepseek', status: 'OK' }, { name: 'generic', status: 'OK' }]);
});
