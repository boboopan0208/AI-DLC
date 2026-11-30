import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { crc32, inflateRawSync } from 'node:zlib';
import { setTimeout as pause } from 'node:timers/promises';
import { authorize, call, json, login, openBrowser, signIn, tenantId } from './verify-client.mjs';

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
  for (let attempt = 0; attempt < 100; attempt++) {
    const row = (await api(versions + '?kind=' + request.purpose)).find(item => item.id === job.id);
    assert.ok(row);
    assert.notEqual(row.status, 'failed', row.error);
    if (row.status === 'succeeded') return row;
    await pause(350);
  }
  assert.fail('Office job did not finish');
}
async function layout(purpose, format, bytes, id) {
  const form = new FormData();
  form.append('purpose', purpose);
  form.append('format', format);
  form.append('name', '企业版式 ' + marker);
  if (id) form.append('id', id);
  form.append('file', new Blob([bytes]), 'template.' + format);
  return api('/dlc/office/layouts', undefined, form);
}
const content = (row) => api(versions + '/' + row.id + '/content');
const confirm = (row, sections) => api(versions + '/' + row.id + '/office-confirm', { sections });

if (scope === 'sales') {
  const price = { code: 'SKU-' + marker, name: '巡检服务', unit: '次', price: 125.55 };
  await api('/dlc/office/prices', price);
  const quote = await template('quote');
  const suggestions = await api('/dlc/office/projects/' + project.id + '/quote-suggestions', { ...quote, brief: '采购巡检服务' });
  assert.ok(suggestions.length > 0 && suggestions.every(row => row.code !== 'unknown-item'));
  const input = { format: 'xlsx', title: '售前报价', client: '合成客户', quantities: [{ code: price.code, quantity: 2 }], tax: 6, discount: 10 };
  const row = await generate(quote, input);
  const draft = await content(row);
  assert.deepEqual(draft.lines[0], { code: price.code, name: price.name, unit: '次', quantity: 2, unitPrice: 125.55,
    net: 225.99, tax: 13.56, total: 239.55 });
  assert.equal((await json(versions + '/' + row.id + '/file', { headers })).code, 409);
  await confirm(row, draft.sections);
  const quoteFile = await file(versions + '/' + row.id + '/file', 'spreadsheetml');
  const sheet = entry(quoteFile, 'xl/worksheets/sheet1.xml');
  assert.match(sheet, /ROUND\(D5\*E5/);
  assert.match(sheet, /239\.55/);
  await api('/dlc/office/prices', { ...price, price: 400 });
  const next = await generate(quote, input, row, '补充运维服务边界。');
  assert.equal((await content(next)).lines[0].unitPrice, 125.55);
  assert.equal((await content(next)).sections[0].text, '补充运维服务边界。');
  assert.equal(next.number, 2);
  assert.deepEqual(quoteFile, await file(versions + '/' + row.id + '/file', 'spreadsheetml'));

  const proposal = await template('proposal');
  const proposalInput = { format: 'pptx', title: '售前建议书', client: '合成客户', notes: '客户希望提高巡检效率', industry: '制造', size: '中型', competitors: '缺少已核对资料' };
  const deck = await generate(proposal, proposalInput);
  await confirm(deck, [{ title: '业务范围确认', text: '由用户修改并确认的实施建议' }]);
  const pptx = await file(versions + '/' + deck.id + '/file', 'presentationml');
  assert.match(entry(pptx, 'ppt/slides/slide2.xml'), /由用户修改并确认的实施建议/);
  assert.ok((await layout('proposal', 'pptx', pptx)).version === 1);
  console.log('PASS: AI quote suggestions, pricing snapshots and formulas, editable proposal, review and Office layout upload');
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
  await signIn(page, (scope === 'sales' ? '/dlc-sales/quotes' : '/dlc-operations/reports') + '?project=' + project.id);
  await page.getByRole('heading', { name: scope === 'sales' ? '智能报价' : '运维报告' }).waitFor();
  await page.getByRole('button', { name: '下载文件', exact: true }).first().waitFor();
  await page.getByRole('button', { name: scope === 'sales' ? '新建智能报价' : '新建运维报告', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('textbox', { name: '文件标题', exact: true }).waitFor();
  if (scope === 'operations') await dialog.getByRole('combobox', { name: '输出格式', exact: true }).waitFor();
  console.log('PASS: business route, review history and generation dialog in browser');
} finally { await browser.close(); }
