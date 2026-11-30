import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { setTimeout as pause } from 'node:timers/promises';
import { listen } from './gateway-fixture.mjs';
import { authorize, call, json, login, openBrowser, signIn, state, tenantId } from './verify-client.mjs';

assert.ok(process.env.DLC_VALIDATION, 'Use the isolated validation instance.');
const alias = process.env.DLC_NATIVE_ARTIFACT_ALIAS;
assert.match(alias ?? '', /^dlc-\d+-[0-9a-f-]{36}$/i, 'Explicitly select the live gateway deployment.');
const port = Number(new URL(process.env.DLC_AI_GATEWAY_URL).port);
assert.notEqual(port, 49151, 'The validation gateway must be separate from the real gateway.');
const gateway = JSON.parse(await readFile(new URL('../.dlc-local/run/gateway-local.json', import.meta.url), 'utf8'));
const validationKey = (await readFile(new URL('../.dlc-local/run/gateway-validation-key', import.meta.url), 'utf8')).trim();
const directoryTest = process.argv.includes('--page-directory');
const marker = `${directoryTest ? '图书自助借阅合成验收' : '合成文件验收'} ${randomBytes(5).toString('hex')}`;
const calls = [];

const fixture = await listen({ port, stub: true, key: validationKey, forwardChat: async (model, payload) => {
  assert.equal(model, 'deepseek-flash');
  assert.ok(JSON.parse(payload.messages[1].content).task.includes(marker), 'Only this synthetic fixture may reach DeepSeek.');
  assert.equal(payload.response_format?.type, 'json_object');
  assert.equal(payload.extra_body?.thinking?.type, 'disabled');
  assert.ok(payload.max_tokens > 6500, 'Do not send the old application output cap.');
  assert.ok(calls.length < 5, 'Keep the two synthetic file jobs within the application recovery limits.');
  const entry = {};
  calls.push(entry);
  const response = await fetch('http://127.0.0.1:49151/v1/chat/completions', {
    method: 'POST', headers: { authorization: `Bearer ${gateway.masterKey}`, 'content-type': 'application/json' },
    body: JSON.stringify({ ...payload, model: alias }), signal: AbortSignal.timeout(145000)
  });
  const body = await response.json();
  const choice = body.choices?.[0];
  Object.assign(entry, { status: response.status, finish: choice?.finish_reason, input: body.usage?.prompt_tokens,
    output: body.usage?.completion_tokens, reasoning: Boolean(choice?.message?.reasoning_content), errorCode: body.error?.code });
  return [response.status, body];
} });

try {
  const headers = await authorize(login.username, login.password, await tenantId());
  async function ok(route, data, method) {
    const result = await json(route, { headers, data, method });
    assert.equal(result.code, 0, `${route}: ${result.msg ?? result.status}`);
    return result.data;
  }
  const admin = '/dlc/ai/admin';
  const configure = async (action, data, secret) => {
    const { revision } = await ok(admin);
    const result = await json(admin, { headers: { ...headers, ...(secret ? { 'X-Dlc-Provider-Key': secret } : {}) },
      data: { action, revision, ...data } });
    assert.equal(result.code, 0, result.msg);
    return result.data.configuration;
  };
  const model = (await configure('model', { model: { name: marker, cloud: true, enabled: true, kind: 'chat',
    providerModel: 'openai/deepseek-flash', baseUrl: 'https://api.deepseek.com', contextLimit: 2048, rateLimit: 0 } }, 'isolated-placeholder')).models.at(-1);
  assert.equal(model.pending, false);
  const template = async (purpose, prompt) => (await configure('template', { template: { purpose, prompt, enabled: true, name: `${marker} ${purpose}` } })).templates.at(-1);
  const prdTemplate = await template('requirement', directoryTest
    ? '这是虚构图书馆的合成验收。请根据素材写简洁 PRD，保留三个页面以及借阅规则，每节 1 至 2 句话。'
    : '这是采购沙箱的合成验收，请按章节摘要，提炼场景、不同角色和边界，保留第一项和最后一项独立规则。每节约 2 至 4 句话，重复记录只用于输入长度验证。');
  const protoTemplate = await template('prototype', directoryTest
    ? '这是虚构图书馆的纯展示原型。严格输出 3 个页面，name 依次为「查找图书」「借阅确认」「归还帮助」。每个页面的 actions 必须是空数组，navigation 必须为 false。页面由工作台预览目录切换。请用页面内容表达不同业务，保留图书名称必填输入和借阅规则。'
    : '这是合成验收。请为采购录入、复核和结果生成 3 个可交互页面，每个页面简明清晰。');
  const project = await ok('/dlc/projects', { name: marker });
  const route = `/dlc/projects/${project.id}/artifact-versions`;
  const form = new FormData();
  const text = directoryTest
    ? '虚构的橡树图书馆自助借阅小程序包含三个页面。查找图书页用必填的书名查找馆藏，可展示虚构样例《星图手册》。借阅确认页核对已选图书、借阅期限 14 天以及每次最多 3 本的规则。归还帮助页说明可以在服务台或自助还书机归还，设备异常时可联系馆员。此稿用于查看页面内容，三页相互独立，由预览目录切换。'
    : `第一项独立规则：复核意见必须填写。\n${Array.from({ length: 1650 }, (_, i) => `采购演练事项 ${i + 1}，录入内部模拟订货内容、校验模拟编号、提交到演练复核、查看办理结果。`).join('\n')}
最后一项独立规则：结果页显示处理时间。`;
  form.append('file', new Blob([text], { type: 'text/plain' }), directoryTest ? 'synthetic-library.txt' : 'synthetic-purchasing.txt');
  const upload = await json(`/dlc/projects/${project.id}/attachments`, { headers, body: form });
  assert.equal(upload.code, 0, upload.msg);
  async function generate(kind, selected, detail) {
    const submitted = await ok(route, { kind, name: marker, request: { purpose: kind, template: selected.id,
      version: selected.version, model: model.id, allowCloud: true, ...detail } });
    const deadline = Date.now() + 480000;
    do {
      const rows = await ok(`${route}?kind=${kind}&artifact=${submitted.artifactId}`);
      const row = rows.find(item => item.id === submitted.id);
      if (row?.status === 'failed') assert.fail(`${kind}: ${row.error}`);
      if (row?.status === 'succeeded') return row;
      await pause(2000);
    } while (Date.now() < deadline);
    assert.fail(`${kind} timed out`);
  }
  const prd = await generate('requirement', prdTemplate, { title: marker, brief: directoryTest ? '虚构图书馆自助借阅。' : '验证合成采购业务的 Word 生成。',
    projectType: directoryTest ? '移动应用' : '企业应用', industry: '通用', complexity: '标准版', attachment: upload.data.id });
  const word = await call(`${route}/${prd.id}/file`, { headers });
  assert.match(word.headers.get('content-type') ?? '', /wordprocessingml.document/);
  assert.equal(Buffer.from(await word.arrayBuffer()).readUInt32LE(), 0x04034b50);
  const sections = await ok(`${route}/${prd.id}/content`);
  assert.equal(Object.keys(sections).length, 8);
  if (!directoryTest) assert.ok(calls[0].input >= 20_000, 'Exercise a realistically long source attachment.');
  const version = await ok(`${route}/${prd.id}/publish`, undefined, 'POST');
  const prototype = await generate('prototype', protoTemplate, { source: prd.artifactId, sourceVersion: version,
    style: { platform: 'mini-program', preset: directoryTest ? 'services' : 'workflow', palette: 'green' } });
  const html = await call(`${route}/${prototype.id}/file`, { headers });
  assert.match(html.headers.get('content-type') ?? '', /text\/html/);
  const page = await html.text();
  assert.match(page, /Content-Security-Policy/);
  assert.match(page, /data-platform="mini-program" data-preset="(?:services|workflow)" data-palette="green"/);
  assert.ok((page.match(/<section hidden data-page=/g) ?? []).length >= 2);
  assert.ok(calls.every(entry => !entry.reasoning));
  if (directoryTest) {
    assert.match(page, /aria-label="页面目录"/);
    assert.match(page, /data-preset="services"/);
    assert.doesNotMatch(page, /data-target="/);
    const browser = await openBrowser();
    try {
      const workbench = await browser.newPage({ viewport: { width: 1440, height: 960 } });
      await signIn(workbench, `/dlc/prototypes?project=${project.id}&prototype=${prototype.artifactId}`);
      const opening = workbench.waitForEvent('popup');
      await workbench.getByRole('button', { name: '新页签预览', exact: true }).click();
      const popup = await opening;
      await popup.setViewportSize({ width: 390, height: 840 });
      const preview = popup.frameLocator('iframe');
      const heading = name => preview.getByRole('heading', { name, exact: true });
      await heading('查找图书').waitFor();
      const menu = preview.getByText('目录', { exact: true });
      const directory = preview.getByRole('navigation', { name: '页面目录' });
      for (const name of ['借阅确认', '归还帮助']) {
        await menu.click();
        await directory.getByRole('link', { name, exact: true }).click();
        await heading(name).waitFor();
      }
      await preview.getByRole('button', { name: '返回', exact: true }).click();
      await heading('借阅确认').waitFor();
      await preview.getByRole('button', { name: '返回', exact: true }).click();
      await heading('查找图书').waitFor();
      assert.ok(await preview.locator('html').evaluate(root => root.scrollWidth <= window.innerWidth));
    } finally { await browser.close(); }
    await writeFile(new URL('library-preview.html', state), page);
    console.log('PASS: real DeepSeek generated the synthetic library PRD and three mobile screens without actions; Chromium opened all pages and navigated back.');
  } else {
    assert.match(page, /data-preset="workflow"/);
    console.log('PASS: real LiteLLM and DeepSeek generated and persisted both a long-input Word PRD and linked HTML prototype.');
  }
} finally {
  console.log(JSON.stringify({ calls }));
  fixture.closeAllConnections();
  fixture.close();
}
