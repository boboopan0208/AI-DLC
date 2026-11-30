import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { crc32, deflateSync } from 'node:zlib';
import { setTimeout as pause } from 'node:timers/promises';
import { authorize, call, json, login, openBrowser, signIn, tenantId } from './verify-client.mjs';

assert.ok(process.env.DLC_VALIDATION, 'Use the isolated instance.');
const tenant = await tenantId();
const headers = await authorize(login.username, login.password, tenant);
const label = randomBytes(4).toString('hex');
const admin = '/dlc/ai/admin';
async function ok(path, data, body) {
  const reply = await json(path, { headers, data, body });
  assert.equal(reply.code, 0, path + ' ' + (reply.msg ?? reply.status));
  return reply.data;
}
async function settings(action, value) {
  return ok(admin, { revision: (await ok(admin)).revision, action, ...value });
}
const configured = await settings('model', { model: { name: '原型识图验收 ' + label, providerModel: 'openai/canvas-fixture-' + label,
  baseUrl: 'http://127.0.0.1:49152/v1', kind: 'chat', enabled: true, cloud: false, rateLimit: 0, uses: ['prototype', 'vision'] } });
const model = configured.configuration.models.at(-1);
assert.equal(model.pending, false);
const saved = await settings('template', { template: { name: '设计参考规范 ' + label,
  purpose: 'prototype', enabled: true, prompt: '从定稿需求设计可点通的采购工作台。' } });
const template = saved.configuration.templates.at(-1);
const project = await ok('/dlc/projects', { name: '原型设计参考 ' + label });
const root = '/dlc/projects/' + project.id;
async function change(action, data) {
  return (await ok(root + '/workspace', { action, data, revision: (await ok(root + '/workspace')).workspace.revision })).workspace;
}
let workspace = await change('create-requirement', { title: '采购工作台', brief: '填写采购申请并进入复核。',
  projectType: '企业应用', industry: '通用', complexity: '标准版' });
const requirement = workspace.requirements[0];
await change('publish-requirement', { id: requirement.id, fields: requirement.draft });

function screenshot() {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  function chunk(type, data) {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type), data]);
    const checksum = Buffer.alloc(4);
    checksum.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, checksum]);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(64, 0);
  ihdr.writeUInt32BE(96, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const pixels = Buffer.alloc((64 * 3 + 1) * 96);
  for (let y = 0; y < 96; y++) for (let x = 0; x < 64; x++) {
    const shade = x > 48 || y < 18 ? [120, 32, 180] : [245, 247, 250];
    pixels.set(shade, y * 193 + 1 + x * 3);
  }
  return Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', deflateSync(pixels)), chunk('IEND', Buffer.alloc(0))]);
}
async function upload(data, name, note, target = root) {
  const form = new FormData();
  form.append('file', new Blob([data]), name);
  return { attachment: (await ok(target + '/attachments', undefined, form)).id, note, name };
}
const html = await upload('<style>body{background:#F6F6FA}button{background:#8B2454}</style><nav>参考导航</nav><main><h2>参考布局</h2><button>返回</button></main><script>fixture-script-sentinel</script>',
  'reference.html', '参考静态布局');
const image = await upload(screenshot(), 'example.png', '参考手机端标题和按钮');
const foreignProject = await ok('/dlc/projects', { name: '隔离设计资料 ' + label });
const foreign = await upload(screenshot(), 'foreign.png', '其他项目资料', '/dlc/projects/' + foreignProject.id);
const versions = root + '/artifact-versions';
const request = { purpose: 'prototype', template: template.id, version: template.version, model: model.id,
  source: requirement.id, sourceVersion: 1, allowCloud: false };
const cmd = (name, style) => ({ kind: 'prototype', name, request: { ...request, style } });
const mobile = { platform: 'mini-program', preset: 'services', palette: 'reference', references: [html, image] };
const desktop = { platform: 'desktop', preset: 'dashboard', palette: 'custom',
  colors: { primary: '#AABBCC', secondary: '#884466', background: '#111827' }, references: [html, image] };
const reject = await json(versions, { headers, data: cmd('其他项目素材', { ...mobile, references: [foreign] }) });
assert.equal(reject.code, 404);
const jobs = await ok(versions + '/prototype-pair', [cmd('移动采购工作台', mobile), cmd('桌面采购看板', desktop)]);
const legacyStyle = { platform: 'desktop', preset: 'admin', palette: 'blue' };
const legacyJob = await ok(versions, cmd('历史格式', legacyStyle));
assert.deepEqual(legacyJob.style, legacyStyle);
async function awaitFile(job) {
  for (let i = 0; i < 100; i++) {
    const row = (await ok(versions + '?kind=prototype&artifact=' + job.artifactId)).find(item => item.id === job.id);
    assert.notEqual(row.status, 'failed', row.error);
    if (row.status === 'succeeded') return (await call(versions + '/' + row.id + '/file', { headers })).text();
    await pause(300);
  }
  assert.fail('Prototype generation did not finish');
}
const [mobileHtml, desktopHtml] = await Promise.all(jobs.map(awaitFile));
assert.match(mobileHtml, /data-platform="mini-program"/);
assert.match(mobileHtml, /--accent:#8B2454/);
assert.match(mobileHtml, /已读取截图/);
assert.match(mobileHtml, /参考静态布局/);
assert.doesNotMatch(mobileHtml, /fixture-script-sentinel/);
assert.match(desktopHtml, /data-platform="desktop"/);
assert.match(desktopHtml, /--accent:#AABBCC;--secondary:#884466;--canvas:#111827/);
assert.match(desktopHtml, /color-scheme:dark/);
const browser = await openBrowser();
try {
  const page = await browser.newPage();
  await signIn(page, '/dlc/prototypes?project=' + project.id + '&prototype=' + jobs[0].artifactId);
  const popupEvent = page.waitForEvent('popup');
  await page.getByRole('button', { name: '新页签预览', exact: true }).click();
  const popup = await popupEvent;
  const frame = popup.frameLocator('iframe');
  await frame.getByRole('textbox', { name: '采购说明' }).fill('购买测试');
  await frame.getByRole('button', { name: '提交复核' }).click();
  await frame.getByRole('heading', { name: '采购复核' }).waitFor();
  console.log('PASS: static HTML and image references, project isolation, inherited and custom palettes, mobile/desktop HTML, clickable flow');
} finally { await browser.close(); }
