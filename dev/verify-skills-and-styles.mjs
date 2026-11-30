import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { setTimeout as pause } from 'node:timers/promises';
import { authorize, call, json, login, openBrowser, signIn, tenantId } from './verify-client.mjs';

assert.ok(process.env.DLC_VALIDATION, 'Use the isolated validation instance.');
const tenant = await tenantId();
const headers = await authorize(login.username, login.password, tenant);
const label = randomBytes(4).toString('hex');
const admin = '/dlc/ai/admin';
const skillUrl = `${admin}/skills`;
const button = (scope, name) => scope.getByRole('button', { name, exact: true });

async function ok(path, data, method) {
  const reply = await json(path, { headers, data, method });
  assert.equal(reply.code, 0, `${path}: ${reply.msg}`);
  return reply.data;
}

async function configure(action, data) {
  const { revision } = await ok(admin);
  return (await ok(admin, { revision, action, ...data })).configuration;
}

const model = (await configure('model', { model: {
  name: `样式验收 ${label}`, providerModel: `openai/fixture-styles-${label}`,
  baseUrl: 'http://127.0.0.1:49152/v1', kind: 'chat', cloud: false, enabled: true, rateLimit: 0
} })).models.at(-1);
const templates = {};
for (const purpose of ['requirement', 'prototype', 'plan']) {
  templates[purpose] = (await configure('template', {
    template: { name: `技能与样式 ${purpose} ${label}`, purpose, prompt: '生成采购系统文件。', enabled: true }
  })).templates.at(-1);
}
const project = await ok('/dlc/projects', { name: `技能与样式验收 ${label}` });
const workspace = `/dlc/projects/${project.id}/workspace`;
const versions = `/dlc/projects/${project.id}/artifact-versions`;
const ai = `/dlc/ai/projects/${project.id}`;
const ref = skill => ({ id: skill.id, version: skill.version });
const input = (purpose, selected) => ({ model: model.id, purpose, template: templates[purpose].id, version: templates[purpose].version,
  skills: selected ? [ref(selected)] : [] });
const status = (kind, artifact) => ok(`${versions}?kind=${kind}&artifact=${artifact}`);

async function finish(job, kind) {
  const stop = Date.now() + 45000;
  while (Date.now() < stop) {
    const row = (await status(kind, job.artifactId)).find(item => item.id === job.id);
    if (row?.status === 'failed') assert.fail(row.error);
    if (row?.status === 'succeeded') return row;
    await pause(350);
  }
  assert.fail(`Artifact ${job.id} did not finish`);
}

async function html(row) {
  const reply = await call(`${versions}/${row.id}/file`, { headers });
  assert.match(reply.headers.get('content-type'), /text\/html/);
  return reply.text();
}

const builtIns = await ok(skillUrl);
assert.equal((await json(skillUrl, { headers: { 'tenant-id': tenant } })).code, 401);
for (const name of ['PRD 编写规范', '小程序设计规范', '项目计划拆解']) assert.ok(builtIns.some(item => item.name === name));
const skill1 = await ok(skillUrl, { expectedVersion: 0, name: `采购标准 ${label}`, description: '采购约定', rules: 'fixture-skill-v1',
  examples: '使用示例单号。', modules: ['requirement', 'prototype', 'plan'] });
const skill2 = await ok(skillUrl, { ...skill1, expectedVersion: 1, rules: 'fixture-skill-v2' });
assert.equal(skill2.version, 2);
assert.equal((await json(skillUrl, { headers, data: { ...skill1, expectedVersion: 1 } })).code, 409);
const prdOptions = await ok(`${ai}/options?purpose=requirement`);
assert.deepEqual(prdOptions.skills.filter(item => item.id === skill1.id).map(item => [item.version, item.latest]), [[2, true], [1, false]]);
assert.ok(prdOptions.skills.every(item => !('rules' in item)));

const requirement = await finish(await ok(versions, { kind: 'requirement', request: {
  ...input('requirement', skill1), title: '采购小程序及后台', brief: '采购录入后进入复核。', projectType: '移动应用', industry: '通用', complexity: '标准版'
} }), 'requirement');
assert.deepEqual(requirement.skills, [ref(skill1)]);
assert.match((await ok(`${versions}/${requirement.id}/content`)).goal, /fixture-skill-v1/);
const number = await ok(`${versions}/${requirement.id}/publish`, undefined, 'POST');
assert.equal(number, 1);
const trace = await ok(`${ai}/artifact?kind=requirement&id=${requirement.artifactId}&versionId=${requirement.id}`);
assert.deepEqual(trace.skills, [{ ...ref(skill1), name: skill1.name }]);
const revised = await finish(await ok(versions, { kind: 'requirement', artifactId: requirement.artifactId, feedback: '更新复核规则',
  request: { ...input('requirement', skill2), basePublished: number } }), 'requirement');
assert.equal(revised.basePublished, number);
const revisedContent = await ok(`${versions}/${revised.id}/content`);
assert.match(revisedContent.goal, /fixture-skill-v2/);
assert.match(revisedContent.features, /以修改意见补充复核记录/);

const source = { source: requirement.artifactId, sourceVersion: number };
const mobileStyle = { platform: 'mini-program', preset: 'workflow', palette: 'purple' };
const desktopStyle = { platform: 'desktop', preset: 'dashboard', palette: 'slate' };
const cmd = (name, style) => ({ kind: 'prototype', name, request: { ...input('prototype', skill1), ...source, style } });
const invalid = await json(`${versions}/prototype-pair`, { headers, data: [cmd('无效手机', mobileStyle), cmd('无效电脑', { ...desktopStyle, palette: 'unknown' })] });
assert.equal(invalid.code, 400);
assert.equal((await ok(workspace)).workspace.prototypes.length, 0);
const pair = await ok(`${versions}/prototype-pair`, [cmd('采购 · 小程序', mobileStyle), cmd('采购 · 企业后台', desktopStyle)]);
const [mobile, desktop] = await Promise.all(pair.map(job => finish(job, 'prototype')));
assert.deepEqual(mobile.style, mobileStyle);
assert.deepEqual(desktop.style, desktopStyle);
const firstHtml = await html(mobile);
assert.match(firstHtml, /data-platform="mini-program" data-preset="workflow" data-palette="purple"/);
assert.match(firstHtml, /fixture-skill-v1/);
assert.match(await html(desktop), /data-platform="desktop" data-preset="dashboard" data-palette="slate"/);
const regenerated = await finish(await ok(versions, { kind: 'prototype', artifactId: mobile.artifactId,
  baseId: mobile.id, request: input('prototype', skill1), feedback: '增加重试' }), 'prototype');
assert.deepEqual(regenerated.style, mobileStyle);
assert.equal(await html(mobile), firstHtml);

const browser = await openBrowser();
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 840 } });
  await page.setContent(firstHtml);
  await page.getByRole('heading', { name: '录入采购', exact: true }).waitFor();
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  assert.equal(await page.locator('nav').evaluate(nav => getComputedStyle(nav).position), 'fixed');
  await button(page, '提交复核').click();
  assert.equal(await page.getByRole('heading', { name: '录入采购' }).isVisible(), true);
  await page.getByRole('textbox', { name: '采购说明' }).fill('测试采购');
  await button(page, '提交复核').click();
  await page.getByRole('heading', { name: '采购复核' }).waitFor();
  await button(page, '返回').click();
  await page.getByRole('heading', { name: '录入采购' }).waitFor();
  await page.goto('about:blank');
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.setContent(await html(desktop));
  await page.getByRole('columnheader', { name: '单号' }).waitFor();
  await page.getByRole('searchbox', { name: '筛选记录' }).fill('CG-002');
  assert.equal(await page.getByRole('cell', { name: 'CG-001' }).isVisible(), false);
  assert.equal(await page.getByRole('cell', { name: 'CG-002' }).isVisible(), true);
  await page.getByRole('searchbox', { name: '筛选记录' }).fill('CG-404');
  await page.getByText('暂无匹配记录').waitFor();
  console.log('PASS: isolated mobile and desktop HTML, required fields, navigation, and table filtering');

  await signIn(page, `/dlc/plan?project=${project.id}`);
  page.setDefaultTimeout(30000);
  const dates = { start: '2026-11-30', deadline: '2026-12-10' };
  const plan = await ok(`${ai}/generate`, { ...input('plan', skill1), ...source, ...dates });
  await ok(workspace, { action: 'create-plan', revision: (await ok(workspace)).workspace.revision,
    data: { id: requirement.artifactId, number, ...dates, generation: plan.id } });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await button(page, '重新生成计划').click();
  const dialog = page.getByRole('dialog', { name: '基于 v1 生成计划' });
  await button(dialog, '下一步').click();
  await dialog.getByRole('combobox', { name: '生成模板' }).press('ArrowDown');
  await page.getByRole('option', { name: `${templates.plan.name} · v1`, exact: true }).click();
  await dialog.getByText(`${skill1.name} · v1`, { exact: true }).waitFor();
  await button(dialog, '改用最新版').click();
  await dialog.getByText(`${skill2.name} · v2（最新）`, { exact: true }).waitFor();
  await dialog.getByRole('combobox', { name: '使用模型' }).press('ArrowDown');
  await page.getByRole('option', { name: `${model.name} · 内网`, exact: true }).click();
  await button(dialog, '生成并预览计划').click();
  await page.getByRole('region', { name: '甘特图' }).getByRole('button', { name: /^甘特任务 采购验收联调 fixture-skill-v2/ }).waitFor();
  const planned = await ok(`/dlc/projects/${project.id}/plan?version=2`);
  assert.deepEqual(planned.selected.provenance.skills, [{ ...ref(skill2), name: skill2.name }]);
  assert.equal((await ok(`${ai}/artifact?kind=plan&id=plan`)).skills[0].version, 2);
  console.log('PASS: skill versions reach PRD, prototype, and plan generation; plan regeneration can upgrade a pinned skill');

  await page.close();
  const adminPage = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await signIn(adminPage, '/dlc-settings/admin');
  await adminPage.getByRole('tab', { name: '技能库（SkillHub）' }).click();
  await button(adminPage, '新建技能').click();
  const editor = adminPage.getByRole('dialog', { name: '新建技能' });
  await editor.locator('input[type=file]').setInputFiles({ name: 'SKILL.md', mimeType: 'text/markdown',
    buffer: Buffer.from(`---\nname: 导入验收 ${label}\ndescription: 版本检查\n---\n逐项检查交付文件。\n`) });
  await editor.getByRole('combobox', { name: '适用模块' }).press('ArrowDown');
  await adminPage.getByRole('option', { name: '交互原型', exact: true }).click();
  await button(editor, '发布技能').click();
  await adminPage.getByText(`导入验收 ${label}`, { exact: true }).waitFor();
} finally { await browser.close(); }

await ok(`${skillUrl}/${skill1.id}/status`, { version: 2, enabled: false });
assert.ok((await ok(`${ai}/options?purpose=prototype`)).skills.every(item => item.id !== skill1.id));
assert.equal((await json(versions, { headers, data: cmd('停用技能拦截', mobileStyle) })).code, 409);
assert.equal(await html(mobile), firstHtml);
console.log('PASS: versioned skill publication and Markdown import, workflow references and reuse, separate mobile and desktop HTML, filtering and interaction');
