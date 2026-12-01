import assert from 'node:assert/strict';
import { randomUUID, randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { inflateRawSync } from 'node:zlib';
import { authorize, call, json, login, openBrowser, signIn, tenantId, web } from './verify-client.mjs';

assert.ok(process.env.DLC_VALIDATION, 'Use the isolated validation instance.');
const tenant = await tenantId();
const headers = await authorize(login.username, login.password, tenant);
const label = randomBytes(4).toString('hex');
const account = { username: 'plan' + label, password: 'Qa9' + randomBytes(6).toString('hex'), nickname: '交付协作人 ' + label };
const admin = '/dlc/ai/admin';
const button = (scope, name) => scope.getByRole('button', { name, exact: true });
const edit = (scope, name, value) => scope.getByLabel(name, { exact: true }).fill(value);
const request = (path, data, actor = headers, method) => json(path, { headers: actor, data, method });

async function ok(path, data, actor = headers, method) {
  const reply = await request(path, data, actor, method);
  assert.equal(reply.code, 0, path + ' ' + reply.msg);
  return reply.data;
}
async function configure(action, data) {
  return (await ok(admin, { revision: (await ok(admin)).revision, action, ...data })).configuration;
}
const createProject = name => ok('/dlc/projects', { name: name + ' ' + label });
const base = id => '/dlc/projects/' + id;
const plan = id => base(id) + '/plan';
async function workspace(id, action, data = {}) {
  const path = base(id) + '/workspace';
  return ok(path, { revision: (await ok(path)).workspace.revision, action, data });
}

function entry(bytes, name) {
  const end = bytes.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  assert.ok(end > 0, 'Expected OOXML archive');
  let offset = bytes.readUInt32LE(end + 16);
  for (let i = 0; i < bytes.readUInt16LE(end + 10); i++) {
    const size = bytes.readUInt16LE(offset + 28);
    if (bytes.toString('utf8', offset + 46, offset + 46 + size) === name) {
      const local = bytes.readUInt32LE(offset + 42);
      const start = local + 30 + bytes.readUInt16LE(local + 26) + bytes.readUInt16LE(local + 28);
      const part = bytes.subarray(start, start + bytes.readUInt32LE(offset + 20));
      return (bytes.readUInt16LE(offset + 10) === 8 ? inflateRawSync(part) : part).toString();
    }
    offset += 46 + size + bytes.readUInt16LE(offset + 30) + bytes.readUInt16LE(offset + 32);
  }
  assert.fail('Missing OOXML part ' + name);
}
async function workbook(path, actor) {
  const response = await call(path, { headers: actor ?? headers });
  assert.match(response.headers.get('content-type'), /spreadsheetml/);
  assert.match(response.headers.get('content-disposition'), /\.xlsx/);
  return Buffer.from(await response.arrayBuffer());
}
async function seedPrd(id) {
  const result = await workspace(id, 'create-requirement', {
    title: '采购验收联调需求', brief: '采购提交、跨团队验收、结果确认。', projectType: '企业应用', industry: '通用', complexity: '标准版'
  });
  const ref = { id: result.workspace.requirements[0].id, number: 1 };
  await workspace(id, 'publish-requirement', { id: ref.id, fields: {
    goal: '完成采购验收并留下可追踪记录。', scope: '提交、验收和结果确认。',
    acceptance: '验收状态可查询。', questions: '待确认跨团队接口人。'
  } });
  return ref;
}
const input = { mode: 'waterfall', goal: '上线跨团队采购验收流程', start: '2026-12-01', deadline: '2026-12-18',
  sources: [], constraints: '第三方接口需要提前确认', answers: [] };

const userId = await ok('/system/user/create', account);
let projectId;
let browser;
try {
  const member = await authorize(account.username, account.password, tenant);
  const { id, name } = await createProject('瀑布计划验收');
  projectId = id;
  const source = await seedPrd(id);
  await workspace(id, 'share', { username: account.username, access: 'viewer' });
  const url = plan(id);
  const empty = await ok(url);
  assert.equal(empty.latestVersion, 0);
  assert.ok(empty.members.some(person => person.id === userId));
  const model = (await configure('model', { model: {
    name: '项目计划验收 ' + label, providerModel: 'openai/fixture-plan-' + label,
    baseUrl: 'http://127.0.0.1:49152/v1', kind: 'chat', cloud: false, enabled: true, rateLimit: 0
  } })).models.at(-1);
  const options = await ok('/dlc/ai/projects/' + id + '/options?purpose=plan');
  const template = options.templates.find(item => item.name === '企业项目计划');
  assert.ok(template);
  const settings = { purpose: 'plan', model: model.id, template: template.id, version: template.version };
  const command = { requestId: randomUUID(), settings, input: { ...input, sources: [source] } };
  const guide = await ok(url + '/guide', command);
  assert.equal(guide.questions[0], '哪一天进行交付验收？');
  command.input.answers = [{ question: guide.questions[0], answer: '12 月 18 日' }];
  const generated = await ok(url + '/generate', command);
  assert.equal(generated.selected.origin, 'ai');
  assert.equal(generated.selected.number, 1);
  assert.equal(generated.selected.provenance.model, model.name);
  assert.equal(generated.selected.document.sources[0].id, source.id);
  assert.equal((await ok(url + '/generate', command)).latestVersion, 1);
  const [task, dependent] = generated.selected.document.tasks;
  assert.equal(task.assignees.length, 2);
  assert.equal(task.requirements[0], source.id + ':1');
  assert.deepEqual(dependent.dependencies, [task.id]);
  assert.equal((await ok(url, undefined, member)).selected, null);
  assert.equal((await ok(base(id) + '/workspace', undefined, member)).workspace.plan, null);
  assert.equal((await request(url + '/versions/1/export', undefined, member)).code, 404);
  assert.equal((await request(url + '/versions/1/publish', {}, member)).code, 403);

  const draftFile = await workbook(url + '/versions/1/export');
  assert.match(entry(draftFile, 'xl/sharedStrings.xml'), /草案/);
  assert.match(entry(draftFile, 'xl/sharedStrings.xml'), /采购验收联调需求 v1\.0/);
  assert.equal((await ok(url + '/versions/1/publish', {})).activeVersion, 1);
  const status = { version: 1, status: '阻塞', expectedStatus: '待开始', requestId: randomUUID() };
  await ok(url + '/tasks/' + task.id + '/status', status, member);
  await ok(url + '/tasks/' + task.id + '/status', status, member);
  const work = { version: 1, hours: 2.5, workDate: '2026-11-01', note: '接口联调验证', requestId: randomUUID() };
  await ok(url + '/tasks/' + task.id + '/hours', work, member);
  await ok(url + '/tasks/' + task.id + '/hours', work, member);
  assert.equal((await request(url + '/tasks/' + task.id + '/status', { ...status, status: '已完成', requestId: randomUUID() }, member)).code, 409);

  const updated = structuredClone(generated.selected.document);
  updated.tasks[0].name = '更新后的采购验收';
  updated.tasks[0].end = '2026-12-02';
  const save = { requestId: randomUUID(), document: updated, basedOn: 1, expectedLatest: 1, note: '验收延长一天' };
  assert.equal((await ok(url + '/versions', save)).selected.number, 2);
  assert.equal((await ok(url + '/versions', save)).selected.number, 2);
  assert.equal((await request(url + '/versions', { ...save, requestId: randomUUID() })).code, 409);
  assert.equal((await ok(url, undefined, member)).selected.number, 1);
  assert.equal((await request(url + '/versions/2/publish', {})).code, 409);
  const active = await ok(url + '/versions/2/publish', { expectedActive: 1 });
  assert.equal(active.activeVersion, 2);
  assert.deepEqual(active.executions.find(item => item.taskId === task.id),
    { taskId: task.id, status: '阻塞', actualHours: 2.5, actualCompletedAt: null });
  const original = await ok(url + '?version=1', undefined, member);
  assert.equal(original.selected.document.tasks[0].name, task.name);
  assert.equal(original.selected.document.tasks[0].end, '2026-12-01');
  const timeline = await ok(url + '/versions/1/tasks/' + task.id + '/timeline', undefined, member);
  assert.equal(timeline.changes.length, 1);
  assert.equal(timeline.hours.length, 1);
  assert.equal((await request(url + '/tasks/' + task.id + '/hours', { ...work, requestId: randomUUID() }, member)).code, 409);
  const historicalFile = await workbook(url + '/versions/1/export', member);
  assert.match(entry(historicalFile, 'xl/sharedStrings.xml'), /接口联调验证/);
  assert.doesNotMatch(entry(historicalFile, 'xl/sharedStrings.xml'), /更新后的采购验收/);
  assert.match(entry(historicalFile, 'xl/worksheets/sheet2.xml'), /r="L2"[^>]*><v>2\.5<\/v>/);

  const cycle = structuredClone(updated);
  cycle.tasks[0].dependencies = [dependent.id];
  const rejected = await ok(url + '/versions', { ...save, requestId: randomUUID(), expectedLatest: 2, document: cycle });
  assert.ok(rejected.issues.some(item => item.severity === 'error'));
  assert.equal((await request(url + '/versions/3/publish', { expectedActive: 2 })).code, 400);
  console.log('PASS: AI guidance and PRD generation, multiple assignees, immutable revisions, permissions, concurrency, execution history, Excel, and dependency checks');

  const legacy = await createProject('存量计划迁移验收');
  const legacyRef = await seedPrd(legacy.id);
  const legacyData = { ...legacyRef, start: input.start, deadline: input.deadline };
  await workspace(legacy.id, 'create-plan', legacyData);
  const before = await workspace(legacy.id, 'publish-plan');
  const migrated = await ok(plan(legacy.id));
  assert.equal(migrated.activeVersion, 1);
  assert.equal(migrated.selected.origin, 'legacy');
  assert.deepEqual(migrated.selected.document.tasks.map(item => item.id), before.workspace.plan.tasks.map(item => item.id));
  assert.deepEqual(migrated.executions.map(item => item.status), before.workspace.plan.tasks.map(item => item.status));
  assert.equal((await ok(plan(legacy.id))).versions.length, 1);
  console.log('PASS: existing published plans migrate once and preserve task IDs and execution status');

  const agile = await createProject('敏捷计划验收');
  const agileUrl = plan(agile.id);
  const agileInput = { ...input, mode: 'agile', goal: '迭代上线采购自助服务', capacity: 8 };
  const agilePlan = await ok(agileUrl + '/generate', { requestId: randomUUID(), input: agileInput, settings });
  assert.equal(agilePlan.selected.document.iterations.length, 1);
  assert.ok(agilePlan.selected.document.tasks.some(item => item.name === '复盘改进' && !item.iteration && !item.start));
  assert.ok(agilePlan.issues.some(item => item.message.includes('超过可用工时')));
  const agileFile = await workbook(agileUrl + '/versions/1/export');
  assert.match(entry(agileFile, 'xl/workbook.xml'), /name="迭代"/);
  assert.match(entry(agileFile, 'xl/sharedStrings.xml'), /待办池/);
  await ok(agileUrl + '/versions/1/publish', {});

  browser = await openBrowser();
  const page = await browser.newPage({ acceptDownloads: true, viewport: { width: 1500, height: 1000 } });
  const planRoute = '/dlc/plan?project=' + id;
  await signIn(page, planRoute);
  if (page.url() !== web + planRoute) await page.goto(web + planRoute, { waitUntil: 'domcontentloaded' });
  page.setDefaultTimeout(30000);
  const gantt = page.getByRole('region', { name: '甘特图', exact: true });
  const bar = gantt.getByRole('button', { name: /甘特任务 更新后的采购验收/ });
  await bar.waitFor();
  await button(page, '版本对比').click();
  const comparison = page.getByRole('dialog', { name: '版本对比' });
  const change = comparison.locator('.plan-diff-task').filter({ has: page.getByText('计划结束', { exact: true }) });
  await change.getByText('更新后的采购验收', { exact: true }).first().waitFor();
  await change.getByText('调整任务', { exact: true }).waitFor();
  await change.getByText('计划结束', { exact: true }).waitFor();
  await button(comparison, '关闭').click();
  await comparison.waitFor({ state: 'hidden' });
  await bar.scrollIntoViewIfNeeded();
  await bar.hover();
  const box = await bar.boundingBox();
  const anchor = box.x + box.width / 2;
  await page.mouse.move(anchor, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(anchor + 84, box.y + box.height / 2, { steps: 8 });
  await page.mouse.up();
  await button(page, '保存新版本').waitFor();
  await edit(page, '版本说明', '浏览器甘特图拖拽验收');
  await button(page, '保存新版本').click();
  await page.getByRole('heading', { name: /交付计划 · v4/ }).waitFor();
  const revised = await ok(url + '?version=4');
  assert.notEqual(revised.selected.document.tasks[0].start, updated.tasks[0].start);
  const event = page.waitForEvent('download');
  await button(page, '导出 Excel').click();
  const file = await event;
  assert.equal(file.suggestedFilename(), name + '-项目计划-v4.xlsx');
  assert.match(entry(await readFile(await file.path()), 'xl/sharedStrings.xml'), /浏览器甘特图拖拽验收/);

  const projects = page.getByRole('combobox', { name: '当前项目', exact: true });
  await projects.press('ArrowDown');
  await projects.fill(agile.name);
  await page.getByRole('option', { name: agile.name, exact: true }).click();
  await page.waitForURL(url => url.searchParams.get('project') === String(agile.id));
  const card = page.getByRole('button', { name: '看板任务 采购验收联调', exact: true });
  const done = page.getByRole('region', { name: '已完成任务', exact: true });
  await card.waitFor();
  await card.dragTo(done);
  await done.getByRole('button', { name: '看板任务 采购验收联调', exact: true }).waitFor();
  await card.click();
  const detail = page.getByRole('dialog', { name: '采购验收联调', exact: true });
  await detail.getByText('待开始 → 已完成', { exact: true }).waitFor();
  await detail.getByLabel('投入小时').fill('1.25');
  await edit(detail, '工时备注', '看板验收工时');
  await button(detail, '登记工时').click();
  await detail.waitFor({ state: 'hidden' });
  await done.getByText('1.25 小时实际投入', { exact: true }).waitFor();
  console.log('PASS: browser Gantt drag, historical comparison, Excel download, agile Kanban drag, and actual-work logging');
} finally {
  if (browser) await browser.close();
  if (projectId) await workspace(projectId, 'share', { username: account.username, access: 'remove' });
  await ok('/system/user/delete?id=' + userId, undefined, headers, 'DELETE');
}
