import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { setTimeout as pause } from 'node:timers/promises';
import JSZip from '../platform/render/node_modules/jszip/lib/index.js';
import { authorize, call, json, login, openBrowser, signIn, tenantId } from './verify-client.mjs';

assert.ok(process.env.DLC_VALIDATION, 'Use the isolated validation instance.');
const headers = await authorize(login.username, login.password, await tenantId());
const marker = randomBytes(4).toString('hex');
const admin = '/dlc/ai/admin';

async function ok(path, data, timeout) {
  const reply = await json(path, { headers, data, timeout }).catch(error => {
    throw new Error(path + ' ' + error.message, { cause: error });
  });
  assert.equal(reply.code, 0, path + ' ' + reply.msg);
  return reply.data;
}
async function model(alias) {
  const { revision } = await ok(admin);
  return (await ok(admin, { action: 'model', revision, model: { name: alias + ' ' + marker,
    providerModel: 'openai/' + alias + '-' + marker, kind: 'chat', baseUrl: 'http://127.0.0.1:49152/v1',
    enabled: true, cloud: false, rateLimit: 0 } })).configuration.models.at(-1).id;
}
async function finished(root, job, kind) {
  for (let attempt = 0; attempt < 160; attempt++) {
    const row = (await ok(root + '?kind=' + kind + '&artifact=' + job.artifactId)).find(item => item.id === job.id);
    if (row?.status === 'failed') assert.fail(row.error);
    if (row?.status === 'succeeded') return row;
    await pause(350);
  }
  assert.fail(kind + ' job did not finish');
}

const { configuration } = await ok(admin);
const prototypeTemplate = configuration.templates.find(item => item.id.endsWith('000000000006'));
const slides = configuration.templates.find(item => item.id.endsWith('000000000007'));
assert.equal(prototypeTemplate.purpose, 'prototype');
assert.equal(slides.purpose, 'proposal');
const preset = template => ({ purpose: template.purpose, template: template.id, version: template.version });
const identical = await model('fixture-polish-identical');
const changedFacts = await model('fixture-polish-facts');

const browser = await openBrowser();
let proposalLink;
try {
  for (const [area, goal, conversion, initial, changed, accepted, entity] of [
    ['crm', '客户线索转化与报价审批', '转化为客户', '待转化', '已转化', '已审批', '示例客户'],
    ['facilities', '报修派工与完工验收', '派发维修工单', '待派工', '已派工', '验收通过', '三楼照明']
  ]) {
    const selected = await model('fixture-high-fidelity-' + area);
    const project = await ok('/dlc/projects', { name: '虚构 ' + goal + ' ' + marker });
    const base = '/dlc/projects/' + project.id;
    const workspace = base + '/workspace';
    const root = base + '/artifact-versions';
    const action = async (action, data) => ok(workspace, { revision: (await ok(workspace)).workspace.revision, action, data });
    const created = await action('create-requirement', { title: goal, brief: goal, projectType: '企业应用', industry: '通用', complexity: '标准版' });
    const requirement = created.workspace.requirements[0].id;
    await action('publish-requirement', { id: requirement, fields: { goal, scope: goal, acceptance: '状态联动', questions: '无' } });
    const options = await ok('/dlc/ai/projects/' + project.id + '/options?purpose=prototype');
    const defaultSkill = options.templates.find(item => item.id === prototypeTemplate.id).defaultSkill;
    assert.ok(options.skills.some(item => item.id === defaultSkill && item.version === 1));
    const generated = await ok(root, { kind: 'prototype', name: goal, request: {
      ...preset(prototypeTemplate), source: requirement, sourceVersion: 1, model: selected } });
    const prototype = await finished(root, generated, 'prototype');
    const file = await call(root + '/' + prototype.id + '/file', { headers });
    const page = await browser.newPage();
    await page.setContent(await file.text());
    const active = page.locator('[data-page]:visible');
    await active.getByText(initial, { exact: true }).waitFor();
    await active.getByRole('button', { name: '选中', exact: true }).click();
    await active.getByRole('button', { name: conversion, exact: true }).click();
    await active.getByText(entity, { exact: true }).waitFor();
    await page.locator('nav [data-target="entry"]').click();
    await active.getByText(changed, { exact: true }).waitFor();
    await page.locator('nav [data-target="approval"]').click();
    await active.getByRole('button', { name: '选中', exact: true }).click();
    await active.getByRole('button', { name: '通过', exact: true }).click();
    await active.getByText(accepted, { exact: true }).waitFor();
    await active.getByRole('button', { name: '通过', exact: true }).click();
    await page.getByText('当前记录或状态不符合操作条件，请先选中记录并检查表单。').waitFor();
    await page.locator('nav [data-target="dashboard"]').click();
    await active.locator('meter').waitFor();
    await page.close();

    const proposal = { kind: 'proposal', request: { ...preset(slides), model: selected }, office: {
      title: goal + '演示', client: '合成客户', format: 'pptx', prototypeVersion: prototype.id } };
    const rejected = await json(root, { headers, data: proposal });
    assert.equal(rejected.code, 400, rejected.msg);
    await ok(root + '/' + prototype.id + '/publish', {});
    const approved = await ok(base + '/approved-prototypes');
    assert.deepEqual(approved.map(item => [item.id, item.requirement, item.requirementVersion]), [[prototype.id, requirement, 1]]);
    if (area === 'crm') proposalLink = { project: project.id, prototype: prototype.id, goal };
    const deck = await finished(root, await ok(root, proposal), 'proposal');
    assert.equal(deck.source, requirement);
    const contentPath = root + '/' + deck.id + '/content';
    const content = await ok(contentPath);
    assert.equal(content.prototype.id, prototype.id);
    assert.equal(content.sections[0].screen, 'approval');
    await ok(root + '/' + deck.id + '/office-confirm', { sections: [
      { ...content.sections[0], title: '演示重点', text: '用户确认的实施说明', screen: 'record' }
    ] }, 120000);
    const response = await call(root + '/' + deck.id + '/file', { headers });
    const ppt = await JSZip.loadAsync(await response.arrayBuffer());
    assert.match(await ppt.file('ppt/slides/slide2.xml').async('string'), /用户确认的实施说明/);
    const screenshot = Object.keys(ppt.files).find(name => /^ppt\/media\/.*\.png$/.test(name));
    assert.ok(screenshot);
    assert.ok((await ppt.file(screenshot).async('nodebuffer')).length > 2000);
    const final = await ok(contentPath);
    assert.equal(final.prototype.id, prototype.id);
    assert.equal(final.sections[0].screen, 'record');
    const polish = '/dlc/ai/projects/' + project.id + '/polish';
    const input = { purpose: 'proposal', section: 'notes', text: 'FR-01 保留 7 天记录。' };
    assert.equal((await ok(polish, { ...input, model: identical })).changed, false);
    const mutated = await json(polish, { headers, data: { ...input, model: changedFacts } });
    assert.match(mutated.msg, /变更了原文/);
    const draft = await ok(polish, { purpose: 'proposal', section: 'outline', draft: true, source: requirement,
      sourceVersion: 1, model: selected });
    assert.equal(draft.changed, true);
    assert.match(draft.text, new RegExp(goal));
    console.log('PASS: ' + goal + '，联动流程、定稿原型转 PPTX、润色与起草');
  }
  if (process.argv.includes('--ui')) {
    const page = await browser.newPage();
    await signIn(page, '/dlc-sales/proposals?project=' + proposalLink.project + '&prototype=' + proposalLink.prototype);
    const form = page.getByRole('dialog', { name: '新建售前方案' });
    await form.getByRole('combobox', { name: '定稿原型' }).waitFor({ timeout: 15000 });
    await form.getByText(proposalLink.goal + ' · v1', { exact: true }).waitFor({ timeout: 15000 });
    console.log('PASS: proposal deep link selects the pinned prototype');
  }
} finally { await browser.close(); }
