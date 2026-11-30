import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { authorize, call, json, login, openBrowser, signIn, state, tenantId } from './verify-client.mjs';

const checkpoint = new URL('verified-workspace.json', state);
const goal = '让所有采购申请在一个页面完成提交、审批和留痕。';
const firstGoal = '采购申请由审批人确认后形成留痕。';
const newGoal = '采购申请由分管负责人确认后形成留痕。';
const requirement = '采购审批需求';
const prototype = '采购流程原型';
const task = '联调审批通知';
const sourceFile = '会议纪要.txt';
const button = (scope, name) => scope.getByRole('button', { name, exact: true });
const heading = (scope, name) => scope.getByRole('heading', { name, exact: true });
const dialog = (page, name) => page.getByRole('dialog', { name, exact: true });
const input = (scope, name) => scope.getByLabel(name, { exact: true });
const path = id => `/dlc/projects/${id}/workspace`;

async function selectSimulation(page, form) {
  const template = form.getByRole('combobox', { name: '生成模板', exact: true });
  await template.press('ArrowDown');
  await page.getByRole('option', { name: '模拟生成', exact: true }).click();
}

function valid(response, operation) {
  assert.equal(response.code, 0, `${operation}: ${response.msg ?? response.status}`);
  return response.data;
}

async function edit(page, name, value) {
  await input(page, name).fill(value);
}

async function move(page, name) {
  await page.getByRole('navigation', { name: '项目模块' }).getByRole('link', { name, exact: true }).click();
  await heading(page, name).waitFor();
}

async function addProject(page, name) {
  await button(page, '新建项目').click();
  const create = dialog(page, '新建项目');
  await edit(create, '项目名称', name);
  await edit(create, '项目说明', '展示从采购需求到原型和计划的完整流程。');
  await button(create, '创建项目').click();
  await create.waitFor({ state: 'hidden' });
  await heading(page, name).waitFor();
  await page.waitForURL(url => url.searchParams.has('project'));
  return Number(new URL(page.url()).searchParams.get('project'));
}

async function checkMenus(page, headers) {
  const permission = valid(await json('/system/auth/get-permission-info', { headers }), 'Load platform menus');
  const hidden = ['/member', '/mall', '/crm', '/erp', '/pay', '/report', '/wms', '/mes', '/pms', '/oa', '/hrm', '/fms', '/iot', '/im', '/mp', '/cms'];
  for (const item of hidden) assert.equal(permission.menus.find(menu => menu.path === item)?.visible, false, item);
  for (const item of ['/system', '/infra']) assert.equal(permission.menus.find(menu => menu.path === item)?.visible, true, item);
  await page.getByRole('menuitem', { name: '系统管理', exact: true }).waitFor();
  await page.getByRole('menuitem', { name: /会员中心|MALL|CRM|ERP/ }).first().waitFor({ state: 'hidden' });
}

async function checkDownload(page, name, expectedName, value) {
  const expected = page.waitForEvent('download');
  await button(page, name).click();
  const downloaded = await expected;
  assert.equal(downloaded.suggestedFilename(), expectedName);
  const body = await readFile(await downloaded.path());
  assert.ok(body.includes(Buffer.from(value)), `Download text missing from ${expectedName}`);
  if (expectedName.endsWith('.docx')) {
    assert.equal(body.readUInt32LE(0), 0x04034b50);
    assert.ok(body.includes(Buffer.from('word/document.xml')));
  }
}

async function publishRequirement(page, version) {
  await button(page, '确认定版').click();
  await button(dialog(page, '确认需求版本'), '确认定版').click();
  await button(page, `v${version}.0`).waitFor();
}

async function publishPlan(page) {
  await button(page, '发布计划').click();
  await button(dialog(page, '发布计划'), '确认发布').click();
  await page.getByText('已发布', { exact: true }).waitFor();
}

async function browseFlow(page, headers) {
  await signIn(page, '/dlc/projects');
  await heading(page, '项目概览').waitFor();
  await checkMenus(page, headers);
  const name = `采购审批流程 · 验收样例 ${Date.now()}`;
  const id = await addProject(page, name);
  assert.ok(id > 0);
  console.log('PASS: overview, project creation, and platform sidebar');

  await move(page, '原型管理');
  assert.ok(await button(page, '生成原型').isDisabled());
  await move(page, '需求管理');
  await button(page, '新建需求').click();
  const create = dialog(page, '新建需求');
  await edit(create, '需求标题', requirement);
  await create.locator('input[type=file]').setInputFiles({ name: sourceFile, mimeType: 'text/plain', buffer: Buffer.from(goal) });
  await selectSimulation(page, create);
  await button(create, '模拟生成草稿').click();
  await create.waitFor({ state: 'hidden' });
  assert.equal(await input(page, '业务目标').inputValue(), goal);
  await checkDownload(page, `下载素材 · ${sourceFile}`, sourceFile, goal);
  await button(page, '模拟改写 业务目标').click();
  const rewrite = dialog(page, '改写建议');
  assert.match(await input(rewrite, '改写建议').inputValue(), /可衡量的结果/);
  await button(rewrite, '应用到草稿').click();
  await edit(page, '业务目标', firstGoal);
  await button(page, '保存草稿').click();
  await page.getByText('草稿已保存', { exact: true }).waitFor();
  await page.reload({ waitUntil: 'domcontentloaded' });
  assert.equal(await input(page, '业务目标').inputValue(), firstGoal);
  await publishRequirement(page, 1);
  assert.equal(await input(page, '业务目标').count(), 0, 'Published version is locked');
  await checkDownload(page, '导出 Word', `${requirement}-v1.0.docx`, firstGoal);
  console.log('PASS: uploads, simulated requirements, saved draft, version lock, and Word export');

  await button(page, '从此版本生成原型').click();
  await heading(page, '原型管理').waitFor();
  const createPrototype = dialog(page, '生成原型');
  await edit(createPrototype, '原型名称', prototype);
  await selectSimulation(page, createPrototype);
  await button(createPrototype, '模拟生成原型').click();
  const opened = page.waitForEvent('popup');
  await button(page, '新页签预览').click();
  const tab = await opened;
  const preview = tab.frameLocator('iframe');
  await heading(preview, '提交申请').waitFor();
  await edit(preview, '申请事项', '采购显示器');
  await button(preview, '提交申请').click();
  await heading(preview, '处理审批').waitFor();
  await button(preview, '同意审批').click();
  await heading(preview, '查看结果').waitFor();
  await button(preview, '返回申请').click();
  await heading(preview, '提交申请').waitFor();
  await tab.close();
  console.log('PASS: legacy simulation remains available as an interactive HTML preview in a separate tab');

  await move(page, '项目计划管理');
  await button(page, '新建计划').click();
  const plan = dialog(page, '新建计划');
  await input(plan, '关联需求版本').press('ArrowDown');
  await page.getByRole('option', { name: requirement + ' · v1.0', exact: true }).click();
  await button(plan, '下一步').click();
  await selectSimulation(page, plan);
  await edit(plan, '项目开始日期', '2026-11-28');
  await edit(plan, '目标交付日', '2026-12-18');
  await button(plan, '模拟生成计划').click();
  await page.getByRole('region', { name: '甘特图' }).getByText('任务与里程碑').waitFor();
  await page.getByText('列表', { exact: true }).click();
  await button(page, '新增任务').click();
  const addTask = dialog(page, '新增任务');
  await edit(addTask, '任务名称', task);
  await edit(addTask, '阶段', '联调');
  await edit(addTask, '里程碑', '研发交付');
  await edit(addTask, '计划结束日期', '2026-12-04');
  await edit(addTask, '预估工时', '2.25');
  await input(addTask, '预估工时').press('Tab');
  await button(addTask, '保存任务').click();
  await page.getByRole('cell', { name: task, exact: true }).waitFor();
  await page.getByRole('row').filter({ hasText: task }).getByText('2.25 / 0 小时', { exact: true }).waitFor();
  await button(page, '保存新版本').click();
  await publishPlan(page);
  await button(page, `查看任务 ${task}`).click();
  const taskDetail = dialog(page, task);
  await input(taskDetail, '更新任务状态').press('ArrowDown');
  await page.getByRole('option', { name: '已完成', exact: true }).click();
  await taskDetail.getByText('待开始 → 已完成', { exact: true }).waitFor();
  await taskDetail.getByRole('button', { name: /Close this dialog|关闭此对话框/i }).click();
  await page.getByRole('progressbar').waitFor();
  await page.waitForFunction(() => document.querySelector('[role=progressbar]')?.getAttribute('aria-valuenow') === '20');
  console.log('PASS: plan generation, milestones, task dates and status, and publication');

  await page.getByRole('link', { name: `${requirement} · v1.0`, exact: true }).click();
  await heading(page, '需求管理').waitFor();
  await page.getByText(firstGoal, { exact: true }).waitFor();
  await button(page, '创建修订草稿').click();
  await edit(page, '业务目标', newGoal);
  await publishRequirement(page, 2);
  await button(page, 'v1.0').click();
  await page.getByText(firstGoal, { exact: true }).waitFor();
  await move(page, '原型管理');
  await page.getByText('来源需求的当前定稿已变更。可用当前定稿另建原型。').waitFor();
  await move(page, '项目计划管理');
  await page.getByText('来源需求已有新版本。请核对计划是否需要调整。').waitFor();
  await button(page, '更新来源版本').click();
  await page.getByRole('link', { name: `${requirement} · v2.0`, exact: true }).waitFor();
  await button(page, '保存新版本').click();
  await publishPlan(page);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: new RegExp('甘特任务 ' + task) }).waitFor();
  await page.getByText('已发布', { exact: true }).waitFor();
  await move(page, '项目概览');
  await heading(page, name).waitFor();
  await page.getByRole('link', { name: /计划进度 20%/ }).waitFor();
  console.log('PASS: historical source is immutable, staleness is flagged, plan can be re-linked, and overview stays in sync');
  return { id, name };
}

async function accessChecks(browser, page, headers, tenant, id) {
  assert.equal((await json(path(id), { headers: { 'tenant-id': tenant } })).code, 401);
  const read = async actor => valid(await json(path(id), { headers: actor }), 'Load project');
  const change = async (actor, revision, action, data = {}) => json(path(id), { headers: actor, data: { revision, action, data } });
  const created = await read(headers);
  const revision = created.workspace.revision;
  assert.equal((await change(headers, revision - 1, 'publish-plan')).code, 409);
  assert.equal((await change(headers, revision, 'create-prototype', { id: 'REQ-001', number: 99, name: 'Invalid source' })).code, 400);

  const username = `dlc${randomBytes(5).toString('hex')}`;
  const password = `Qa9${randomBytes(6).toString('hex')}`;
  const account = valid(await json('/system/user/create', {
    headers, data: { username, password, nickname: '研发验收成员' },
  }), 'Create temporary member');
  let shared = false;
  try {
    const accountHeaders = await authorize(username, password, tenant);
    assert.equal((await json(path(id), { headers: accountHeaders })).code, 404);
    const fileId = created.workspace.requirements[0].attachment.id;
    const fileHttpPath = `/dlc/projects/${id}/attachments/${fileId}`;
    assert.equal((await json(fileHttpPath, { headers: accountHeaders })).code, 404);

    await button(page, '共享项目').click();
    const share = dialog(page, '共享项目');
    await edit(share, '企业账号登录名', username);
    await button(share, '保存共享设置').click();
    await share.getByRole('cell', { name: username, exact: true }).waitFor();
    shared = true;
    const viewer = await read(accountHeaders);
    assert.equal(viewer.access, 'viewer');
    assert.equal((await change(accountHeaders, viewer.workspace.revision, 'publish-plan')).code, 403);
    assert.equal(await (await call(fileHttpPath, { headers: accountHeaders })).text(), goal);
    const viewerPage = await browser.newPage();
    try {
      await signIn(viewerPage, `/dlc/requirements?project=${id}`, { username, password });
      await heading(viewerPage, requirement).waitFor();
      assert.equal(await button(viewerPage, '新建需求').count(), 0);
      assert.equal(await button(viewerPage, '创建修订草稿').count(), 0);
    } finally {
      await viewerPage.close();
    }

    const editor = valid(await change(headers, viewer.workspace.revision, 'share', { username, access: 'editor' }), 'Grant edit access');
    assert.equal((await change(accountHeaders, editor.workspace.revision, 'publish-plan')).code, 409);
    const planPath = `/dlc/projects/${id}/plan`;
    const active = valid(await json(planPath, { headers }), 'Load current plan').activeVersion;
    const forbidden = await json(`${planPath}/versions/${active}/publish`, { headers: accountHeaders, data: { expectedActive: active } });
    assert.equal(forbidden.code, 403);
    const added = valid(await change(accountHeaders, editor.workspace.revision, 'create-requirement', {
      title: '共享权限验收', brief: '验证编辑者可创建草稿。', projectType: '企业应用', industry: '通用', complexity: '简版',
    }), 'Editor adds a draft');
    assert.equal(added.workspace.requirements[0].draft.goal, '验证编辑者可创建草稿。');
  } finally {
    if (shared) {
      const current = await read(headers);
      valid(await change(headers, current.workspace.revision, 'share', { username, access: 'remove' }), 'Revoke share');
    }
    valid(await json(`/system/user/delete?id=${account}`, { headers, method: 'DELETE' }), 'Remove temporary member');
  }
  console.log('PASS: anonymous and unshared access denied, shared view/edit permissions enforced, stale writes and invalid sources rejected');
}

async function verifyStored(headers, record) {
  const view = valid(await json(path(record.id), { headers }), 'Load saved workspace');
  const { requirements, prototypes, plan } = view.workspace;
  const req = requirements.find(item => item.title === requirement);
  assert.deepEqual(req.versions.map(item => item.fields.goal), [newGoal, firstGoal]);
  assert.equal(prototypes.find(item => item.name === prototype).pages[2].name, '查看结果');
  assert.equal(prototypes[0].source.number, 1);
  assert.equal(plan.source.number, 2);
  assert.equal(plan.deadline, '2026-12-18');
  assert.ok(plan.publishedAt);
  assert.equal(plan.tasks.find(item => item.name === task).status, '已完成');
}

async function main() {
  const tenant = await tenantId();
  const headers = await authorize(login.username, login.password, tenant);
  if (process.argv[2] === 'after-restart') {
    const record = JSON.parse(await readFile(checkpoint, 'utf8'));
    await verifyStored(headers, record);
    console.log(`PASS: project #${record.id} and its artifacts survived the service restart`);
    return;
  }
  const browser = await openBrowser();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  try {
    const record = await browseFlow(page, headers);
    await page.screenshot({ path: fileURLToPath(new URL('workspace-preview.png', state)), fullPage: true });
    await accessChecks(browser, page, headers, tenant, record.id);
    await verifyStored(headers, record);
    await writeFile(checkpoint, JSON.stringify(record));
    console.log(`PASS: browser and API verified project #${record.id}`);
  } catch (error) {
    await page.screenshot({ path: fileURLToPath(new URL('workspace-failure.png', state)), timeout: 10000 }).catch(() => {});
    throw error;
  } finally {
    await browser.close();
  }
}

try {
  await main();
} catch (error) {
  console.error(String(error.stack || error).replaceAll(login.password, '[redacted]'));
  process.exitCode = 1;
}
