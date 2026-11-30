import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { authorize, json, login, openBrowser, signIn, tenantId } from './verify-client.mjs';

assert.ok(process.env.DLC_VALIDATION, 'Use the isolated validation instance.');
const tenant = await tenantId();
const admin = await authorize(login.username, login.password, tenant);
const marker = randomBytes(5).toString('hex');
const settings = '/dlc/ai/admin';
const endpoint = '/dlc/ai/knowledge/chats';
const account = { username: 'chat' + marker, password: 'Qa!9' + marker };
async function ok(path, data, { headers = admin, body, method } = {}) {
  const reply = await json(path, { headers, data, body, method });
  assert.equal(reply.code, 0, path + ' ' + (reply.msg ?? reply.status));
  return reply.data;
}
const code = (path, data, headers = admin, method) => json(path, { headers, data, method }).then(reply => reply.code);
async function setting(action, input, extra = {}) {
  return ok(settings, { action, revision: (await ok(settings)).revision, ...input }, { headers: { ...admin, ...extra } });
}
async function model(cloud) {
  const name = (cloud ? '公网会话验收 ' : '内网会话验收 ') + marker;
  const state = await setting('model', { model: { name, providerModel: 'openai/knowledge-chat-' + (cloud ? 'cloud-' : 'local-') + marker,
    baseUrl: cloud ? 'https://api.openai.com/v1' : 'http://127.0.0.1:49152/v1',
    kind: 'chat', cloud, enabled: true, rateLimit: 0, uses: ['knowledge'] } },
  cloud ? { 'X-Dlc-Provider-Key': 'fixture-key-not-real' } : {});
  const item = state.configuration.models.find(candidate => candidate.name === name);
  assert.equal(item.pending, false, 'Start the test gateway first');
  return item;
}
async function document(project, title, text) {
  const body = new FormData();
  body.append('file', new Blob([text]), title + '.txt');
  const attachment = await ok('/dlc/projects/' + project.id + '/attachments', undefined, { body });
  return ok('/dlc/ai/projects/' + project.id + '/knowledge', { attachment: attachment.id });
}
const newChat = headers => ok(endpoint, { id: randomUUID() }, { headers });
const chatPath = chat => endpoint + '/' + chat.id;
const turnPath = chat => chatPath(chat) + '/turns';
const turn = (chat, expectedTurn, message, headers = admin) => ok(turnPath(chat), {
  requestId: randomUUID(), expectedTurn, allowCloud: false, ...message
}, { headers });
const user = await ok('/system/user/create', { ...account, nickname: '知识助手验收' });
const original = (await ok(settings)).configuration.rules;
let browser;
try {
  const reader = await authorize(account.username, account.password, tenant);
  const project = await ok('/dlc/projects', { name: '巡检工作台 ' + marker });
  const secondary = await ok('/dlc/projects', { name: '异地项目 ' + marker });
  const granted = await ok('/dlc/projects', { name: '共享接收 ' + marker }, { headers: reader });
  const hidden = '异地检查独有标识';
  const evidence = await document(project, '定期巡检记录 ' + marker, marker + ' 关键巡检风险：生产线压力告警。巡检复核安排在周五。');
  const otherDocument = await document(secondary, '其他项目记录 ' + marker, marker + ' ' + hidden);
  const local = await model(false);
  const cloud = await model(true);
  const rule = (name, modelId, projectId) => ({ id: randomUUID(), name, purpose: 'knowledge', projectId, minimumInput: 0,
    timeout: 6, enabled: true, models: [modelId] });
  await setting('rules', { rules: [rule('公网验证 ' + marker, cloud.id, secondary.id), rule('知识助手验证 ' + marker, local.id), ...original] });
  const chat = await newChat(admin);
  assert.deepEqual(await ok(chatPath(chat)), { chat, turns: [] });
  const first = { requestId: randomUUID(), expectedTurn: 0, allowCloud: false, pageProject: project.id, text: '这个项目的巡检风险 ' + marker };
  const opened = await ok(turnPath(chat), first);
  const initial = opened.detail.turns[0];
  assert.equal(initial.model, local.name);
  assert.match(initial.answer, /已核对知识资料。.*压力告警.*\[1]/s);
  assert.ok(initial.citations.some(item => item.documentId === evidence.id));
  assert.ok(initial.citations.every(item => item.documentId !== otherDocument.id));
  assert.equal(initial.suggestions.length, 3);
  assert.equal((await ok(turnPath(chat), first)).detail.turns.length, 1, 'retry must not duplicate a turn');
  assert.equal(await code(turnPath(chat), { ...first, requestId: randomUUID() }), 409, 'stale editors must reload');

  const followed = (await turn(chat, 1, { suggestion: { turn: 1, index: 0 }, pageProject: secondary.id })).detail.turns[1];
  assert.equal(followed.question, '继续核对这项工作的执行步骤和负责人');
  assert.ok(followed.citations.some(item => item.documentId === evidence.id));
  assert.ok(followed.citations.every(item => item.documentId !== otherDocument.id));
  const filtered = (await turn(chat, 2, { text: project.name + ' 2100年1月入库的巡检 ' + marker })).detail.turns[2];
  assert.deepEqual(filtered.citations, []);
  assert.match(filtered.answer, /没有找到足够的依据/);
  assert.ok(filtered.suggestions.length >= 2);
  assert.equal(await code(chatPath(chat), undefined, reader), 404);
  assert.equal(await code(endpoint, { id: chat.id }, reader), 404);
  assert.equal(await code(chatPath(chat), { title: '不能跨账号重命名' }, reader, 'PUT'), 404);
  assert.equal(await code(chatPath(chat), undefined, reader, 'DELETE'), 404);

  const privateHistory = await newChat(reader);
  const grantUrl = '/dlc/ai/projects/' + project.id + '/knowledge/' + evidence.id + '/grants';
  await ok(grantUrl, { targetProject: granted.id, enabled: true });
  assert.ok((await turn(privateHistory, 0, { text: marker }, reader)).detail.turns[0].citations.some(item => item.documentId === evidence.id));
  await ok(grantUrl, { targetProject: granted.id, enabled: false });
  const revoked = (await ok(chatPath(privateHistory), undefined, { headers: reader })).turns[0];
  assert.match(revoked.answer, /资料权限已变化/);
  assert.deepEqual(revoked.citations, []);
  assert.deepEqual(revoked.suggestions, []);
  assert.equal(await code(turnPath(privateHistory), { requestId: randomUUID(), expectedTurn: 1, suggestion: { turn: 1, index: 0 } }, reader), 400);
  const newResponse = (await turn(privateHistory, 1, { text: '那继续呢' }, reader)).detail.turns[1];
  assert.match(newResponse.answer, /资料权限已变化/);
  assert.ok(newResponse.suggestions.length >= 2);

  const external = await newChat(admin);
  const externalTurn = { requestId: randomUUID(), expectedTurn: 0, text: secondary.name + ' ' + marker, allowCloud: false };
  assert.ok((await ok(turnPath(external), externalTurn)).cloudRequired);
  assert.equal((await ok(chatPath(external))).turns.length, 0);
  assert.equal((await ok(turnPath(external), { ...externalTurn, allowCloud: true })).detail.turns[0].model, cloud.name);
  const duplicateName = '同名巡检项目 ' + marker;
  await ok('/dlc/projects', { name: duplicateName });
  const duplicate = await ok('/dlc/projects', { name: duplicateName });
  const duplicateEvidence = await document(duplicate, '同名项目巡检 ' + marker, marker + ' 备用设施自动巡检。');
  const clarification = await newChat(admin);
  const ambiguous = (await turn(clarification, 0, { text: duplicateName + ' 有哪些巡检？' })).detail.turns[0];
  assert.match(ambiguous.answer, /多个同名项目/);
  const optionIndex = ambiguous.suggestions.findIndex(label => label.endsWith('#' + duplicate.id));
  assert.ok(optionIndex >= 0);
  const clarified = (await turn(clarification, 1, { suggestion: { turn: 1, index: optionIndex } })).detail.turns[1];
  assert.ok(clarified.question.includes('#' + duplicate.id));
  assert.ok(clarified.citations.some(item => item.documentId === duplicateEvidence.id));
  assert.ok(clarified.citations.every(item => item.projectId === duplicate.id));
  console.log('PASS: structured questions and options, current-project context, date language, private history, revoked evidence and cloud consent');

  browser = await openBrowser();
  const page = await browser.newPage({ viewport: { width: 1360, height: 850 } });
  await signIn(page, '/dlc/prototypes?project=' + project.id);
  const launcher = page.getByRole('button', { name: '打开知识助手' });
  const panel = page.getByRole('dialog', { name: '知识助手', exact: true });
  await launcher.click();
  assert.equal(await panel.getByRole('combobox').count(), 0);
  const ask = text => panel.getByRole('textbox', { name: '输入问题' }).fill(text).then(() => panel.getByRole('button', { name: '发送', exact: true }).click());
  const question = '这个项目如何安排周五巡检 ' + marker;
  await ask(question);
  await panel.locator('summary').filter({ hasText: '定期巡检记录' }).first().waitFor();
  await panel.getByRole('button', { name: '查看执行步骤', exact: true }).first().click();
  await panel.getByText('继续核对这项工作的执行步骤和负责人', { exact: true }).waitFor();
  await panel.locator('.dlc-assistant-answer').nth(1).waitFor();
  await page.getByRole('navigation', { name: '项目模块' }).getByRole('link', { name: '项目计划管理', exact: true }).click();
  await page.getByRole('heading', { name: '项目计划管理', exact: true }).waitFor();
  assert.equal(await panel.locator('.dlc-assistant-answer').count(), 2);
  await panel.getByRole('button', { name: '收起知识助手' }).click();
  await launcher.click();
  await panel.locator('.dlc-assistant-answer').nth(1).waitFor();
  await panel.getByRole('button', { name: '新建对话', exact: true }).click();
  assert.equal(await panel.locator('.dlc-assistant-answer').count(), 0);
  await panel.getByRole('button', { name: '历史对话', exact: true }).click();
  const title = question.slice(0, 28);
  const item = panel.getByRole('listitem').filter({ hasText: title }).first();
  await item.getByRole('button', { name: /^重命名/ }).click();
  const rename = page.getByRole('dialog', { name: '重命名对话' });
  const customTitle = '跨页面续聊 ' + marker;
  await rename.getByRole('textbox').fill(customTitle);
  await rename.getByRole('button', { name: '保存', exact: true }).click();
  await panel.getByRole('listitem').filter({ hasText: customTitle }).locator('.dlc-assistant-history-title').click();
  await ask('那还有哪些注意事项？');
  await panel.locator('.dlc-assistant-answer').nth(2).waitFor();
  await page.reload({ waitUntil: 'domcontentloaded' });
  await launcher.click();
  await panel.getByRole('button', { name: '历史对话', exact: true }).click();
  await panel.getByRole('listitem').filter({ hasText: customTitle }).locator('.dlc-assistant-history-title').click();
  await panel.locator('.dlc-assistant-answer').nth(2).waitFor();
  await page.setViewportSize({ width: 390, height: 840 });
  const bounds = await panel.boundingBox();
  assert.ok(bounds && bounds.x >= 0 && bounds.x + bounds.width <= 390, 'assistant must fit the phone viewport');
  await panel.getByRole('button', { name: '历史对话', exact: true }).click();
  await panel.getByRole('button', { name: '删除 ' + customTitle, exact: true }).click();
  await page.getByRole('dialog', { name: '删除对话' }).getByRole('button', { name: '删除', exact: true }).click();
  await panel.locator('.dlc-assistant-history-title').filter({ hasText: customTitle }).waitFor({ state: 'hidden' });
  const removed = (await ok(endpoint)).items.find(item => item.title === customTitle);
  assert.equal(removed, undefined);
  console.log('PASS: browser floating assistant, option click, project navigation, reopening, new chats, historical continuation, rename and delete');
} finally {
  await browser?.close();
  await setting('rules', { rules: original });
  await ok('/system/user/delete?id=' + user, undefined, { method: 'DELETE' });
}
