import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { inflateRawSync } from 'node:zlib';
import { setTimeout as pause } from 'node:timers/promises';
import { authorize, call, json, login, openBrowser, signIn, tenantId } from './verify-client.mjs';

assert.ok(process.env.DLC_VALIDATION, 'Use the isolated validation instance.');
const tenant = await tenantId();
const headers = await authorize(login.username, login.password, tenant);
const label = randomBytes(4).toString('hex');
const projectTitle = `文件版本验收 ${label}`;
const prdTitle = `采购 PRD ${label}`;
const protoTitle = `采购交互原型 ${label}`;
const admin = '/dlc/ai/admin';
const button = (scope, name) => scope.getByRole('button', { name, exact: true });
const field = (scope, name) => scope.getByRole('textbox', { name, exact: true });
const dialog = (page, name) => page.getByRole('dialog', { name, exact: true });

async function ok(path, data, method) {
  const response = await json(path, { headers, data, method });
  assert.equal(response.code, 0, `${path}: ${response.msg ?? response.status}`);
  return response.data;
}

async function configure(action, data) {
  const { revision } = await ok(admin);
  return ok(admin, { action, revision, ...data });
}

async function model(name, providerModel, limits = {}) {
  const config = await configure('model', { model: { name, providerModel, baseUrl: 'http://127.0.0.1:49152/v1',
    kind: 'chat', cloud: false, enabled: true, contextLimit: 2048, rateLimit: 0, ...limits } });
  return config.configuration.models.at(-1);
}

async function template(purpose) {
  const config = await configure('template', { template: { name: `${purpose} ${label}`, purpose, enabled: true, prompt: '根据输入生成可核对的采购业务文件。' } });
  return config.configuration.templates.at(-1);
}

function zipEntry(bytes, name) {
  const archive = Buffer.from(bytes);
  const end = archive.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  assert.ok(end >= 0, 'Word must be an OOXML ZIP archive');
  const count = archive.readUInt16LE(end + 10);
  let offset = archive.readUInt32LE(end + 16);
  for (let i = 0; i < count; i++) {
    assert.equal(archive.readUInt32LE(offset), 0x02014b50);
    const length = archive.readUInt16LE(offset + 28);
    if (archive.toString('utf8', offset + 46, offset + 46 + length) === name) {
      const local = archive.readUInt32LE(offset + 42);
      const start = local + 30 + archive.readUInt16LE(local + 26) + archive.readUInt16LE(local + 28);
      const compressed = archive.subarray(start, start + archive.readUInt32LE(offset + 20));
      return (archive.readUInt16LE(offset + 10) === 8 ? inflateRawSync(compressed) : compressed).toString('utf8');
    }
    offset += 46 + length + archive.readUInt16LE(offset + 30) + archive.readUInt16LE(offset + 32);
  }
  assert.fail(`Missing ${name}`);
}

const goodModel = await model(`文件模型 ${label}`, `openai/fixture-no-output-cap-${label}`);
const intermittent = await model(`间歇模型 ${label}`, `openai/fixture-transient-${label}`);
const prdTemplate = await template('requirement');
const protoTemplate = await template('prototype');
const project = await ok('/dlc/projects', { name: projectTitle });
const workspace = `/dlc/projects/${project.id}/workspace`;
const versions = `/dlc/projects/${project.id}/artifact-versions`;
const makeRequest = (item, modelId = goodModel.id) => ({ purpose: item.purpose, template: item.id, version: item.version, model: modelId });
const history = (kind, id) => ok(`${versions}?kind=${kind}&artifact=${id}`);
const historyRow = (page, number) => page.getByRole('row').filter({ has: page.getByText(`v${number}`, { exact: true }) });
const generationRow = (page, number) => page.getByRole('row').filter({ has: page.getByText(`G${number}`, { exact: true }) });

async function finish(kind, id, job) {
  const deadline = Date.now() + 35000;
  do {
    const row = (await history(kind, id)).find(item => item.id === job);
    if (row && ['succeeded', 'failed'].includes(row.status)) return row;
    await pause(400);
  } while (Date.now() < deadline);
  assert.fail(`Generation job ${job} did not finish`);
}

async function file(id, mime) {
  const result = await call(`${versions}/${id}/file`, { headers });
  assert.ok(result.headers.get('content-type')?.includes(mime));
  assert.match(result.headers.get('content-disposition') ?? '', /attachment/i);
  assert.match(result.headers.get('cache-control') ?? '', /no-store/);
  return Buffer.from(await result.arrayBuffer());
}

async function choose(page, form, item) {
  await form.getByRole('combobox', { name: '生成模板', exact: true }).press('ArrowDown');
  await page.getByRole('option', { name: `${item.name} · v${item.version}`, exact: true }).click();
  await form.getByRole('combobox', { name: '使用模型', exact: true }).press('ArrowDown');
  await page.getByRole('option', { name: `${goodModel.name} · 内网`, exact: true }).click();
}

async function openPrototype(page, row, revised) {
  const opening = page.waitForEvent('popup');
  await button(row, '新页签预览').click();
  const popup = await opening;
  try {
    const frame = popup.frameLocator('iframe');
    await frame.getByRole('heading', { name: '录入采购', exact: true }).waitFor();
    assert.equal(await popup.locator('iframe').getAttribute('sandbox'), 'allow-scripts');
    await field(frame, '采购说明').fill('验收内容');
    await button(frame, '提交复核').click();
    await frame.getByRole('heading', { name: revised ? '扫码失败重试' : '采购复核', exact: true }).waitFor();
  } finally { await popup.close(); }
}

const browser = await openBrowser();
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 950 } });
  page.setDefaultTimeout(30000);
  await signIn(page, `/dlc/requirements?project=${project.id}`);
  await button(page, '新建需求').click();
  const newPrd = dialog(page, '新建需求');
  await field(newPrd, '需求标题').fill(prdTitle);
  const sourceText = '提交采购申请，复核和异常处理。'.repeat(1000) + '附件末尾验收规则';
  await newPrd.locator('input[type=file]').setInputFiles({ name: '采购说明.txt', mimeType: 'text/plain', buffer: Buffer.from(sourceText) });
  await choose(page, newPrd, prdTemplate);
  await button(newPrd, '生成 Word PRD').click();
  await button(generationRow(page, 1), '查看正文').click();
  const prdPreview = dialog(page, `${prdTitle} · 生成稿 G1`);
  await prdPreview.getByRole('heading', { name: '用户角色与权限', exact: true }).waitFor();
  await prdPreview.locator('.el-dialog__headerbtn').click();
  const requirement = (await ok(workspace)).workspace.requirements[0];
  const first = (await history('requirement', requirement.id))[0];
  const firstFile = await file(first.id, 'wordprocessingml.document');
  const word = zipEntry(firstFile, 'word/document.xml');
  assert.match(word, /功能需求.*FR-01 记录采购单。/);
  assert.match(word, /已纳入附件末尾验收规则/);

  await button(generationRow(page, 1), '基于此版再生成').click();
  const revisedPrd = dialog(page, '再次生成 PRD');
  await field(revisedPrd, '修改意见').fill('补充复核规则');
  await choose(page, revisedPrd, prdTemplate);
  await button(revisedPrd, '生成 Word PRD').click();
  await button(generationRow(page, 2), '查看正文').waitFor();
  const second = (await history('requirement', requirement.id))[0];
  assert.equal(second.baseId, first.id);
  assert.match(zipEntry(await file(second.id, 'wordprocessingml.document'), 'word/document.xml'), /以修改意见补充复核记录/);
  assert.deepEqual(await file(first.id, 'wordprocessingml.document'), firstFile);
  assert.equal(await ok(`${versions}/${first.id}/publish`, undefined, 'POST'), 1);
  assert.equal(await ok(`${versions}/${second.id}/publish`, undefined, 'POST'), 2);
  assert.equal(await ok(`${versions}/${first.id}/publish`, undefined, 'POST'), 1);
  const published = (await ok(workspace)).workspace.requirements[0];
  assert.equal(published.currentVersion, 1);
  assert.equal(published.versions.length, 2);
  assert.equal(published.versions.find(item => item.number === 1).fileId, first.id);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByText('当前查看 · PRD v1.0', { exact: true }).waitFor();
  await button(page, 'v2.0').click();
  await page.getByText('当前查看 · PRD v2.0', { exact: true }).waitFor();
  await page.getByText(/以修改意见补充复核记录/).waitFor();
  const wordDownload = page.waitForEvent('download');
  await button(page, '导出 Word').click();
  assert.equal((await wordDownload).suggestedFilename(), `${prdTitle}-v2.0.docx`);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByText('当前查看 · PRD v2.0', { exact: true }).waitFor();
  await button(generationRow(page, 1), '查看正文').click();
  await page.getByText('当前查看 · PRD v1.0', { exact: true }).waitFor();
  console.log('PASS: attachment-to-Word generation, full PRD sections, immutable downloads, revision feedback, and reselecting a prior current publication');

  await page.goto(new URL(`/dlc/prototypes?project=${project.id}&source=${requirement.id}%3A1`, page.url()).href, { waitUntil: 'domcontentloaded' });
  const newPrototype = dialog(page, '生成原型');
  await field(newPrototype, '原型名称').fill(protoTitle);
  await choose(page, newPrototype, protoTemplate);
  await button(newPrototype, '生成 HTML 原型').click();
  await button(historyRow(page, 1), '新页签预览').waitFor();
  await openPrototype(page, historyRow(page, 1), false);
  const proto = (await ok(workspace)).workspace.prototypes[0];
  assert.equal(proto.source.number, 1);
  const original = (await history('prototype', proto.id))[0];
  const originalFile = await file(original.id, 'text/html');

  await button(historyRow(page, 1), '按意见再生成').click();
  const revisedPrototype = dialog(page, '按意见再生成原型');
  await field(revisedPrototype, '修改意见').fill('增加扫码失败后的重试页');
  await choose(page, revisedPrototype, protoTemplate);
  await button(revisedPrototype, '生成 HTML 原型').click();
  await button(historyRow(page, 2), '新页签预览').waitFor();
  await openPrototype(page, historyRow(page, 2), true);
  await page.getByText('当前查看 · 原型 v2', { exact: true }).waitFor();
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByText('当前查看 · 原型 v2', { exact: true }).waitFor();
  await openPrototype(page, historyRow(page, 1), false);
  await page.getByText('当前查看 · 原型 v1', { exact: true }).waitFor();
  const revised = (await history('prototype', proto.id))[0];
  assert.equal(revised.baseId, original.id);
  assert.match((await file(revised.id, 'text/html')).toString('utf8'), /扫码失败重试/);
  assert.deepEqual(await file(original.id, 'text/html'), originalFile);
  assert.equal(await ok(`${versions}/${revised.id}/publish`, undefined, 'POST'), 2);
  assert.equal(await ok(`${versions}/${original.id}/publish`, undefined, 'POST'), 1);
  assert.equal((await history('prototype', proto.id)).find(item => item.publishedNumber)?.id, original.id);
  console.log('PASS: PRD-linked HTML versions, isolated new-tab interaction, feedback-based regeneration, downloads, and a selectable current version');

  const job = await ok(versions, { kind: 'requirement', artifactId: requirement.id, request: makeRequest(prdTemplate, intermittent.id) });
  assert.equal((await finish('requirement', requirement.id, job.id)).status, 'failed');
  const retried = await ok(`${versions}/${job.id}/retry`, undefined, 'POST');
  const successful = await finish('requirement', requirement.id, retried.id);
  assert.equal(successful.status, 'succeeded', successful.error);
  assert.equal(successful.number, 3);
  const formatCases = [
    ['requirement', requirement.id, prdTemplate, 'fixture-empty', 'empty-output'],
    ['prototype', proto.id, protoTemplate, 'fixture-truncated', 'output-truncated'],
    ['requirement', requirement.id, prdTemplate, 'fixture-schema', 'invalid-output']
  ];
  for (const [kind, artifactId, selected, slug, failure] of formatCases) {
    const recoverable = await model(`${slug} ${label}`, `openai/${slug}-${label}`);
    const queued = await ok(versions, { kind, artifactId, request: makeRequest(selected, recoverable.id) });
    const repaired = await finish(kind, artifactId, queued.id);
    assert.equal(repaired.status, 'succeeded', repaired.error);
    const attempts = (await ok(`/dlc/ai/projects/${project.id}/usage`)).details.filter(row => row.model === recoverable.name);
    assert.equal(attempts.length, 2);
    assert.ok(attempts.some(row => row.failure === failure), `Missing usage reason ${failure}`);
  }
  const always = await model(`持续截断 ${label}`, `openai/fixture-always-truncated-${label}`);
  const incomplete = await ok(versions, { kind: 'prototype', artifactId: proto.id, request: makeRequest(protoTemplate, always.id) });
  const diagnostic = await finish('prototype', proto.id, incomplete.id);
  assert.equal(diagnostic.status, 'failed');
  assert.match(diagnostic.error, /输出已达到长度上限/);
  assert.equal(diagnostic.number ?? null, null);
  const style = { platform: 'mini-program', preset: 'services', palette: 'green' };
  const prototypeJob = (selected, baseId) => ok(versions, { kind: 'prototype', artifactId: proto.id, baseId,
    request: { ...makeRequest(protoTemplate, selected.id), style } });
  const variants = await model(`兼容结构 ${label}`, `openai/fixture-prototype-variants-${label}`);
  const variantJob = await prototypeJob(variants);
  const normalized = await finish('prototype', proto.id, variantJob.id);
  assert.equal(normalized.status, 'succeeded', normalized.error);
  assert.deepEqual(normalized.style, style);
  const normalizedHtml = (await file(normalized.id, 'text/html')).toString('utf8');
  assert.match(normalizedHtml, /data-platform="mini-program" data-preset="services" data-palette="green"/);
  assert.match(normalizedHtml, /&lt;script&gt;不执行&lt;\/script&gt;/);
  assert.match(normalizedHtml, /<select required(?: [^>]*)?>.*新增.*补办/);
  assert.match(normalizedHtml, /data-target="review-result"/);
  assert.match(normalizedHtml, /data-column="状态"><\/td>/);
  const normalizedAttempts = (await ok(`/dlc/ai/projects/${project.id}/usage`)).details.filter(row => row.model === variants.name);
  assert.equal(normalizedAttempts.length, 1, 'Recoverable variations must stay local');
  const repairedModel = await model(`连续格式偏差 ${label}`, `openai/fixture-prototype-repair-${label}`);
  const repairJob = await prototypeJob(repairedModel);
  const recovered = await finish('prototype', proto.id, repairJob.id);
  assert.equal(recovered.status, 'succeeded', recovered.error);
  assert.deepEqual(recovered.style, style);
  const recoveredAttempts = (await ok(`/dlc/ai/projects/${project.id}/usage`)).details.filter(row => row.model === repairedModel.name);
  assert.equal(recoveredAttempts.length, 3);
  assert.ok(recoveredAttempts.some(row => row.failure === 'invalid-output'));
  assert.ok(recoveredAttempts.some(row => row.failure === 'invalid-json'));
  for (const partial of [false, true]) {
    const slug = partial ? 'fixture-prototype-directory-partial-' : 'fixture-prototype-directory-static-';
    const directoryModel = await model(`页面目录 ${partial} ${label}`, `openai/${slug}${label}`);
    const directoryJob = await prototypeJob(directoryModel);
    const directoryVersion = await finish('prototype', proto.id, directoryJob.id);
    assert.equal(directoryVersion.status, 'succeeded', directoryVersion.error);
    const directoryHtml = (await file(directoryVersion.id, 'text/html')).toString('utf8');
    assert.match(directoryHtml, /aria-label="页面目录"/);
    assert.doesNotMatch(directoryHtml, /javascript:fixture-private-target/);
    const preview = await browser.newPage({ viewport: { width: 390, height: 840 } });
    try {
      await preview.setContent(directoryHtml);
      await preview.getByRole('heading', { name: '录入采购' }).waitFor();
      const directory = preview.getByRole('navigation', { name: '页面目录' });
      if (partial) {
        await field(preview, '采购说明').fill('合成采购申请');
        await button(preview, '提交复核').click();
      } else {
        await preview.getByText('目录', { exact: true }).click();
        await directory.getByRole('link', { name: '采购复核' }).click();
      }
      await preview.getByRole('heading', { name: '采购复核' }).waitFor();
      assert.equal(await button(preview, '导出复核记录（待连接）').isDisabled(), true);
      await preview.getByText('目录', { exact: true }).click();
      await directory.getByRole('link', { name: '办理帮助' }).click();
      await preview.getByRole('heading', { name: '办理帮助' }).waitFor();
      assert.equal(await preview.locator('.page-directory').getAttribute('open'), null);
      await button(preview, '返回').click();
      await preview.getByRole('heading', { name: '采购复核' }).waitFor();
      assert.ok(await preview.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    } finally { await preview.close(); }
    const directoryAttempts = (await ok(`/dlc/ai/projects/${project.id}/usage`)).details.filter(row => row.model === directoryModel.name);
    assert.equal(directoryAttempts.length, 1);
  }
  const unusableModel = await model(`缺少页面名称 ${label}`, `openai/fixture-prototype-invalid-${label}`);
  const invalidJob = await prototypeJob(unusableModel, original.id);
  const invalid = await finish('prototype', proto.id, invalidJob.id);
  assert.equal(invalid.status, 'failed');
  assert.equal(invalid.number ?? null, null);
  assert.match(invalid.error, /第 1 页缺少名称/);
  assert.doesNotMatch(invalid.error, /fixture-private-target/);
  const unusableAttempts = (await ok(`/dlc/ai/projects/${project.id}/usage`)).details.filter(row => row.model === unusableModel.name);
  assert.equal(unusableAttempts.length, 3, 'Automatic repair must be bounded');
  await page.reload({ waitUntil: 'domcontentloaded' });
  const failedRow = page.getByRole('row').filter({ hasText: '第 1 页缺少名称' });
  await button(failedRow, '调整后再生成').click();
  const adjusted = dialog(page, '按意见再生成原型');
  await adjusted.locator('.el-select__selected-item').filter({ hasText: '手机小程序' }).waitFor();
  await adjusted.locator('.el-select__selected-item').filter({ hasText: '青竹绿' }).waitFor();
  await choose(page, adjusted, protoTemplate);
  await button(adjusted, '生成 HTML 原型').click();
  await page.getByText('原型生成任务已提交', { exact: true }).waitFor();
  const adjustedJob = (await history('prototype', proto.id))[0];
  assert.equal(adjustedJob.baseId, original.id);
  assert.deepEqual(adjustedJob.style, style);
  assert.equal((await finish('prototype', proto.id, adjustedJob.id)).status, 'succeeded');
  assert.deepEqual(await file(original.id, 'text/html'), originalFile);
  console.log('PASS: disconnected screens are reachable on mobile, valid actions stay usable, incomplete actions are disabled, and adjustment keeps the style and source revision');
  const limited = await model(`输出明确限制 ${label}`, `openai/fixture-output-cap-${label}`, { maxOutputTokens: 2800 });
  const capped = await ok(versions, { kind: 'requirement', artifactId: requirement.id, request: makeRequest(prdTemplate, limited.id) });
  assert.equal((await finish('requirement', requirement.id, capped.id)).status, 'succeeded');
  const inputLimited = await model(`输入明确限制 ${label}`, `openai/fixture-no-output-cap-input-${label}`, { maxInputTokens: 1000 });
  const inputJob = await ok(versions, { kind: 'requirement', artifactId: requirement.id, request: makeRequest(prdTemplate, inputLimited.id) });
  assert.match((await finish('requirement', requirement.id, inputJob.id)).error, /配置的输入 Token 上限/);
  const upstream = await model(`服务商上下文拒绝 ${label}`, `openai/fixture-upstream-context-${label}`);
  const refusal = await ok(versions, { kind: 'requirement', artifactId: requirement.id, request: makeRequest(prdTemplate, upstream.id) });
  const contextFailure = await finish('requirement', requirement.id, refusal.id);
  assert.match(contextFailure.error, /模型服务拒绝了过长的输入/);
  assert.doesNotMatch(contextFailure.error, /fixture-private-error-text/);
  const contextAttempts = (await ok(`/dlc/ai/projects/${project.id}/usage`)).details.filter(row => row.model === upstream.name);
  assert.deepEqual(contextAttempts.map(row => row.failure), ['model-context-limit']);
  console.log('PASS: legacy limits inactive, explicit caps honored, malformed and truncated provider replies use bounded recovery, and persistent failures are explained');
  const foreign = await ok('/dlc/projects', { name: `另一项目 ${label}` });
  assert.equal((await json(`/dlc/projects/${foreign.id}/artifact-versions/${first.id}/content`, { headers })).code, 404);
  assert.equal((await json(`${versions}/${first.id}/content`, { headers: { 'tenant-id': tenant } })).code, 401);
  console.log('PASS: failed jobs remain visible, retries create new jobs, and cross-project or anonymous requests cannot view files');
} finally { await browser.close(); }
