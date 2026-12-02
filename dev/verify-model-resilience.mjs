import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { once } from 'node:events';
import { setTimeout as pause } from 'node:timers/promises';
import { listen, fixtureAnswer } from './gateway-fixture.mjs';
import { authorize, call, json, login, tenantId } from './verify-client.mjs';

assert.ok(process.env.DLC_VALIDATION, 'Use the isolated validation instance.');
const port = Number(new URL(process.env.DLC_AI_GATEWAY_URL).port);
assert.notEqual(port, 49151, 'The validation gateway must have its own port.');
const short = randomBytes(4).toString('hex');
const marker = 'DLC synthetic smoke ' + short;
const live = process.argv.includes('--live');
const key = (await readFile(new URL('../.dlc-local/run/gateway-validation-key', import.meta.url), 'utf8')).trim();
const bodyHeaders = { 'content-type': 'application/json' };
const actual = new Map();
if (live) {
  const native = JSON.parse(await readFile(new URL('../.dlc-local/run/gateway-local.json', import.meta.url), 'utf8'));
  bodyHeaders.authorization = 'Bearer ' + native.masterKey;
  const response = await fetch('http://127.0.0.1:49151/model/info', { headers: bodyHeaders, signal: AbortSignal.timeout(10000) });
  assert.ok(response.ok);
  for (const row of (await response.json()).data) actual.set(row.litellm_params.model.split('/').at(-1), row.model_name);
  for (const id of ['deepseek-flash', 'kimi-k3.1-pro']) assert.ok(actual.get(id), 'Missing native deployment for ' + id);
}
const forwarded = [];
const rateAttempts = new Map();
const gateway = await listen({ port, stub: true, key, forwardChat: async (name, payload) => {
  if (name === 'fixture-http500-' + short) return [500, { error: { code: 'synthetic-500' } }];
  const rateCase = name === 'kimi-k3.1-pro' && payload.messages[0].content.match(/DLC429_(\w+)/)?.[1];
  if (rateCase) {
    const times = rateAttempts.get(rateCase) ?? [];
    times.push(Date.now());
    rateAttempts.set(rateCase, times);
    const limited = (message, seconds) => [429, { error: { type: 'throttling', message: message + ' fixture-private-429' } },
      seconds == null ? {} : { 'retry-after': String(seconds) }];
    if (rateCase === 'engine' && times.length <= 2) return limited('LiteLLM RateLimitError: The engine is overloaded', 5);
    if (rateCase === 'minute' && times.length === 1) return limited('request reached organization TPM rate limit', 2);
    if (rateCase === 'daily') return limited('request reached organization TPD rate limit');
    if (rateCase === 'quota') return limited('exceeded_current_quota_error');
    if (rateCase === 'longwait') return limited('engine_overloaded_error', 300);
    if (rateCase === 'fallback') return limited('engine_overloaded_error', times.length === 1 ? 5 : 300);
    if (rateCase === 'server' && times.length === 1) {
      await pause(10100);
      return [500, { error: { code: 'synthetic-late-server-error' } }];
    }
    return fixtureAnswer(payload, name, false);
  }
  if (!actual.has(name)) return fixtureAnswer(payload, name, false);
  assert.ok(JSON.stringify(payload.messages).includes(marker), 'Only this run’s synthetic request can be forwarded.');
  const response = await fetch('http://127.0.0.1:49151/v1/chat/completions', {
    method: 'POST', headers: bodyHeaders, body: JSON.stringify({ ...payload, model: actual.get(name) }),
    signal: AbortSignal.timeout(110000)
  });
  forwarded.push({ name, status: response.status });
  return [response.status, await response.json()];
} });

try {
  const headers = await authorize(login.username, login.password, await tenantId());
  const admin = '/dlc/ai/admin';
  const ok = async (path, data, method) => {
    const result = await json(path, { headers, data, method });
    assert.equal(result.code, 0, path + ': ' + result.msg);
    return result.data;
  };
  const config = async (action, data, secret) => {
    const reply = await json(admin, { headers: { ...headers, ...(secret ? { 'X-Dlc-Provider-Key': 'synthetic-only' } : {}) },
      data: { action, revision: (await ok(admin)).revision, ...data } });
    assert.equal(reply.code, 0, reply.msg);
    return reply.data.configuration;
  };
  const model = async (id, baseUrl, cloud) => (await config('model', { model: {
    name: id + ' ' + short, providerModel: 'openai/' + id, kind: 'chat', cloud, enabled: true, rateLimit: 0, baseUrl
  } }, cloud)).models.at(-1);
  const deepseek = await model('deepseek-flash', 'https://api.deepseek.com', true);
  const kimi = await model('kimi-k3.1-pro', 'https://api.moonshot.cn/v1', true);
  const broken = await model('fixture-http500-' + short, 'http://127.0.0.1:49152/v1', false);
  const intermittent = await model('fixture-retry-500-' + short, 'http://127.0.0.1:49152/v1', false);
  const project = await ok('/dlc/projects', { name: marker });
  const base = '/dlc/projects/' + project.id;
  const ai = '/dlc/ai/projects/' + project.id;
  const current = await ok(admin);
  await config('rules', { rules: [{
    id: randomUUID(), name: marker, purpose: 'all', projectId: project.id, models: [broken.id, kimi.id],
    minimumInput: 0, timeout: 90, enabled: true
  }, ...current.configuration.rules] });
  const templates = {};
  for (const purpose of ['requirement', 'prototype', 'plan']) {
    templates[purpose] = (await config('template', { template: { name: marker + ' ' + purpose, purpose, enabled: true,
      prompt: '这是虚构图书借阅的合成验收。内容简洁，每节只写一句。原型只生成「查看馆藏」「确认借阅」两个可互相跳转的页面。计划只拆解两个依序执行的任务。' }
    })).templates.at(-1);
  }
  const artifact = base + '/artifact-versions';
  const settings = (purpose, chosen, confirmed = true) => ({ purpose, model: chosen?.id, allowCloud: confirmed,
    template: templates[purpose].id, version: templates[purpose].version });
  async function output(kind, options) {
    const job = await ok(artifact, { kind, name: marker + ' ' + kind, request: options });
    return waitForOutput(job, kind);
  }
  async function waitForOutput(job, kind) {
    const deadline = Date.now() + 200000;
    while (Date.now() < deadline) {
      const row = (await ok(artifact + '?kind=' + kind + '&artifact=' + job.artifactId)).find(item => item.id === job.id);
      if (row && ['succeeded', 'failed'].includes(row.status)) return row;
      await pause(500);
    }
    assert.fail(kind + ' did not finish');
  }
  async function verifyFile(row, mime) {
    assert.equal(row.status, 'succeeded', row.error);
    const response = await call(artifact + '/' + row.id + '/file', { headers });
    assert.ok(response.headers.get('content-type')?.includes(mime));
    const file = Buffer.from(await response.arrayBuffer());
    if (mime === 'text/html') assert.match(file.toString('utf8'), /<!doctype html>/i);
    else assert.equal(file.readUInt32LE(), 0x04034b50);
  }
  const brief = { title: marker, brief: marker + ' 虚构图书自助借阅，读者查看馆藏和确认借阅。', projectType: '企业应用', industry: '通用', complexity: '标准版' };
  const pinned = await output('requirement', { ...settings('requirement', intermittent, false), ...brief });
  assert.equal(pinned.model, intermittent.name);
  await verifyFile(pinned, 'wordprocessingml');
  const blocked = await output('requirement', { ...settings('requirement', undefined, false), ...brief });
  assert.equal(blocked.status, 'failed');
  assert.match(blocked.error, /暂时不可用/);
  assert.ok(!(await ok(ai + '/usage')).details.some(row => row.model === kimi.name));

  let publishedSource;
  for (const chosen of [deepseek, kimi]) {
    const prd = await output('requirement', { ...settings('requirement', chosen === kimi ? undefined : chosen), ...brief });
    assert.equal(prd.model, chosen.name);
    await verifyFile(prd, 'wordprocessingml');
    const number = await ok(artifact + '/' + prd.id + '/publish', undefined, 'POST');
    publishedSource = { source: prd.artifactId, sourceVersion: number };
    const prototype = await output('prototype', { ...settings('prototype', chosen), source: prd.artifactId, sourceVersion: number,
      style: { platform: 'mini-program', preset: 'services', palette: 'green' } });
    assert.equal(prototype.model, chosen.name);
    await verifyFile(prototype, 'text/html');
    const plan = await fetch('http://127.0.0.1:48081/admin-api' + base + '/plan/generate', { method: 'POST',
      headers: { ...headers, 'content-type': 'application/json' }, signal: AbortSignal.timeout(125000),
      body: JSON.stringify({ requestId: randomUUID(), settings: settings('plan', chosen), input: {
        mode: 'waterfall', goal: marker, start: '2026-12-01', deadline: '2026-12-06',
        sources: [{ id: prd.artifactId, number }], constraints: '两个简单任务，顺序执行。', answers: []
      } })
    }).then(response => response.json());
    assert.equal(plan.code, 0, plan.msg);
    assert.equal(plan.data.selected.provenance.model, chosen.name);
    assert.ok(plan.data.selected.document.tasks.length);
    console.log('PASS: ' + chosen.providerModel + ' Word, HTML and versioned plan' + (live ? ' through the real provider' : ''));
  }
  if (!live) {
    for (const [scenario, expectedAttempts, failure, message] of [
      ['engine', 3, 'model-overloaded'], ['minute', 2, 'model-minute-limit'],
      ['server', 2, 'upstream-500'], ['daily', 1, 'model-daily-limit', /每日/],
      ['quota', 1, 'model-billing-quota', /余额或可用额度/],
      ['longwait', 1, 'model-overloaded', /负载过高/]
    ]) {
      const template = (await config('template', { template: { name: marker + ' ' + scenario, purpose: 'prototype',
        enabled: true, prompt: 'DLC429_' + scenario + ' 仅使用合成资料输出可交互的图书借阅原型。' } })).templates.at(-1);
      const result = await output('prototype', { ...settings('prototype', kimi), ...publishedSource, template: template.id, version: template.version });
      if (message) {
        assert.equal(result.status, 'failed');
        assert.match(result.error, message);
        assert.doesNotMatch(result.error, /fixture-private-429/);
      } else {
        assert.equal(result.model, kimi.name);
        await verifyFile(result, 'text/html');
      }
      const times = rateAttempts.get(scenario);
      assert.equal(times.length, expectedAttempts);
      if (scenario === 'engine') {
        assert.ok(times[1] - times[0] >= 5000, 'Retry-After was ignored');
        assert.ok(times[2] - times[1] >= 9000, 'exponential backoff was ignored');
      }
      if (scenario === 'minute') assert.ok(times[1] - times[0] >= 2000);
      assert.ok((await ok(ai + '/usage')).details.some(row => row.model === kimi.name && row.failure === failure));
    }
    console.log('PASS: Kimi overload backoff and Retry-After, minute quota recovery, late 500 recovery, and immediate daily/billing diagnostics');
    const failoverTemplate = (await config('template', { template: { name: marker + ' fallback', purpose: 'prototype',
      enabled: true, prompt: 'DLC429_fallback 为合成图书借阅需求生成可交互原型。' } })).templates.at(-1);
    const options = { ...settings('prototype', kimi), ...publishedSource, template: failoverTemplate.id,
      version: failoverTemplate.version, fallbackModel: deepseek.id, style: { platform: 'mini-program', preset: 'services', palette: 'green' } };
    const unconfirmed = await json(artifact, { headers, data: { kind: 'prototype', name: marker, request: { ...options, allowCloud: false } } });
    assert.equal(unconfirmed.code, 409);
    const duplicate = await json(artifact, { headers, data: { kind: 'prototype', name: marker, request: { ...options, fallbackModel: kimi.id } } });
    assert.equal(duplicate.code, 400);
    const delivered = await output('prototype', options);
    await verifyFile(delivered, 'text/html');
    assert.equal(delivered.model, deepseek.name);
    assert.equal(rateAttempts.get('fallback').length, 1, 'The chosen backup should run without further attempts on the overloaded model');

    const pinnedOnly = await output('prototype', { ...options, fallbackModel: undefined });
    assert.equal(pinnedOnly.status, 'failed');
    const retryPath = artifact + '/' + pinnedOnly.id + '/retry?model=' + deepseek.id;
    const deniedRetry = await json(retryPath, { headers, method: 'POST' });
    assert.equal(deniedRetry.code, 409);
    const retry = await waitForOutput(await ok(retryPath + '&allowCloud=true', undefined, 'POST'), 'prototype');
    await verifyFile(retry, 'text/html');
    assert.equal(retry.model, deepseek.name);
    assert.equal(retry.artifactId, pinnedOnly.artifactId);
    assert.equal(retry.source, pinnedOnly.source);
    assert.equal(retry.sourceVersion, pinnedOnly.sourceVersion);
    assert.deepEqual(retry.style, pinnedOnly.style);
    console.log('PASS: chosen DeepSeek fallback delivers the artifact after Kimi overload, and model replacement preserves failed task inputs');
  }
  const { details } = await ok(ai + '/usage');
  assert.ok(details.some(row => row.model === broken.name && row.failure === 'upstream-500'));
  assert.ok(details.some(row => row.model === intermittent.name && row.failure === 'upstream-500'));
  assert.ok(details.some(row => row.model === intermittent.name && row.failure == null && row.status === 'success'));
  if (live) for (const name of ['deepseek-flash', 'kimi-k3.1-pro']) {
    assert.ok(forwarded.filter(row => row.name === name && row.status === 200).length >= 3);
  }
  console.log('PASS: a 500 fails over through the published rule, an explicitly chosen model retries once, and public model consent is enforced.');
} finally {
  const closed = once(gateway, 'close');
  gateway.close();
  await closed;
}
