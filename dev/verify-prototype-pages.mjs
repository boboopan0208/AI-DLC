import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { setTimeout as pause } from 'node:timers/promises';
import { authorize, call, json, login, tenantId } from './verify-client.mjs';

assert.ok(process.env.DLC_VALIDATION, 'Use the isolated validation instance.');
const headers = await authorize(login.username, login.password, await tenantId());
const suffix = randomBytes(4).toString('hex');
const admin = '/dlc/ai/admin';
const prompt = '基于虚构 CRM 的业务范围设计客户、线索和商机的完整页面。';

async function ok(path, data) {
  const reply = await json(path, { headers, data });
  assert.equal(reply.code, 0, reply.msg);
  return reply.data;
}
async function save(action, data) {
  const { revision } = await ok(admin);
  return (await ok(admin, { action, revision, ...data })).configuration;
}

const template = (await save('template', { template: { name: 'CRM 整页验收 ' + suffix,
  purpose: 'prototype', enabled: true, prompt } })).templates.at(-1);
const project = await ok('/dlc/projects', { name: '虚构 CRM 验收 ' + suffix });
const workspace = `/dlc/projects/${project.id}/workspace`;
const saved = await ok(workspace, { revision: (await ok(workspace)).workspace.revision, action: 'create-requirement',
  data: { title: 'CRM 页面验收', brief: prompt, projectType: '企业应用', industry: '通用', complexity: '标准版' } });
const requirement = saved.workspace.requirements[0];
await ok(workspace, { revision: saved.workspace.revision, action: 'publish-requirement', data: { id: requirement.id,
  fields: { goal: '管理虚构客户', scope: '客户、线索与商机', acceptance: '页面间可以访问', questions: '无' } } });
const root = `/dlc/projects/${project.id}/artifact-versions`;

for (const [test, count] of [['page-count-single', 1], ['page-count-many', 28], ['timeout', 28]]) {
  const model = (await save('model', { model: { name: `CRM ${test} ${suffix}`, providerModel: `openai/fixture-prototype-${test}-${suffix}`,
    kind: 'chat', baseUrl: 'http://127.0.0.1:49152/v1', enabled: true, cloud: false, rateLimit: 0 } })).models.at(-1);
  if (test === 'page-count-many') {
    const trial = await ok(admin + '/test', { purpose: 'prototype', prompt, sample: '脱敏 CRM 示例', model: model.id, allowCloud: false });
    assert.equal(trial.value.screens.length, count);
  }
  const job = await ok(root, { kind: 'prototype', name: `CRM 原型 ${test}`, request: { purpose: 'prototype',
    template: template.id, version: template.version, source: requirement.id, sourceVersion: 1, model: model.id } });
  let finished;
  for (let attempt = 0; attempt < 100; attempt++) {
    const rows = await ok(root + '?kind=prototype&artifact=' + job.artifactId);
    finished = rows.find(row => row.id === job.id);
    if (['succeeded', 'failed'].includes(finished.status)) break;
    await pause(400);
  }
  assert.equal(finished.status, 'succeeded', finished.error);
  const response = await call(root + '/' + job.id + '/file', { headers });
  assert.match(response.headers.get('content-type'), /text\/html/);
  const html = await response.text();
  assert.equal([...html.matchAll(/data-page="crm-\d+"/g)].length, count);
  assert.match(html, /客户字段 12/);
  if (count > 1) assert.ok(html.includes(`data-target="crm-${count}"`) && html.includes('查看项目 7'));
  const calls = (await ok(`/dlc/ai/projects/${project.id}/usage`)).details.filter(row => row.model === model.name);
  assert.equal(calls.length, test === 'timeout' ? 2 : 1);
  if (test === 'timeout') assert.ok(calls.some(row => row.failure === 'upstream-504'));
}
console.log('PASS: template trial and HTML preserve 1 or 28 pages, extended controls, and recovery after a gateway timeout');
