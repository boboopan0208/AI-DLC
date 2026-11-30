import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { authorize, json, login, openBrowser, signIn, tenantId } from './verify-client.mjs';

assert.ok(process.env.DLC_VALIDATION, 'Use the isolated validation instance.');
const tenant = await tenantId();
const headers = await authorize(login.username, login.password, tenant);
const suffix = randomBytes(4).toString('hex');
const settings = '/dlc/ai/admin';

async function ok(path, data, extraHeaders) {
  const reply = await json(path, { headers: { ...headers, ...extraHeaders }, data });
  assert.equal(reply.code, 0, `${path}: ${reply.msg}`);
  return reply.data;
}

const providers = await ok(`${settings}/providers`);
assert.ok(providers.length >= 17);
for (const id of ['ark', 'tokenhub', 'qianfan', 'moonshot', 'zhipu', 'minimax', 'siliconflow', 'gemini', 'azure', 'bedrock', 'vertex', 'anthropic', 'openrouter']) {
  assert.ok(providers.some(item => item.id === id), id);
}
for (const id of ['ark', 'anthropic', 'vertex']) {
  const provider = providers.find(item => item.id === id);
  const { revision } = await ok(settings);
  const result = await ok(settings, { revision, action: 'model', model: {
    name: `${id} ${suffix}`, kind: 'chat', providerModel: `${provider.adapter}/fixture-${id}-${suffix}`,
    baseUrl: provider.base, cloud: true, enabled: true, uses: ['prototype'], rateLimit: 0
  } }, { 'X-Dlc-Provider-Key': 'fixture-synthetic-key' });
  const configured = result.configuration.models.at(-1);
  assert.equal(configured.pending, false);
  assert.equal(configured.keyConfigured, true);
  assert.doesNotMatch(JSON.stringify(configured), /fixture-synthetic-key/);
  await ok(`${settings}/models/${configured.id}/probe`, {});
}
const { revision } = await ok(settings);
const result = await ok(settings, { revision, action: 'model', model: {
  name: `润色测试 ${suffix}`, kind: 'chat', providerModel: `openai/fixture-polish-${suffix}`,
  baseUrl: 'http://127.0.0.1:49152/v1', cloud: false, enabled: true, rateLimit: 0, uses: ['polish', 'requirement']
} });
const selected = result.configuration.models.at(-1);
assert.deepEqual(selected.uses, ['polish', 'requirement']);
const project = await ok('/dlc/projects', { name: `润色验收 ${suffix}` });
const base = `/dlc/projects/${project.id}/workspace`;
const ai = `/dlc/ai/projects/${project.id}`;
const initial = (await ok(base)).workspace.revision;
const created = await ok(base, { revision: initial, action: 'create-requirement', data: {
  title: '采购服务', brief: '提交 FR-01 申请并保留 7 天记录。', projectType: '企业应用', industry: '通用', complexity: '标准版'
} });
const item = created.workspace.requirements[0];
const options = await ok(`${ai}/options?purpose=polish`);
assert.equal(options.models.find(model => model.id === selected.id)?.recommended, true);
assert.deepEqual(options.documents, []);
const bad = await json(`${ai}/polish`, { headers, data: { model: selected.id, section: 'goal', requirement: item.id, text: ' ' } });
assert.equal(bad.code, 400);
const good = await ok(`${ai}/polish`, { model: selected.id, section: 'goal', requirement: item.id, text: item.draft.goal });
assert.equal(good.text, `润色建议：${item.draft.goal}`);
assert.equal((await ok(base)).workspace.requirements[0].draft.goal, item.draft.goal);

const browser = await openBrowser();
try {
  const page = await browser.newPage();
  await signIn(page, `/dlc/requirements?project=${project.id}&requirement=${item.id}&version=draft`);
  page.setDefaultTimeout(30000);
  const goal = page.getByRole('textbox', { name: '业务目标', exact: true });
  const open = page.getByRole('button', { name: 'AI 润色 业务目标', exact: true });
  await open.click();
  const dialog = page.getByRole('dialog', { name: 'AI 润色 · 业务目标', exact: true });
  await dialog.getByRole('combobox', { name: '使用模型' }).press('ArrowDown');
  await page.getByRole('option').filter({ hasText: selected.name }).click();
  await dialog.getByRole('button', { name: '生成润色建议' }).click();
  await dialog.getByText(good.text, { exact: true }).waitFor();
  assert.equal(await goal.inputValue(), item.draft.goal);
  await dialog.getByRole('button', { name: '采纳到草稿' }).click();
  assert.equal(await goal.inputValue(), good.text);
  await page.getByRole('button', { name: '保存草稿', exact: true }).click();
  await page.getByText('草稿已保存', { exact: true }).waitFor();
  const updated = (await ok(base)).workspace.requirements[0];
  assert.deepEqual(updated.draft, { ...item.draft, goal: good.text });
  assert.deepEqual(updated.versions, []);
  await page.goto(new URL('/dlc-settings/admin', page.url()).href, { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: '添加公网模型', exact: true }).click();
  const add = page.getByRole('dialog', { name: '添加公网模型' });
  await add.getByRole('combobox', { name: '服务商或接入方式' }).fill('Amazon');
  await page.getByRole('option', { name: 'Amazon Bedrock', exact: true }).click();
  await add.getByText('Bedrock API Key', { exact: true }).waitFor();
  assert.match(await add.getByRole('textbox', { name: 'API Base URL' }).inputValue(), /bedrock-runtime/);
} finally { await browser.close(); }

console.log('PASS: provider catalog, credentials, probes, recommended model tags, and explicit single-section polish adoption');
