import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { stat } from 'node:fs/promises';
import { crc32, inflateRawSync } from 'node:zlib';
import { setTimeout as pause } from 'node:timers/promises';
import { authorize, call, json, login, openBrowser, signIn, tenantId, web } from './verify-client.mjs';

assert.ok(process.env.DLC_VALIDATION, 'Use the isolated validation instance.');
const tenant = await tenantId();
const headers = await authorize(login.username, login.password, tenant);
const marker = randomBytes(4).toString('hex');
const settings = '/dlc/ai/admin';
const scope = process.argv.includes('--operations') ? 'operations' : 'sales';
async function api(path, data, body) {
  const reply = await json(path, { headers, data, body });
  assert.equal(reply.code, 0, path + ' ' + (reply.msg ?? reply.status));
  return reply.data;
}
async function save(action, input) {
  return api(settings, { action, revision: (await api(settings)).revision, ...input });
}
function entry(bytes, name) {
  const end = bytes.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  assert.ok(end > 0, 'Expected OOXML ZIP');
  const count = bytes.readUInt16LE(end + 10);
  let offset = bytes.readUInt32LE(end + 16);
  for (let i = 0; i < count; i++) {
    const length = bytes.readUInt16LE(offset + 28);
    if (bytes.toString('utf8', offset + 46, offset + 46 + length) === name) {
      const start = bytes.readUInt32LE(offset + 42);
      const data = start + 30 + bytes.readUInt16LE(start + 26) + bytes.readUInt16LE(start + 28);
      const part = bytes.subarray(data, data + bytes.readUInt32LE(offset + 20));
      return (bytes.readUInt16LE(offset + 10) === 8 ? inflateRawSync(part) : part).toString();
    }
    offset += 46 + length + bytes.readUInt16LE(offset + 30) + bytes.readUInt16LE(offset + 32);
  }
  assert.fail('Missing OOXML part ' + name);
}
function ticketWorkbook() {
  const type = 'http://schemas.openxmlformats.org';
  const xml = {
    '[Content_Types].xml': '<Types xmlns="' + type + '/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>',
    '_rels/.rels': '<Relationships xmlns="' + type + '/package/2006/relationships"><Relationship Id="r1" Type="' + type + '/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>',
    'xl/workbook.xml': '<workbook xmlns="' + type + '/spreadsheetml/2006/main" xmlns:r="' + type + '/officeDocument/2006/relationships"><sheets><sheet name="工单" sheetId="1" r:id="r1"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels': '<Relationships xmlns="' + type + '/package/2006/relationships"><Relationship Id="r1" Type="' + type + '/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>',
    'xl/worksheets/sheet1.xml': '<worksheet xmlns="' + type + '/spreadsheetml/2006/main"><sheetData>' +
      [['工单编号', '首次响应分钟', 'SLA达标'], ['INC1', '2', '是'], ['INC2', '6', '否'], ['INC2', '6', '否']].map((row, i) =>
        '<row r="' + (i + 1) + '">' + row.map((value, j) => '<c r="' + 'ABC'[j] + (i + 1) +
          '" t="inlineStr"><is><t>' + value + '</t></is></c>').join('') + '</row>').join('') + '</sheetData></worksheet>'
  };
  const locals = [], directory = [];
  let offset = 0;
  for (const [path, markup] of Object.entries(xml)) {
    const name = Buffer.from(path);
    const body = Buffer.from(markup);
    const local = Buffer.alloc(30), central = Buffer.alloc(46);
    local.writeUInt32LE(0x04034b50, 0);
    central.writeUInt32LE(0x02014b50, 0);
    local.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    local.writeUInt32LE(crc32(body), 14);
    central.writeUInt32LE(crc32(body), 16);
    local.writeUInt32LE(body.length, 18); local.writeUInt32LE(body.length, 22);
    central.writeUInt32LE(body.length, 20); central.writeUInt32LE(body.length, 24);
    local.writeUInt16LE(name.length, 26); central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, name, body);
    directory.push(central, name);
    offset += local.length + name.length + body.length;
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(xml).length, 8);
  end.writeUInt16LE(Object.keys(xml).length, 10);
  end.writeUInt32LE(Buffer.concat(directory).length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, ...directory, end]);
}
async function file(path, format) {
  const reply = await call(path, { headers });
  assert.ok(reply.headers.get('content-type').includes(format));
  assert.match(reply.headers.get('content-disposition'), /attachment/);
  return Buffer.from(await reply.arrayBuffer());
}

const config = await save('model', { model: { name: 'Office fixture ' + marker, providerModel: 'openai/office-fixture-' + marker,
  baseUrl: 'http://127.0.0.1:49152/v1', kind: 'chat', cloud: false, enabled: true, rateLimit: 0 } });
const model = config.configuration.models.at(-1);
assert.equal(model.pending, false, 'The test gateway must be running');
const project = await api('/dlc/projects', { name: '交付物验收 ' + marker });
const versions = '/dlc/projects/' + project.id + '/artifact-versions';
async function template(purpose) {
  const value = await save('template', { template: { purpose, name: '验收规则 ' + marker, prompt: '根据核对后的资料生成交付物。',
    enabled: true, modelId: model.id } });
  const item = value.configuration.templates.at(-1);
  return { purpose, template: item.id, version: item.version, model: model.id };
}
async function generate(request, office, base, feedback) {
  const job = await api(versions, { kind: request.purpose, request, office, artifactId: base?.artifactId, baseId: base?.id, feedback });
  assert.equal(job.status, 'queued');
  const finished = await waitJob(request.purpose, job.id);
  assert.equal(finished.status, 'succeeded', finished.error);
  return finished;
}
async function waitJob(purpose, id) {
  for (let attempt = 0; attempt < 100; attempt++) {
    const row = (await api(versions + '?kind=' + purpose)).find(item => item.id === id);
    assert.ok(row);
    if (row.status === 'succeeded' || row.status === 'failed') return row;
    await pause(350);
  }
  assert.fail('Office job did not finish');
}
async function layout(purpose, format, bytes, id, name = '企业版式 ' + marker) {
  const form = new FormData();
  form.append('purpose', purpose);
  form.append('format', format);
  form.append('name', name);
  if (id) form.append('id', id);
  form.append('file', new Blob([bytes]), 'template.' + format);
  const published = await json('/dlc/office/layouts', { headers, body: form, timeout: 240000 });
  assert.equal(published.code, 0, published.msg);
  return published.data;
}
async function publishTemplateFromBrowser(path) {
  assert.ok((await stat(path)).size > 16 * 1024 * 1024);
  const browser = await openBrowser();
  try {
    const page = await browser.newPage();
    await signIn(page, '/dlc-settings/admin');
    await page.getByRole('tab', { name: '生成模板', exact: true }).click();
    await page.getByRole('button', { name: '上传售前 PPT 模板' }).click();
    const dialog = page.getByRole('dialog', { name: 'Office 文件版式' });
    const name = '企业版式 ' + marker;
    await dialog.getByRole('textbox', { name: '版式名称' }).fill(name);
    const picker = dialog.getByLabel('Office 模板文件');
    const submit = dialog.getByRole('button', { name: '发布版式' });
    await picker.setInputFiles({ name: 'wrong.txt', mimeType: 'text/plain', buffer: Buffer.from('invalid') });
    await dialog.getByText('请选择非空的 .pptx 文件。').waitFor();
    assert.equal(await submit.isEnabled(), false);
    await picker.setInputFiles(path);
    const uploaded = page.waitForResponse(reply => reply.request().method() === 'POST' && reply.url().endsWith('/dlc/office/layouts'));
    await submit.click();
    const result = await (await uploaded).json();
    assert.equal(result.code, 0, result.msg);
    await dialog.waitFor({ state: 'hidden' });
    await page.getByRole('row').filter({ hasText: name }).waitFor();
    console.log('PASS: the supplied large PPTX is published in the browser and invalid extensions are rejected inline');
    return result.data;
  } finally { await browser.close(); }
}
async function verifyLargeOfficeLayout(pptx) {
  const loadRenderer = createRequire(new URL('../platform/render/package.json', import.meta.url));
  const JSZip = loadRenderer('jszip');
  const zip = await JSZip.loadAsync(pptx);
  const types = await zip.file('[Content_Types].xml').async('string');
  zip.file('[Content_Types].xml', types.replace('</Types>', '<Default Extension="bin" ContentType="application/octet-stream"/></Types>'));
  zip.file('ppt/media/upload-regression.bin', Buffer.alloc(101 * 1024 * 1024));
  const uploaded = await layout('operations', 'pptx', await zip.generateAsync({ type: 'nodebuffer' }), undefined, '大文件版式 ' + marker);
  assert.equal(uploaded.version, 1);
  console.log('PASS: a valid PPTX larger than 100 MiB is accepted and stored');
}
const content = (row) => api(versions + '/' + row.id + '/content');
const confirm = (row, sections) => api(versions + '/' + row.id + '/office-confirm', { sections });
const workspace = '/dlc/projects/' + project.id + '/workspace';
const draftOf = row => api(versions + '/' + row.id + '/office');
const act = async (action, data) => api(workspace, { revision: (await api(workspace)).workspace.revision, action, data });
const requirementTitle = '采购联调 ' + marker;
let failedProposal;
let price;
let proposalLayout;

if (scope === 'sales') {
  const creation = await act('create-requirement', { title: requirementTitle, brief: '录入并复核采购单。', projectType: '企业应用',
    industry: '通用', complexity: '标准版' });
  const req = creation.workspace.requirements[0];
  await act('publish-requirement', { id: req.id,
    fields: { goal: '采购验收依据 ' + marker, scope: '采购与复核', acceptance: '采购号可追踪', questions: '交付时间待确认' } });
  const source = { source: req.id, sourceVersion: 1 };
  price = { code: 'SKU-' + marker, name: '巡检服务', unit: '人天', price: 125.55 };
  await api('/dlc/office/prices', price);
  const quote = { ...await template('quote'), ...source };
  const suggestions = await api('/dlc/office/projects/' + project.id + '/quote-suggestions', quote);
  assert.ok(suggestions.length > 0 && suggestions.every(row => row.code !== 'unknown-item'));
  const effort = await api('/dlc/office/projects/' + project.id + '/quote-estimate',
    { generation: quote, roles: [{ name: '开发', people: 2 }, { name: '测试', people: 1 }] });
  assert.deepEqual(effort.map(({ category, people, daysPerPerson }) => [category, people, daysPerPerson]),
    [['采购管理', 2, 2.5], ['采购管理', 1, 2.5]]);
  assert.ok(effort[0].basis.includes(marker));
  const input = { format: 'xlsx', title: '售前报价 ' + marker, client: '合成客户', quantities: [{ code: price.code, quantity: 2.5 }], tax: 6, discount: 10, effort };
  const badQuantity = await json(versions, { headers, data: { kind: 'quote', request: quote,
    office: { ...input, quantities: [{ code: price.code, quantity: 2.55 }] } } });
  assert.notEqual(badQuantity.code, 0);
  const badSource = await json(versions, { headers, data: { kind: 'quote', request: { ...quote, sourceVersion: 999 }, office: input } });
  assert.notEqual(badSource.code, 0);
  const row = await generate(quote, input);
  const draft = await content(row);
  assert.equal(row.source, req.id);
  assert.equal(row.sourceVersion, 1);
  assert.deepEqual(draft.effort, effort);
  assert.deepEqual(draft.lines[0], { code: price.code, name: price.name, unit: '人天', quantity: 2.5, unitPrice: 125.55,
    net: 282.49, tax: 16.95, total: 299.44 });
  assert.equal((await json(versions + '/' + row.id + '/file', { headers })).code, 409);
  await confirm(row, draft.sections);
  const quoteFile = await file(versions + '/' + row.id + '/file', 'spreadsheetml');
  const sheet = entry(quoteFile, 'xl/worksheets/sheet1.xml');
  assert.match(sheet, /ROUND\(D5\*E5/);
  assert.match(sheet, /299\.44/);
  assert.match(sheet, /<c r="D5"[^>]*><v>2\.5<\/v>/);
  await api('/dlc/office/prices', { ...price, price: 400 });
  const next = await generate(quote, input, row, '补充运维服务边界。');
  assert.equal((await content(next)).lines[0].unitPrice, 125.55);
  assert.match((await content(next)).sections[0].text, /补充运维服务边界。.*采购验收依据/);
  assert.equal(next.number, 2);
  assert.deepEqual(quoteFile, await file(versions + '/' + row.id + '/file', 'spreadsheetml'));

  const proposal = { ...await template('proposal'), ...source };
  const proposalInput = { format: 'pptx', title: '售前建议书 ' + marker, client: '合成客户', notes: '客户希望提高巡检效率',
    outline: '方案大纲含采购复核', approach: '以采购号关联审批', industry: '制造', size: '中型', competitors: '缺少已核对资料' };
  const deck = await generate(proposal, proposalInput);
  assert.match((await content(deck)).sections[0].text, /采购验收依据.*方案大纲含采购复核.*以采购号关联审批/);
  await confirm(deck, [{ title: '业务范围确认', text: '由用户修改并确认的实施建议' }]);
  const pptx = await file(versions + '/' + deck.id + '/file', 'presentationml');
  assert.match(entry(pptx, 'ppt/slides/slide2.xml'), /由用户修改并确认的实施建议/);
  const limits = (await api('/dlc/office')).uploadLimits;
  assert.deepEqual(limits, { docx: 4 * 1024 * 1024, xlsx: 4 * 1024 * 1024 });
  if (process.argv.includes('--large-pptx')) await verifyLargeOfficeLayout(pptx);
  const templatePath = process.env.DLC_TEST_PPTX;
  proposalLayout = templatePath ? await publishTemplateFromBrowser(templatePath) : await layout('proposal', 'pptx', pptx);
  assert.equal(proposalLayout.version, 1);
  const failingConfig = await save('model', { model: { name: 'Office failure ' + marker, providerModel: 'openai/fixture-office-failure-' + marker,
    baseUrl: 'http://127.0.0.1:49152/v1', kind: 'chat', cloud: false, enabled: true, rateLimit: 0 } });
  const failing = failingConfig.configuration.models.at(-1);
  const failure = await api(versions, { kind: 'proposal', request: { ...proposal, model: failing.id }, office: proposalInput });
  failedProposal = await waitJob('proposal', failure.id);
  assert.equal(failedProposal.status, 'failed');
  assert.match(failedProposal.error, /暂时不可用/);
  const previous = await draftOf(failedProposal);
  assert.equal(previous.input.outline, proposalInput.outline);
  assert.equal(previous.source, source.source);
  const operations = await template('operations');
  await generate(operations, { format: 'docx', title: '运维报告联调 ' + marker, notes: '巡检完成',
    from: '2026-11-01', to: '2026-11-30', metrics: { tickets: 1, withinSla: 1 } });
  console.log('PASS: PRD-linked quote and proposal, role effort, decimal XLSX, price snapshot, PPT upload and recorded model failure');
} else {
  const request = await template('operations');
  const form = new FormData();
  form.append('file', new Blob(['2026-11 运维回顾：完成每周巡检，服务器稳定运行。']), 'reports.txt');
  const attachment = await api('/dlc/projects/' + project.id + '/attachments', undefined, form);
  const input = { format: 'docx', title: '运维月度报告', from: '2026-11-01', to: '2026-11-30', materials: [attachment.id],
    metrics: { tickets: 20, withinSla: 19, responseMinutes: 80 } };
  const word = await generate(request, input);
  const draft = await content(word);
  assert.equal(draft.metrics['SLA 达成率'], '95.00%');
  assert.equal(draft.metrics['平均首次响应时长'], '4.00 分钟');
  await confirm(word, draft.sections);
  const out = await file(versions + '/' + word.id + '/file', 'wordprocessingml');
  assert.match(entry(out, 'word/document.xml'), /95\.00%/);
  const published = await layout('operations', 'docx', out);
  const published2 = await layout('operations', 'docx', out, published.id);
  assert.equal(published2.version, 2);
  const again = await generate(request, { ...input, layout: { id: published.id, version: published.version } }, word, '新增故障复盘。');
  await confirm(again, (await content(again)).sections);
  assert.equal(again.number, 2);
  assert.match(entry(await file(versions + '/' + again.id + '/file', 'wordprocessingml'), 'word/document.xml'), /新增故障复盘/);
  assert.deepEqual(out, await file(versions + '/' + word.id + '/file', 'wordprocessingml'));
  const brief = await generate(request, { ...input, format: 'pptx', metrics: undefined });
  assert.equal((await content(brief)).metrics['SLA 达成率'], '待补充');
  await confirm(brief, (await content(brief)).sections);
  const pptx = await file(versions + '/' + brief.id + '/file', 'presentationml');
  assert.match(entry(pptx, 'ppt/slides/slide2.xml'), /待补充/);
  const tickets = new FormData();
  tickets.append('file', new Blob([ticketWorkbook()]), 'tickets.xlsx');
  const uploadedTickets = await api('/dlc/projects/' + project.id + '/attachments', undefined, tickets);
  const calculated = await generate(request, { ...input, format: 'pptx', metrics: undefined, materials: [uploadedTickets.id] });
  assert.deepEqual((await content(calculated)).metrics, { '工单数量': '2', '平均首次响应时长': '4.00 分钟', 'SLA 达成率': '50.00%' });
  console.log('PASS: operations Word/PPT, Excel-based and manual metrics, independent versions, immutable files and versioned templates');
}
const browser = await openBrowser();
try {
  const page = await browser.newPage();
  const route = (scope === 'sales' ? '/dlc-sales/quotes' : '/dlc-operations/reports') + '?project=' + project.id;
  await signIn(page, route);
  if (page.url() !== web + route) await page.goto(web + route, { waitUntil: 'domcontentloaded' });
  page.setDefaultTimeout(45000);
  await page.getByRole('heading', { name: scope === 'sales' ? '智能报价' : '运维报告' }).waitFor();
  await page.getByRole('button', { name: '下载文件', exact: true }).first().waitFor();
  await page.getByRole('button', { name: scope === 'sales' ? '新建智能报价' : '新建运维报告', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('textbox', { name: '文件标题', exact: true }).waitFor();
  if (scope === 'operations') {
    await dialog.getByRole('combobox', { name: '输出格式', exact: true }).waitFor();
  } else {
    const header = page.locator('.dlc-current-project');
    assert.ok((await header.locator('.el-select').boundingBox()).width > 100);
    await header.getByText(project.name, { exact: true }).waitFor();
    await dialog.getByRole('button', { name: '添加条目', exact: true }).click();
    await dialog.getByRole('combobox', { name: '目录条目', exact: true }).press('ArrowDown');
    await page.getByRole('option', { name: new RegExp(price.code) }).click();
    const quantity = dialog.getByRole('textbox', { name: '数量', exact: true });
    assert.equal(await quantity.inputValue(), '1');
    await quantity.fill('2.55');
    await dialog.getByText('数量须为正数，最多一位小数。').waitFor();
    await quantity.fill('2.5');
    await dialog.getByText('数量须为正数，最多一位小数。').waitFor({ state: 'hidden' });
    await dialog.getByRole('combobox', { name: '关联定稿需求' }).press('ArrowDown');
    await page.getByRole('option', { name: requirementTitle, exact: true }).click();
    await dialog.getByRole('combobox', { name: '需求定稿版本' }).waitFor();
    await dialog.getByText('v1.0', { exact: true }).waitFor();
    console.log('PASS: quote project selector, line editor, decimal validation and default published PRD');
    await page.goto(web + '/dlc/projects', { waitUntil: 'domcontentloaded' });
    const overview = page.getByRole('region', { name: '售前与运维交付物' });
    await overview.getByRole('link', { name: new RegExp('售前报价 ' + marker) }).waitFor();
    await overview.getByRole('link', { name: new RegExp('运维报告联调 ' + marker) }).waitFor();
    const quoteCard = overview.locator('.dlc-stat').filter({ has: page.getByRole('link', { name: '智能报价', exact: true }) });
    assert.equal(await quoteCard.locator('strong').textContent(), '1');
    await overview.getByRole('link', { name: new RegExp('售前建议书 ' + marker) }).click();
    await page.getByRole('dialog', { name: new RegExp('售前建议书 ' + marker) }).waitFor();
    console.log('PASS: project overview counts and opens the linked proposal version');
    await page.getByRole('dialog').getByRole('button', { name: '关闭' }).click();
    await page.getByRole('button', { name: '编辑并重试' }).click();
    const retry = page.getByRole('dialog', { name: '编辑并重试', exact: true });
    const outline = retry.getByRole('textbox', { name: '方案大纲', exact: true });
    assert.equal(await outline.inputValue(), '方案大纲含采购复核');
    await retry.getByRole('button', { name: 'AI 润色 方案大纲' }).click();
    const polish = page.getByRole('dialog', { name: 'AI 润色 · 方案大纲' });
    await polish.getByRole('combobox', { name: '使用模型', exact: true }).press('ArrowDown');
    await page.getByRole('option', { name: new RegExp('Office fixture ' + marker) }).click();
    await polish.getByRole('button', { name: '生成润色建议' }).click();
    await polish.getByRole('button', { name: '采纳到方案' }).click();
    assert.match(await outline.inputValue(), /润色建议/);
    await retry.getByRole('combobox', { name: '售前 PPT 模板' }).press('ArrowDown');
    await page.getByRole('option', { name: new RegExp(proposalLayout.name) }).click();
    await retry.getByRole('combobox', { name: '使用模型', exact: true }).press('ArrowDown');
    await page.getByRole('option', { name: new RegExp('Office fixture ' + marker) }).click();
    const queued = page.waitForResponse(reply => reply.request().method() === 'POST' && reply.url().endsWith(versions));
    await retry.getByRole('button', { name: '提交生成', exact: true }).click();
    const submitted = await (await queued).json();
    assert.equal(submitted.code, 0, submitted.msg);
    await retry.waitFor({ state: 'hidden' });
    const retryRows = await api(versions + '?kind=proposal&artifact=' + failedProposal.artifactId);
    const newRow = await waitJob('proposal', retryRows.find(item => item.baseId === failedProposal.id).id);
    assert.equal(newRow.status, 'succeeded', newRow.error);
    assert.equal(newRow.model, model.name);
    const revised = await draftOf(newRow);
    assert.equal(revised.source, failedProposal.source);
    assert.match(revised.input.outline, /润色建议/);
    assert.equal(revised.input.layout.id, proposalLayout.id);
    await confirm(newRow, (await content(newRow)).sections);
    assert.match(entry(await file(versions + '/' + newRow.id + '/file', 'presentationml'), 'ppt/slides/slide2.xml'), /润色建议/);

    const plan = '/dlc/projects/' + project.id + '/plan';
    const created = await api(plan + '/generate', { requestId: randomUUID(),
      input: { mode: 'agile', goal: '采购小程序上线', start: '2026-12-01', deadline: '2026-12-14',
        sources: [{ id: newRow.source, number: newRow.sourceVersion }], answers: [] } });
    const task = created.selected.document.tasks[0];
    const nextDoc = { ...created.selected.document,
      tasks: created.selected.document.tasks.map(item => item.id === task.id
        ? { ...item, initialStatus: '进行中', assignees: [{ id: created.actorId }] } : item) };
    const saved = await api(plan + '/versions', { requestId: randomUUID(), expectedLatest: created.latestVersion,
      basedOn: created.selected.number, document: nextDoc });
    await api(plan + '/versions/' + saved.selected.number + '/publish', {});
    await page.goto(web + '/dlc/plan?project=' + project.id, { waitUntil: 'domcontentloaded' });
    const name = '看板任务 ' + task.name;
    const inProgress = page.getByRole('region', { name: '进行中任务', exact: true });
    await inProgress.getByRole('button', { name: '更新状态 ' + task.name, exact: true }).click();
    await page.getByRole('menuitem', { name: '已完成', exact: true }).click();
    const done = page.getByRole('region', { name: '已完成任务', exact: true });
    await done.getByRole('button', { name, exact: true }).click();
    const detail = page.getByRole('dialog', { name: task.name, exact: true });
    const completionInput = detail.getByLabel('补录实际完成时间', { exact: true });
    assert.ok(await completionInput.inputValue());
    await completionInput.fill('2026-11-28T10:15');
    await detail.getByRole('button', { name: '保存完成时间' }).click();
    await detail.getByLabel('投入小时', { exact: true }).fill('1.25');
    await detail.getByRole('button', { name: '登记工时' }).click();
    await detail.waitFor({ state: 'hidden' });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await done.getByRole('button', { name, exact: true }).getByText('1.25 小时实际投入', { exact: true }).waitFor();
    await done.getByRole('button', { name, exact: true }).click();
    assert.equal(await completionInput.inputValue(), '2026-11-28T10:15');
    console.log('PASS: same-project overview links, persisted selector, editable model retry with polish and PPT template, Kanban status, completion and effort');
  }
  console.log('PASS: business route, review history and generation dialog in browser');
} finally { await browser.close(); }
