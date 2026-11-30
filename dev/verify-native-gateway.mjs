import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { once } from 'node:events';
import { listen } from './gateway-fixture.mjs';

const settings = JSON.parse(await readFile(new URL('../.dlc-local/run/gateway-local.json', import.meta.url), 'utf8'));
const endpoint = 'http://127.0.0.1:49151';
const connection = randomUUID();
const alias = `dlc-check-${connection}`;

async function request(path, data, token = settings.masterKey, method = data ? 'POST' : 'GET') {
  return fetch(endpoint + path, {
    method,
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: data ? JSON.stringify(data) : undefined,
    signal: AbortSignal.timeout(12000),
  });
}

const fixture = await listen({ port: 49152, providerKey: 'fixture-only' });
let created = false;
try {
  const body = { model_name: alias, model_info: { id: connection, mode: 'chat' },
    litellm_params: { model: 'openai/fixture-success', api_base: 'http://127.0.0.1:49152/v1', api_key: 'fixture-only' } };
  assert.equal((await request('/model/new', body, 'invalid-fixture-admin')).status, 401);
  const added = await request('/model/new', body);
  assert.ok(added.ok, `Registration status: ${added.status}`);
  created = true;
  const registry = await request(`/model/info?model=${alias}`);
  assert.ok(registry.ok);
  assert.ok((await registry.json()).data.some(entry => entry.model_name === alias && entry.model_info.id === connection));
  const updated = await request(`/model/${connection}/update`, { litellm_params: { model: 'openai/fixture-renamed' } },
    settings.masterKey, 'PATCH');
  assert.ok(updated.ok, `Model update status: ${updated.status}`);
  const invocation = await request('/v1/chat/completions', {
    model: alias, messages: [{ role: 'system', content: 'Reply briefly.' }, { role: 'user', content: 'Synthetic validation only.' }],
    max_tokens: 32, num_retries: 0, disable_fallbacks: true,
  });
  assert.ok(invocation.ok, `Completion status: ${invocation.status}`);
  const { usage } = await invocation.json();
  assert.equal(usage.prompt_tokens, 100);
  assert.equal(usage.completion_tokens, 40);
  assert.equal(usage.prompt_tokens_details.cached_tokens, 25);
  const forwarded = await fetch('http://127.0.0.1:49152/calls');
  assert.deepEqual(await forwarded.json(), ['fixture-renamed']);
  console.log('PASS: official LiteLLM registration, model ID update, stored credential reuse, and token reporting.');
} finally {
  try {
    if (created) {
      const removed = await request('/model/delete', { id: connection });
      assert.ok(removed.ok, `Fixture cleanup status: ${removed.status}`);
    }
  } finally {
    const closed = once(fixture, 'close');
    fixture.close();
    await closed;
  }
}
