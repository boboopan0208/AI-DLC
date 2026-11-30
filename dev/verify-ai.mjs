import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { authorize, json, login, openBrowser, signIn, tenantId } from './verify-client.mjs';

assert.ok(process.env.DLC_VALIDATION, 'Use the isolated -Validation instance for AI checks.');
const tenant = await tenantId();
const headers = await authorize(login.username, login.password, tenant);
const admin = '/dlc/ai/admin';
const code = async (path, data, extra) => json(path, { headers: { ...headers, ...extra }, data });
const ok = async (path, data, extra) => {
  const reply = await code(path, data, extra);
  assert.equal(reply.code, 0, `${path}: ${reply.msg ?? reply.status}`);
  return reply.data;
};
let state = await ok(admin);
const update = async (action, data = {}, extra) => { state = await ok(admin, { action, revision: state.revision, ...data }, extra); };
const label = randomBytes(3).toString('hex');
const source = await ok('/dlc/projects', { name: `AI 历史项目 ${label}` });
const project = await ok('/dlc/projects', { name: `AI 端到端验收 ${label}` });
const path = id => `/dlc/ai/projects/${id}`;
const workspace = `/dlc/projects/${project.id}/workspace`;
const change = async (action, data) => {
  const view = await ok(workspace);
  return (await ok(workspace, { revision: view.workspace.revision, action, data })).workspace;
};

async function addModel(name, identifier, kind = 'chat', cloud = false) {
  await update('model', { model: { name: `${name} ${label}`, providerModel: `openai/${identifier}`,
    baseUrl: cloud ? 'https://api.openai.com/v1' : 'http://127.0.0.1:49152/v1', kind, cloud, enabled: true,
    inputRate: 2, cachedRate: 1, outputRate: 4, contextLimit: 32000, rateLimit: 0 } }, cloud ? { 'X-Dlc-Provider-Key': 'fixture-no-live-key' } : undefined);
  return state.configuration.models.at(-1);
}

const failure = await addModel('暂时不可用', 'fixture-failure');
const local = await addModel('内网模型', 'fixture-success');
const embed = await addModel('内部向量', 'fixture-embedding', 'embedding');
const cloud = await addModel('公网模型', 'fixture-cloud', 'chat', true);
const cloudVector = await addModel('公网向量', 'fixture-cloud-vector', 'embedding', true);
assert.ok(!JSON.stringify(state).includes('fixture-no-live-key'));
assert.equal((await code(admin, { action: 'policy', revision: state.revision - 1, policy: { cloudEnabled: false } })).code, 409);
const disabledUrl = { ...local, id: undefined, baseUrl: 'http://127.0.0.1:49153/v1' };
assert.equal((await code(admin, { action: 'model', revision: state.revision, model: disabledUrl })).code, 400);
const rules = [
  { id: randomUUID(), name: '需求生成', purpose: 'requirement', projectId: project.id, dataScope: 'internal', minimumInput: 0, timeout: 6, enabled: true, models: [cloud.id, failure.id, local.id] },
  { id: randomUUID(), name: '知识向量', purpose: 'embedding', minimumInput: 0, timeout: 6, enabled: true, models: [embed.id] },
  { id: randomUUID(), name: '下游产物', purpose: 'all', minimumInput: 0, timeout: 6, enabled: true, models: [local.id] }
];
await update('rules', { rules });
const revision = state.revision;
await update('rules', { rules: [rules.at(-1)] });
await update('restore-rules', { restoreRevision: revision });
assert.deepEqual(state.configuration.rules.map(rule => rule.id), rules.map(rule => rule.id));
await update('policy', { policy: { cloudEnabled: false } });
const preview = await ok(`${admin}/preview`, { purpose: 'requirement', project: project.id, cloud: true, inputLength: 250 });
assert.deepEqual(preview.models.map(model => model.id), [cloud.id, failure.id, local.id]);
console.log('PASS: registered models, address restrictions, revision checks, routing filters and rollback');

const templates = {};
for (const purpose of ['requirement', 'prototype', 'plan']) {
  await update('template', { template: { purpose, name: `${purpose} ${label}`, prompt: '输出可核对的采购流程并校对引用资料。', enabled: true } });
  templates[purpose] = state.configuration.templates.at(-1);
}
const previous = templates.requirement;
await update('template', { template: { ...previous, prompt: '核对审批和验收环节。' } });
templates.requirement = state.configuration.templates.at(-1);
assert.equal(templates.requirement.version, 2);
assert.equal(state.configuration.templates.find(item => item.id === previous.id).prompt, previous.prompt);

const form = new FormData();
form.append('file', new Blob(['采购需求必须记录复核结论。历史项目使用采购单号关联审批。'], { type: 'text/plain' }), '采购历史纪要.txt');
const upload = await json(`/dlc/projects/${source.id}/attachments`, { headers, body: form });
assert.equal(upload.code, 0);
const doc = await ok(`${path(source.id)}/knowledge`, { attachment: upload.data.id });
await ok(`${path(source.id)}/knowledge/${doc.id}/index`, {});
assert.equal((await code(`${path(source.id)}/knowledge/${doc.id}/index`, { model: cloudVector.id })).code, 409);
await ok(`${path(source.id)}/knowledge/${doc.id}/index`, { model: cloudVector.id, allowCloud: true });
assert.equal((await ok(`${path(source.id)}/knowledge`))[0].vectorIndexed, true);
const basic = { title: '采购需求', brief: '采购资料复核、审批和查看。', projectType: '企业应用', industry: '通用', complexity: '标准版' };
const generation = (purpose, payload) => ({ purpose, template: templates[purpose].id, version: templates[purpose].version, ...payload });
assert.equal((await code(`${path(project.id)}/generate`, generation('requirement', { ...basic, documents: [doc.id] }))).code, 403);
assert.deepEqual(await ok(`${path(source.id)}/knowledge/${doc.id}/grants`, { targetProject: project.id, enabled: true }), [project.id]);
const attachment = await json(`/dlc/projects/${project.id}/attachments`, { headers, body: form });
assert.equal(attachment.code, 0);
const cloudRequirement = await ok(`${path(project.id)}/generate`, generation('requirement', {
  ...basic, attachment: attachment.data.id, documents: [doc.id], model: cloud.id, allowCloud: true
}));
assert.equal(cloudRequirement.model, cloud.name);
assert.equal(cloudRequirement.citations[0].documentId, doc.id);
const result = await ok(`${path(project.id)}/generate`, generation('requirement', { ...basic, documents: [doc.id] }));
assert.equal(result.model, local.name);
assert.equal(result.citations[0].documentId, doc.id);
assert.equal(result.templateVersion, 2);
let workspaceState = await change('create-requirement', { ...basic, generation: result.id });
assert.deepEqual(workspaceState.requirements[0].draft, result.value);
const stale = await code(workspace, { revision: workspaceState.revision, action: 'create-requirement', data: { ...basic, generation: result.id } });
assert.equal(stale.code, 404, 'Cannot reuse a generation');
const id = workspaceState.requirements[0].id;
workspaceState = await change('publish-requirement', { id, fields: workspaceState.requirements[0].draft });
await ok(`${path(source.id)}/knowledge/${doc.id}/grants`, { targetProject: project.id, enabled: false });
assert.equal((await code(`${path(project.id)}/generate`, generation('requirement', { ...basic, documents: [doc.id] }))).code, 403);
console.log('PASS: public vector indexing and generation from attachments and authorized references, with grants and revocation enforced');

const sourceVersion = { source: id, sourceVersion: 1 };
const optionsPath = `${path(project.id)}/options?purpose=prototype`;
assert.ok((await ok(optionsPath)).models.some(model => model.id === cloud.id && model.cloud));
assert.equal((await code(`${path(project.id)}/generate`, generation('prototype', { ...sourceVersion, model: cloud.id }))).code, 409);
const prototype = await ok(`${path(project.id)}/generate`, generation('prototype', { ...sourceVersion, model: cloud.id, allowCloud: true }));
assert.equal(prototype.model, cloud.name);
workspaceState = await change('create-prototype', { id, number: 1, name: 'AI 原型', generation: prototype.id });
assert.deepEqual(workspaceState.prototypes[0].pages, prototype.value.pages);
const dates = { start: '2026-12-01', deadline: '2026-12-15' };
const plan = await ok(`${path(project.id)}/generate`, generation('plan', { ...sourceVersion, ...dates, model: cloud.id, allowCloud: true }));
assert.equal(plan.model, cloud.name);
workspaceState = await change('create-plan', { id, number: 1, ...dates, generation: plan.id });
assert.equal(workspaceState.plan.tasks[0].name, '采购验收联调');
const report = await ok(`${path(project.id)}/usage`);
assert.ok(report.summary.adopted >= 3);
const details = report.details.filter(row => row.id === result.id);
assert.equal(details.length, 2);
assert.equal(details[0].model, failure.name);
assert.equal(details[1].model, local.name);
assert.equal(details[1].cachedTokens, 25);
assert.ok(Math.abs(details[1].cost - 0.000335) < 0.0000001);
await update('policy', { policy: { cloudEnabled: false, projectBudget: 0 } });
assert.equal((await code(`${path(project.id)}/generate`, generation('requirement', basic))).code, 409);
assert.ok((await ok(`${path(project.id)}/usage`)).details.some(row => row.status === 'blocked' && row.durationMs == null));
await update('policy', { policy: { cloudEnabled: false } });
console.log('PASS: three artifacts consumed validated output, fallback attempts metered separately, cached input cost and budget admission verified');

const originalBrand = state.configuration.brand;
const logo = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j3uYAAAAASUVORK5CYII=';
await update('brand', { brand: { ...originalBrand, name: `验收品牌 ${label}`, background: '#EEF6FF', logo, order: ['requirements', 'projects', 'prototypes', 'plan'] } });
const guest = await json('/dlc/ai/brand?tenantName=AI%20DLC');
assert.equal(guest.data.name, `验收品牌 ${label}`);
assert.equal(guest.data.logo, logo);
const browser = await openBrowser();
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.setDefaultTimeout(30000);
  const textModels = state.configuration.models.filter(model => !model.cloud && model.kind === 'chat' && model.enabled && model.connection && !model.pending);
  const disabled = [];
  try {
    for (const model of textModels) {
      await update('model', { model: { ...model, enabled: false } });
      disabled.push(model);
    }
    const cloudOnly = await ok(optionsPath);
    assert.ok(cloudOnly.models.length && cloudOnly.models.every(model => model.cloud));
    await signIn(page, `/dlc/prototypes?project=${project.id}`);
    await page.getByRole('button', { name: '生成原型', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: '生成原型', exact: true });
    await dialog.getByRole('combobox', { name: '生成模板', exact: true }).press('ArrowDown');
    const aiOption = page.getByRole('option', { name: `${templates.prototype.name} · v1`, exact: true });
    await aiOption.click();
    await dialog.getByRole('combobox', { name: '使用模型', exact: true }).press('ArrowDown');
    await page.getByRole('option', { name: `${cloud.name} · 公网`, exact: true }).click();
    await dialog.getByRole('textbox', { name: '原型名称', exact: true }).fill('公网模型生成原型');
    const submit = dialog.getByRole('button', { name: '生成 HTML 原型', exact: true });
    let submitted = 0;
    page.on('request', request => { if (request.method() === 'POST' && request.url().endsWith(`/dlc/projects/${project.id}/artifact-versions`)) submitted++; });
    await submit.click();
    const confirm = page.getByRole('dialog', { name: '确认公网调用', exact: true });
    await confirm.getByRole('button', { name: '取消', exact: true }).click();
    await confirm.waitFor({ state: 'hidden' });
    assert.equal(submitted, 0);
    await submit.click();
    await confirm.getByRole('button', { name: '确认并继续', exact: true }).click();
    await page.getByRole('heading', { name: '公网模型生成原型', exact: true }).waitFor();
    await page.getByRole('button', { name: '新页签预览', exact: true }).waitFor();
    const saved = await ok(workspace);
    assert.equal(saved.workspace.prototypes[0].name, '公网模型生成原型');
    assert.equal(saved.workspace.prototypes[0].source.id, id);
    assert.equal(saved.workspace.prototypes[0].source.number, 1);
    console.log('PASS: browser selects a public model, confirms the outbound request, and generates an HTML version without local models');
  } finally {
    for (const model of disabled) await update('model', { model });
  }
  await page.goto(new URL(`/dlc/knowledge?project=${source.id}`, page.url()).toString(), { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: '重建向量索引', exact: true }).click();
  assert.equal(new URL(page.url()).pathname, '/dlc-knowledge/library');
  const indexDialog = page.getByRole('dialog', { name: '重建向量索引', exact: true });
  await indexDialog.getByRole('combobox', { name: '使用模型', exact: true }).press('ArrowDown');
  await page.getByRole('option', { name: `${cloudVector.name} · 公网`, exact: true }).click();
  await indexDialog.getByRole('button', { name: '开始重建', exact: true }).click();
  await page.getByRole('button', { name: '确认并继续', exact: true }).click();
  await indexDialog.waitFor({ state: 'hidden' });
  await page.goto(new URL(`/dlc/projects?project=${project.id}`, page.url()).toString(), { waitUntil: 'domcontentloaded' });
  await page.getByRole('heading', { name: '项目概览', exact: true }).waitFor();
  const tabs = page.getByRole('navigation', { name: '项目模块' });
  assert.equal(await tabs.getByRole('link').first().innerText(), '需求管理');
  await page.getByRole('button', { name: '项目 AI 用量', exact: true }).click();
  await page.getByText(local.name, { exact: true }).first().waitFor();
  await page.goto(new URL('/dlc-settings/admin', page.url()).toString(), { waitUntil: 'domcontentloaded' });
  await page.getByRole('heading', { name: '企业 AI 与品牌配置' }).waitFor();
  await page.getByRole('tab', { name: '品牌与导航' }).click();
  assert.equal(await page.getByRole('textbox', { name: '系统名称', exact: true }).inputValue(), `验收品牌 ${label}`);
} finally {
  await browser.close();
  await update('brand', { brand: originalBrand });
}
console.log('PASS: browser loads admin, usage and tenant branding, and applies navigation order');
