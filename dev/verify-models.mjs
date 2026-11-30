import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { listen } from './gateway-fixture.mjs';
import { authorize, json, login, openBrowser, signIn, tenantId } from './verify-client.mjs';

assert.ok(process.env.DLC_VALIDATION, 'Run this test only on the isolated validation instance.');
const tenant = await tenantId();
const admin = await authorize(login.username, login.password, tenant);
const path = '/dlc/ai/admin';
const label = randomBytes(4).toString('hex');
const providerKey = `fixture-original-${label}`;
const replacementKey = `fixture-replacement-${label}`;
const modelNames = { local: `本地模型 ${label}`, cloud: `第三方公网模型 ${label}` };
const gatewayPort = Number(new URL(process.env.DLC_AI_GATEWAY_URL || 'http://127.0.0.1:49151').port);
const hash = value => createHash('sha256').update(value).digest('hex');
const button = (scope, name) => scope.getByRole('button', { name, exact: true });
const dialog = (scope, name) => scope.getByRole('dialog', { name, exact: true });
const field = (scope, name) => scope.getByRole('textbox', { name, exact: true });
const row = (page, name) => page.getByRole('row').filter({ hasText: name });

async function ok(route, { data, headers = admin, method } = {}) {
  const result = await json(route, { data, headers, method });
  assert.equal(result.code, 0, `${route}: ${result.msg ?? result.status}`);
  return result.data;
}

async function model(name) {
  const cfg = await ok(path);
  const item = cfg.configuration.models.find(entry => entry.name === name);
  assert.ok(item, 'Expected model in configuration');
  assert.ok(!JSON.stringify(cfg).includes(providerKey) && !JSON.stringify(cfg).includes(replacementKey), 'Secrets must not be returned by the API');
  return item;
}

async function configure(action, data) {
  const { revision } = await ok(path);
  return ok(path, { data: { revision, action, ...data } });
}

async function addLocal(page) {
  await button(page, '添加本地模型').click();
  const form = dialog(page, '添加本地模型');
  assert.equal(await field(form, 'API Base URL').inputValue(), 'http://127.0.0.1:11434');
  await field(form, '显示名称').fill(modelNames.local);
  await field(form, '模型 ID').fill(`fixture-local-${label}`);
  await button(form, '保存模型').click();
  await form.waitFor({ state: 'hidden' });
  await row(page, modelNames.local).getByText('待同步', { exact: true }).waitFor();
  const value = await model(modelNames.local);
  assert.equal(value.providerModel, `ollama_chat/fixture-local-${label}`);
  assert.equal(value.cloud, false);
  assert.equal(value.keyConfigured, false);
  assert.equal(value.pending, true);
  return value;
}

async function addCloud(page) {
  await button(page, '添加公网模型').click();
  const form = dialog(page, '添加公网模型');
  await form.getByRole('combobox', { name: '服务商或接入方式' }).press('ArrowDown');
  await page.getByRole('option', { name: 'DeepSeek', exact: true }).click();
  assert.equal(await field(form, 'API Base URL').inputValue(), 'https://api.deepseek.com');
  await field(form, '显示名称').fill(modelNames.cloud);
  await field(form, '模型 ID').fill('V4.1 Flash');
  await form.getByText(/DeepSeek 模型 ID 不能包含空格/).waitFor();
  assert.ok(await button(form, '保存模型').isDisabled());
  const keyInput = form.locator('input[type=password][aria-label="API Key"]');
  await keyInput.fill(providerKey);
  assert.ok(await button(form, '保存模型').isDisabled());
  await button(form, 'deepseek-flash').click();
  assert.equal(await field(form, '模型 ID').inputValue(), 'deepseek-flash');
  const submitted = page.waitForRequest(req => req.method() === 'POST' && req.url().endsWith(path));
  await button(form, '保存模型').click();
  assert.ok(!(await submitted).postData().includes(providerKey), 'API Key should only be sent in the credential header');
  await form.waitFor({ state: 'hidden' });
  await row(page, modelNames.cloud).getByText('待同步', { exact: true }).waitFor();
  await row(page, modelNames.cloud).getByText('已配置', { exact: true }).waitFor();
  const value = await model(modelNames.cloud);
  assert.equal(value.providerModel, 'openai/deepseek-flash');
  assert.equal(value.cloud, true);
  assert.equal(value.keyConfigured, true);
  return value;
}

let gateway;
let testUser;
let trialPolicy;
let trialRules;
const browser = await openBrowser();
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 930 } });
  page.setDefaultTimeout(30000);
  await signIn(page, '/dlc-settings/admin');
  const local = await addLocal(page);
  const cloud = await addCloud(page);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await row(page, modelNames.cloud).getByText('待同步', { exact: true }).waitFor();
  const saved = await ok(path);
  assert.equal((await json(path, { headers: admin, data: { revision: saved.revision, action: 'sync-model', modelId: cloud.id } })).code, 503);
  const invalid = await json(path, { headers: admin, data: { revision: saved.revision, action: 'model',
    model: { ...cloud, providerModel: 'openai/V4.1 Flash' } } });
  assert.equal(invalid.code, 400);
  assert.match(invalid.msg, /deepseek-flash/);
  const kimiKeyLike = 'ak-fixture-identifier-0123456789';
  const kimiInput = { name: `Kimi 验收 ${label}`, providerModel: `openai/${kimiKeyLike}`,
    baseUrl: 'https://api.moonshot.cn/v1', kind: 'chat', cloud: true, enabled: true, rateLimit: 0 };
  const misplaced = await json(path, { headers: admin, data: { revision: saved.revision, action: 'model', model: kimiInput } });
  assert.equal(misplaced.code, 400);
  assert.match(misplaced.msg, /疑似填入了 API Key/);
  assert.doesNotMatch(JSON.stringify(misplaced), new RegExp(kimiKeyLike));
  const preview = await ok(`${path}/preview`, { data: { purpose: 'requirement', project: 0, cloud: false, inputLength: 32, model: local.id } });
  assert.ok(!preview.models.some(item => item.id === local.id || item.id === cloud.id));
  console.log('PASS: browser adds local and third-party models while offline, requires cloud key, masks secrets and excludes pending routes');

  const registered = new Map();
  const updated = new Map();
  const key = (await readFile(new URL('../.dlc-local/run/gateway-validation-key', import.meta.url), 'utf8')).trim();
  gateway = await listen({ port: gatewayPort, stub: true, key,
    onRegister: value => registered.set(value.model_info.id, value.litellm_params.api_key ? hash(value.litellm_params.api_key) : null),
    onUpdate: (id, data) => updated.set(id, data) });
  await button(row(page, modelNames.local), '同步到网关').click();
  await row(page, modelNames.local).getByText('已启用', { exact: true }).waitFor();
  await button(row(page, modelNames.cloud), '同步到网关').click();
  await row(page, modelNames.cloud).getByText('已启用', { exact: true }).waitFor();
  assert.equal(registered.get(local.connection), null);
  assert.equal(registered.get(cloud.connection), hash(providerKey));

  await button(row(page, modelNames.cloud), '编辑').click();
  const edit = dialog(page, '编辑公网模型');
  const keyInput = edit.locator('input[type=password][aria-label="API Key"]');
  assert.equal(await keyInput.inputValue(), '');
  await button(edit, 'deepseek-v4-pro').click();
  await field(edit, 'API Base URL').fill('https://api.deepseek.com/v1');
  assert.ok(await button(edit, '保存模型').isDisabled());
  await field(edit, 'API Base URL').fill('https://api.deepseek.com');
  await button(edit, '保存模型').click();
  await edit.waitFor({ state: 'hidden' });
  const corrected = await model(modelNames.cloud);
  assert.equal(corrected.connection, cloud.connection);
  assert.equal(corrected.providerModel, 'openai/deepseek-v4-pro');
  assert.deepEqual(updated.get(cloud.connection), { litellm_params: { model: 'openai/deepseek-v4-pro' } });
  await button(row(page, modelNames.cloud), '编辑').click();
  await keyInput.fill(replacementKey);
  await button(edit, '保存模型').click();
  await edit.waitFor({ state: 'hidden' });
  const rotated = await model(modelNames.cloud);
  assert.equal(rotated.id, cloud.id);
  assert.notEqual(rotated.connection, cloud.connection);
  assert.equal(registered.get(rotated.connection), hash(replacementKey));
  await button(row(page, modelNames.cloud), '编辑').click();
  assert.equal(await keyInput.inputValue(), '');
  await edit.getByText('高级设置', { exact: true }).click();
  const inputLimit = edit.getByRole('spinbutton', { name: '输入 Token 上限', exact: true });
  const outputLimit = edit.getByRole('spinbutton', { name: '输出 Token 上限', exact: true });
  assert.equal(await inputLimit.inputValue(), '0');
  assert.equal(await outputLimit.inputValue(), '0');
  await inputLimit.fill('4096');
  await outputLimit.fill('2800');
  await button(edit, '保存模型').click();
  await edit.waitFor({ state: 'hidden' });
  const limited = await model(modelNames.cloud);
  assert.equal(limited.connection, rotated.connection);
  assert.equal(limited.maxInputTokens, 4096);
  assert.equal(limited.maxOutputTokens, 2800);
  console.log('PASS: encrypted pending key survives save, syncs once, can be replaced, and stays unchanged on blank edits');

  await button(row(page, modelNames.local), '测试连接').click();
  await page.getByText(/连接成功 · \d+ ms/).waitFor();
  await button(row(page, modelNames.cloud), '测试连接').click();
  const cloudProbe = page.waitForResponse(response => response.url().endsWith(`${path}/models/${cloud.id}/probe`));
  await button(dialog(page, '测试公网模型'), '开始测试').click();
  assert.equal((await (await cloudProbe).json()).code, 0);
  const kimiState = await ok(path);
  const kimi = (await ok(path, { headers: { ...admin, 'X-Dlc-Provider-Key': providerKey },
    data: { revision: kimiState.revision, action: 'model',
      model: { ...kimiInput, providerModel: `openai/kimi-unknown-${label}` } } })).configuration.models.at(-1);
  const missing = await json(`${path}/models/${kimi.id}/probe`, { headers: admin, method: 'POST' });
  assert.equal(missing.code, 503);
  assert.match(missing.msg, /Kimi 找不到该模型/);
  assert.doesNotMatch(missing.msg, /fixture-private-kimi-detail/);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await button(row(page, kimiInput.name), '编辑').click();
  const kimiForm = dialog(page, '编辑公网模型');
  await field(kimiForm, '模型 ID').fill(kimiKeyLike);
  await kimiForm.getByText(/模型 ID 疑似填入了 API Key/).waitFor();
  assert.ok(await button(kimiForm, '保存模型').isDisabled());
  await button(kimiForm, 'kimi-k3.1-pro').click();
  assert.equal(await kimiForm.locator('input[type=password]').inputValue(), '');
  await button(kimiForm, '保存模型').click();
  await kimiForm.waitFor({ state: 'hidden' });
  const correctedKimi = await model(kimiInput.name);
  assert.equal(correctedKimi.id, kimi.id);
  assert.equal(correctedKimi.connection, kimi.connection);
  assert.deepEqual(updated.get(kimi.connection), { litellm_params: { model: 'openai/kimi-k3.1-pro' } });
  assert.ok((await ok(`${path}/models/${kimi.id}/probe`, { method: 'POST' })).durationMs >= 0);
  console.log('PASS: Kimi rejects credential-shaped IDs, maps sanitized 404 responses, repairs the ID without replacing credentials, and probes with low reasoning effort');
  const vectorCfg = await ok(path);
  const vector = await ok(path, { data: { action: 'model', revision: vectorCfg.revision, model: {
    name: `模型向量 ${label}`, providerModel: 'openai/fixture-embedding', baseUrl: 'http://127.0.0.1:8000/v1', kind: 'embedding',
    cloud: false, enabled: true, contextLimit: 32000, rateLimit: 0
  } } });
  const vectorModel = vector.configuration.models.at(-1);
  assert.ok((await ok(`${path}/models/${vectorModel.id}/probe`, { method: 'POST' })).durationMs >= 0);

  const username = `dlcmodel${label}`;
  const password = `Qa9${randomBytes(6).toString('hex')}`;
  testUser = await ok('/system/user/create', { data: { username, password, nickname: '模型管理验收成员' } });
  const member = await authorize(username, password, tenant);
  assert.equal((await json(path, { headers: member })).code, 403);
  assert.equal((await json(`${path}/models/${cloud.id}/probe`, { headers: member, method: 'POST' })).code, 403);
  console.log('PASS: connectivity checks for local, cloud-confirmed and embedding models, with administrator privileges enforced');

  const { configuration } = await ok(path);
  trialPolicy = configuration.policy;
  trialRules = configuration.rules;
  await configure('policy', { policy: { cloudEnabled: false, cloudTemplateTestEnabled: false } });
  const template = { purpose: 'requirement', name: `模板试跑权限 ${label}`, modelId: cloud.id, enabled: true, prompt: '生成简洁的采购规范。' };
  const trial = { purpose: template.purpose, model: cloud.id, prompt: template.prompt, sample: '采购系统验收样例。', allowCloud: true };
  const blocked = await json(`${path}/test`, { headers: admin, data: trial });
  assert.equal(blocked.code, 409);
  assert.match(blocked.msg, /尚未开放后台公网试跑/);
  assert.equal((await json(`${path}/test`, { headers: member, data: trial })).code, 403);
  await configure('template', { template });
  await button(page, '刷新配置').click();
  await page.getByRole('tab', { name: '生成模板', exact: true }).click();
  await button(row(page, template.name), '试跑').click();
  const trialDialog = dialog(page, '试跑生成');
  await trialDialog.getByText('企业尚未开放后台公网试跑', { exact: true }).waitFor();
  const trialCheckbox = trialDialog.getByRole('checkbox', { name: '允许公网试跑' });
  assert.ok(await trialCheckbox.isDisabled());
  await button(trialDialog, '启用后台公网试跑').click();
  await button(dialog(page, '启用后台公网试跑'), '启用').click();
  const noConsent = { ...trial, allowCloud: false };
  assert.equal((await json(`${path}/test`, { headers: admin, data: noConsent })).code, 409);
  assert.ok(await button(trialDialog, '运行测试').isDisabled());
  await trialDialog.getByText('允许公网试跑', { exact: true }).click();
  assert.ok(await trialCheckbox.isChecked());
  await button(trialDialog, '运行测试').click();
  await trialDialog.getByText(/采购须完成采购单复核/).waitFor();
  const policy = (await ok(path)).configuration.policy;
  assert.equal(policy.cloudEnabled, false);
  assert.equal(policy.cloudTemplateTestEnabled, true);
  await configure('rules', { rules: [{ id: crypto.randomUUID(), name: template.name, purpose: 'requirement', dataScope: 'cloud-ok',
    minimumInput: 0, timeout: 30, enabled: true, models: [cloud.id] }] });
  const routed = await ok(`${path}/test`, { data: { ...trial, model: undefined } });
  assert.equal(routed.model, modelNames.cloud);
  const previewBusiness = await ok(`${path}/preview`, { data: { purpose: 'requirement', project: 1, cloud: true, inputLength: 50 } });
  assert.deepEqual(previewBusiness.models.map(item => item.id), [cloud.id]);
  const withoutCloud = await ok(`${path}/preview`, { data: { purpose: 'requirement', project: 1, cloud: false, inputLength: 50 } });
  assert.deepEqual(withoutCloud.models, []);
  console.log('PASS: admin trials retain their permission and business routes use their own request confirmation');
} finally {
  await browser.close();
  gateway?.close();
  if (trialRules) await configure('rules', { rules: trialRules });
  if (trialPolicy) await configure('policy', { policy: { ...trialPolicy, cloudTemplateTestEnabled: trialPolicy.cloudTemplateTestEnabled ?? false } });
  if (testUser) await ok(`/system/user/delete?id=${testUser}`, { method: 'DELETE' });
}
