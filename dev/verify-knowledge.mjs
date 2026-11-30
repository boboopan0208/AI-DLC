import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { authorize, json, login, openBrowser, signIn, tenantId } from './verify-client.mjs';

assert.ok(process.env.DLC_VALIDATION, 'Use the isolated validation instance.');
const tenant = await tenantId();
const admin = await authorize(login.username, login.password, tenant);
const token = randomBytes(5).toString('hex');
const account = { username: `knowledge${token}`, password: `Qa!9${token}` };
async function ok(route, headers = admin, data, body, method) {
  const result = await json(route, { headers, data, body, method });
  assert.equal(result.code, 0, `${route}: ${result.msg ?? result.status}`);
  return result.data;
}
const user = await ok('/system/user/create', admin, { ...account, nickname: '知识问答验收' });
let browser;
try {
  const reader = await authorize(account.username, account.password, tenant);
  const source = await ok('/dlc/projects', admin, { name: `资料来源 ${token}`, description: '验收' });
  const target = await ok('/dlc/projects', reader, { name: `接收授权 ${token}`, description: '验收' });
  const form = new FormData();
  form.append('file', new Blob([`巡检标识 ${token}。每月周五安排验收巡检。`]), '巡检说明.txt');
  const path = `/dlc/ai/projects/${source.id}/knowledge`;
  const uploaded = await ok(`/dlc/projects/${source.id}/attachments`, admin, undefined, form);
  const doc = await ok(path, admin, { attachment: uploaded.id });
  const remote = (await ok('/dlc/ai/knowledge/options')).remote;
  if (remote && process.env.DLC_TEST_WEKNORA) {
    const reply = await json(`${path}/${doc.id}/weknora`, { headers: admin, method: 'POST' });
    assert.equal(reply.code, 0, reply.msg);
  }
  const question = (headers, changes = {}) => ok('/dlc/ai/knowledge/answer', headers, { text: token, allowCloud: false, enterprise: false, ...changes });
  const hasCitation = result => result.citations.some(item => item.documentId === doc.id);
  const initial = await question(admin, { project: source.id });
  assert.ok(hasCitation(initial));
  if (remote && process.env.DLC_TEST_WEKNORA) {
    assert.ok(initial.citations.some(item => item.documentId === doc.id && item.location === '第 2 页' && item.excerpt.includes('WeKnora')));
    assert.ok(!initial.citations.some(item => item.excerpt.includes('不应进入答复')));
  }
  assert.ok(!hasCitation(await question(reader)));
  assert.ok(!hasCitation(await question(admin, { from: '2100-01-01' })));
  await ok(`${path}/${doc.id}/grants`, admin, { targetProject: target.id, enabled: true });
  assert.ok(hasCitation(await question(reader, { project: target.id })));
  await ok(`${path}/${doc.id}/grants`, admin, { targetProject: target.id, enabled: false });
  assert.ok(!hasCitation(await question(reader, { project: target.id })));
  await ok(`${path}/${doc.id}/enterprise`, admin, { shared: true });
  assert.ok(hasCitation(await question(reader, { enterprise: true })));
  assert.ok((await ok('/dlc/ai/knowledge/enterprise', reader)).some(item => item.id === doc.id));
  await ok(`${path}/${doc.id}/enterprise`, admin, { shared: false });
  assert.ok(!hasCitation(await question(reader)));
  assert.equal((await json('/dlc/ai/knowledge/answer', { headers: reader, data: { text: token, project: source.id, allowCloud: false, enterprise: false } })).code, 404);

  browser = await openBrowser();
  const page = await browser.newPage();
  await signIn(page, '/dlc/knowledge?project=' + source.id);
  assert.equal(new URL(page.url()).pathname, '/dlc-knowledge/library');
  await page.getByText('巡检说明.txt', { exact: true }).waitFor();
  await page.goto(new URL('/index', page.url()).href, { waitUntil: 'domcontentloaded' });
  assert.equal(await page.getByRole('textbox', { name: '你的问题' }).count(), 0);
  await page.getByRole('button', { name: '打开知识助手' }).click();
  const pane = page.getByRole('dialog', { name: '知识助手' });
  await pane.getByRole('textbox', { name: '输入问题' }).fill(token);
  await pane.getByRole('button', { name: '发送', exact: true }).click();
  const cloud = page.getByRole('button', { name: '确认并继续', exact: true });
  await Promise.race([cloud.waitFor(), pane.locator('summary').first().waitFor()]);
  if (await cloud.isVisible()) await cloud.click();
  await page.locator('summary').filter({ hasText: '巡检说明.txt' }).first().waitFor();
  console.log('PASS: global knowledge scopes, date filters, grant and enterprise permissions, legacy redirect and floating assistant citations');
} finally {
  await browser?.close();
  await ok(`/system/user/delete?id=${user}`, admin, undefined, undefined, 'DELETE');
}
