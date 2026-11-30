import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { authorize, json, login, openBrowser, signIn, tenantId } from './verify-client.mjs';

assert.ok(process.env.DLC_VALIDATION, 'Use -Validation for the dashboard acceptance test.');
const tenant = await tenantId();
const admin = await authorize(login.username, login.password, tenant);
const dashboard = '/dlc/projects/dashboard';
const settings = '/dlc/ai/admin';
const primary = ['home', 'delivery', 'knowledge', 'sales', 'operations', 'company', 'system', 'infrastructure', 'workflow'];
const labels = { home: '首页', delivery: '研发交付', knowledge: '知识库', sales: '售前拓展', operations: '运维服务',
  company: '企业配置', system: '系统管理', infrastructure: '基础设施', workflow: '工作流程' };
const temporary = [];
const suffix = randomBytes(4).toString('hex');
const title = '项目总览';

async function api(headers, path, data, method) {
  const reply = await json(path, { headers, data, method });
  assert.equal(reply.code, 0, `${path}: ${reply.msg ?? reply.status}`);
  return reply.data;
}

async function createAccount(prefix) {
  const username = prefix + suffix;
  const password = `Qa9${randomBytes(6).toString('hex')}`;
  const id = await api(admin, '/system/user/create', { username, password, nickname: '首页权限验收' });
  temporary.push(id);
  return { id, username, password, headers: await authorize(username, password, tenant) };
}

function createProject(headers, name) {
  return api(headers, '/dlc/projects', { name: `${name} ${suffix}`, description: '首页角色验收资料' });
}

async function change(headers, project, action, data = {}) {
  const endpoint = `/dlc/projects/${project.id}/workspace`;
  const view = await api(headers, endpoint);
  return (await api(headers, endpoint, { action, data, revision: view.workspace.revision })).workspace;
}

async function populate(headers, project, releasePlan) {
  let state = await change(headers, project, 'create-requirement', {
    title: `测试采购需求 ${project.id}`, brief: '归档采购申请和审批结果。', projectType: '企业应用', industry: '通用', complexity: '标准版'
  });
  const { id, draft } = state.requirements[0];
  await change(headers, project, 'publish-requirement', { id, fields: draft });
  await change(headers, project, 'start-revision', { id });
  await change(headers, project, 'create-prototype', { id, number: 1, name: '验收原型' });
  const date = days => new Date(Date.now() + days * 86400000).toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' });
  state = await change(headers, project, 'create-plan', { id, number: 1, start: date(2), deadline: date(25) });
  if (releasePlan) {
    await change(headers, project, 'save-task', { ...state.plan.tasks.at(-1), status: '已完成' });
    await change(headers, project, 'publish-plan');
  }
}

const row = (page, project) => page.getByRole('row').filter({ has: page.getByRole('link', { name: project.name, exact: true }) });
const link = (target, name) => target.getByRole('link', { name, exact: true });

async function dashboardMenu(page) {
  const items = page.locator('.el-menu[role=menubar]').first().locator(':scope > li');
  return items.evaluateAll((nodes, menuLabels) => nodes.map(node => (node.querySelector(':scope > .el-sub-menu__title') ?? node).textContent.trim())
    .filter(name => Object.values(menuLabels).includes(name)), labels);
}

async function expectMenu(page, order) {
  await page.getByRole('menuitem', { name: '工作流程', exact: true }).waitFor();
  assert.deepEqual(await dashboardMenu(page), order.map(key => labels[key]));
}

let original;
let browser;
try {
  const [mixed, unrelated] = await Promise.all([createAccount('dlcmix'), createAccount('dlcout')]);
  assert.equal((await json(dashboard, { headers: { 'tenant-id': tenant } })).code, 401);
  assert.equal((await json(settings, { headers: mixed.headers })).code, 403);
  assert.deepEqual((await api(unrelated.headers, dashboard)).totals, { projects: 0, confirmed: 0, prototypes: 0, tasks: 0, completed: 0 });

  const owned = await createProject(mixed.headers, '成员负责项目');
  const editable = await createProject(admin, '共享编辑项目');
  const viewable = await createProject(admin, '共享查看项目');
  const privateProject = await createProject(unrelated.headers, '其他成员私有项目');
  const initialEnterprise = await api(admin, dashboard);
  assert.equal(initialEnterprise.enterprise, true);
  assert.ok(!JSON.stringify(initialEnterprise.projects).includes(privateProject.name));
  assert.ok(initialEnterprise.totals.projects >= initialEnterprise.projects.length + 2);
  assert.equal((await json(`/dlc/projects/${privateProject.id}/workspace`, { headers: admin })).code, 404);

  await populate(mixed.headers, owned, false);
  await populate(admin, editable, false);
  await populate(admin, viewable, true);
  await change(admin, editable, 'share', { username: mixed.username, access: 'editor' });
  await change(admin, viewable, 'share', { username: mixed.username, access: 'viewer' });

  const mixedView = await api(mixed.headers, dashboard);
  assert.equal(mixedView.enterprise, false);
  assert.deepEqual(mixedView.projects.map(item => [item.id, item.access]), [[owned.id, 'owner'], [editable.id, 'editor'], [viewable.id, 'viewer']]);
  assert.deepEqual(mixedView.totals, { projects: 3, confirmed: 3, prototypes: 3, tasks: 12, completed: 1 });
  const viewerCard = mixedView.projects.find(item => item.id === viewable.id);
  assert.equal(viewerCard.drafts, 0);
  assert.equal(viewerCard.milestone, '需求评审');
  assert.ok(viewerCard.published);
  assert.ok(mixedView.projects.slice(0, 2).every(item => item.drafts === 1 && !item.published));
  console.log('PASS: tenant aggregates, role-scoped rows, viewer draft masking, milestone and task totals');

  original = await api(admin, settings);
  assert.deepEqual([...original.configuration.brand.navigationOrder].sort(), [...primary].sort());
  const defaults = await api(admin, settings, { action: 'brand', revision: original.revision,
    brand: { ...original.configuration.brand, navigationOrder: primary } });
  const invalid = await json(settings, { headers: admin, data: { action: 'brand', revision: defaults.revision,
    brand: { ...defaults.configuration.brand, navigationOrder: ['home', 'home', 'company', 'system', 'infrastructure', 'workflow'] } } });
  assert.equal(invalid.code, 400);
  browser = await openBrowser();
  const adminPage = await browser.newPage({ viewport: { width: 1440, height: 930 } });
  await signIn(adminPage, '/dlc-settings/admin');
  await adminPage.getByRole('tab', { name: '品牌与导航' }).click();
  await expectMenu(adminPage, primary);
  const roots = adminPage.getByRole('region', { name: '侧栏一级导航' }).getByRole('listitem');
  assert.equal(await roots.count(), primary.length);
  assert.deepEqual((await roots.allInnerTexts()).map(text => text.split('\n')[0]), primary.map(key => labels[key]));
  const transfer = await adminPage.evaluateHandle(() => new DataTransfer());
  await roots.first().dispatchEvent('dragstart', { dataTransfer: transfer });
  await roots.last().dispatchEvent('dragover', { dataTransfer: transfer });
  await roots.last().dispatchEvent('drop', { dataTransfer: transfer });
  await transfer.dispose();
  assert.match(await roots.last().innerText(), /^首页/);
  await expectMenu(adminPage, primary);
  await adminPage.getByRole('button', { name: '发布品牌设置', exact: true }).click();
  await adminPage.getByText('配置已保存', { exact: true }).waitFor();
  const moved = [...primary.slice(1), 'home'];
  await expectMenu(adminPage, moved);
  const persisted = await api(admin, settings);
  assert.deepEqual(persisted.configuration.brand.navigationOrder, moved);
  const { navigationOrder, ...legacy } = persisted.configuration.brand;
  assert.deepEqual((await api(admin, settings, { action: 'brand', revision: persisted.revision, brand: legacy })).configuration.brand.navigationOrder, navigationOrder);
  await adminPage.reload({ waitUntil: 'domcontentloaded' });
  await adminPage.getByRole('heading', { name: '企业 AI 与品牌配置' }).waitFor();
  await expectMenu(adminPage, moved);
  console.log('PASS: top-level entries reorder in preview, publish, persist, and survive legacy configuration writes');

  const page = await browser.newPage({ viewport: { width: 1440, height: 930 } });
  await signIn(page, '/', mixed);
  await page.getByRole('heading', { name: title, exact: true }).waitFor();
  assert.equal(new URL(page.url()).pathname, '/index');
  await row(page, owned).getByRole('link', { name: '1 项待定版' }).waitFor();
  await link(row(page, owned), '计划待发布').waitFor();
  await link(row(page, editable), '1 项草稿待编辑').waitFor();
  await link(row(page, viewable), '查看交付进度').waitFor();
  assert.equal(await link(row(page, viewable), '编辑需求').count(), 0);
  assert.equal(await page.getByRole('menuitem', { name: '企业配置', exact: true }).count(), 0);
  assert.deepEqual(await dashboardMenu(page), ['研发交付', '知识库', '售前拓展', '运维服务', '首页']);
  await page.getByText('共享给我的', { exact: true }).click();
  await row(page, owned).waitFor({ state: 'hidden' });
  await row(page, viewable).waitFor();
  await link(row(page, viewable), viewable.name).click();
  await page.getByRole('heading', { name: viewable.name, exact: true }).waitFor();
  assert.equal(new URL(page.url()).searchParams.get('project'), String(viewable.id));
  console.log('PASS: role-aware homepage, filters, default sign-in and project drill-down');

  const deep = await browser.newPage();
  const deepLink = `/dlc/requirements?project=${viewable.id}&requirement=REQ-001&version=1`;
  await signIn(deep, deepLink, mixed);
  await deep.getByRole('heading', { name: `测试采购需求 ${viewable.id}`, exact: true }).waitFor();
  assert.equal(new URL(deep.url()).pathname, '/dlc/requirements');
  assert.equal(new URL(deep.url()).searchParams.get('project'), String(viewable.id));
  assert.equal(new URL(deep.url()).searchParams.get('version'), '1');
  console.log('PASS: login preserves the original project deep link and version');
} finally {
  await browser?.close();
  if (original) {
    const current = await api(admin, settings);
    await api(admin, settings, { action: 'brand', revision: current.revision, brand: original.configuration.brand });
  }
  for (const id of temporary) await api(admin, `/system/user/delete?id=${id}`, undefined, 'DELETE');
}
