import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { createRequire } from 'node:module'
import { setTimeout as pause } from 'node:timers/promises'
import { authorize, call, json, login, openBrowser, signIn, tenantId, web } from './verify-client.mjs'

assert.ok(process.env.DLC_VALIDATION, 'Use the isolated validation instance.')
const tenant = await tenantId()
const headers = await authorize(login.username, login.password, tenant)
const label = randomBytes(4).toString('hex')
const requireRender = createRequire(new URL('../platform/render/package.json', import.meta.url))
const PptxGenJS = requireRender('pptxgenjs')
const JSZip = requireRender('jszip')

async function ok(path, data, options = {}) {
  const result = await json(path, { headers, data, ...options })
  assert.equal(result.code, 0, path + ' ' + result.msg)
  return result.data
}
const get = (path, actor) => json(path, { headers: actor })
const ai = '/dlc/ai/admin'
const configure = async (action, data) => (await ok(ai, { action, revision: (await ok(ai)).revision, ...data })).configuration
const directory = '/dlc/directory'
const fixture = {
  name: 'Entra 验收连接', provider: 'entra', enabled: true, intervalMinutes: 15, secret: 'synthetic-fixture-secret',
  config: { tenantId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', clientId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' }
}
const badAd = await json(directory + '/test', { headers, data: {
  name: 'AD 连接验证', provider: 'ad', enabled: true, intervalMinutes: 0, secret: 'synthetic-bind-password',
  config: { endpoint: 'ldap://localhost:49161', baseDn: 'DC=example,DC=invalid', bindAccount: 'reader@example.invalid' }
} })
assert.notEqual(badAd.code, 0)
assert.match(badAd.msg, /ldaps/)
const ad = await json(directory + '/test', { headers, data: {
  name: 'AD 连接验证', provider: 'ad', enabled: true, intervalMinutes: 0, secret: 'synthetic-bind-password',
  config: { endpoint: 'ldaps://localhost:49161', baseDn: 'DC=example,DC=invalid', bindAccount: 'reader@example.invalid' }
} })
assert.notEqual(ad.code, 0)
assert.match(ad.msg, /网络连通性/)
const probe = await ok(directory + '/test', fixture)
assert.deepEqual(probe, { company: '目录验收公司', sampleUsers: 1 })
const previous = (await ok(directory)).find(source => source.name === fixture.name)
const connection = await ok(directory, { ...fixture, id: previous?.id })
assert.ok(connection.id && connection.nextSyncAt)
assert.equal(Object.hasOwn(connection, 'secret'), false)
assert.deepEqual(await ok(directory + '/test', { ...fixture, id: connection.id, secret: '' }), probe)
const first = await ok(directory + '/' + connection.id + '/sync', {})
assert.equal(first.read, 2)
assert.equal(first.companies, 1)
assert.equal(first.departments, 2)
assert.equal(first.posts, 2)
assert.equal(first.created + first.unchanged + first.updated, 2)
const second = await ok(directory + '/' + connection.id + '/sync', {})
assert.deepEqual([second.read, second.created, second.updated, second.unchanged, second.conflicts], [2, 0, 0, 2, 0])
assert.ok((await ok(directory + '/' + connection.id + '/history')).filter(run => run.state === 'success').length >= 2)
const employees = (await ok('/system/user/page?pageNo=1&pageSize=20&username=dirfixture')).list
assert.equal(employees.length, 2)
assert.equal(employees.find(row => row.username === 'dirfixture2').status, 1)
assert.ok(employees.every(row => row.deptId && row.postIds.length === 1))
console.log('PASS: directory connection, credential isolation, paginated sync, company/department/post mapping, disable and idempotency')

const project = await ok('/dlc/projects', { name: '企业交付验收 ' + label })
const base = '/dlc/projects/' + project.id
const artifact = base + '/artifact-versions'
const workspace = base + '/workspace'
async function change(action, data) {
  return ok(workspace, { action, data, revision: (await ok(workspace)).workspace.revision })
}
const requirement = (await change('create-requirement', {
  title: '采购联调 ' + label, brief: '填写采购单后提交复核。', projectType: '企业应用', industry: '通用', complexity: '标准版'
})).workspace.requirements[0]
await change('publish-requirement', { id: requirement.id, fields: {
  goal: '采购交付验收 ' + label, scope: '采购申请和审核', acceptance: '审批过程可追溯', questions: '验收人待确认'
} })

const roleTree = await ok('/system/menu/list')
const menu = roleTree.find(row => row.permission === 'dlc:requirements')
assert.equal(menu.parentId, 741000)
assert.ok(roleTree.some(row => row.id === menu.parentId && row.name === '研发交付'))
assert.ok(roleTree.some(row => row.permission === 'dlc:directory' && row.parentId !== 0))
const account = { username: 'entqa' + label, nickname: '角色验收', password: 'Safe' + label + '2a' }
const viewer = await ok('/system/user/create', account)
const role = await ok('/system/role/create', { name: '验收需求角色 ' + label, code: 'delivery_qa_' + label, sort: 90, status: 0 })
try {
  await ok('/system/permission/assign-role-menu', { roleId: role, menuIds: [741000, menu.id] })
  await ok('/system/permission/assign-user-role', { userId: viewer, roleIds: [role] })
  await change('share', { username: account.username, access: 'viewer' })
  const actor = await authorize(account.username, account.password, tenant)
  const permissions = await get('/system/auth/get-permission-info', actor)
  assert.ok(permissions.data.permissions.includes('dlc:requirements'))
  assert.ok(!permissions.data.permissions.includes('dlc:proposal'))
  assert.notEqual((await get(artifact + '?kind=proposal', actor)).code, 0)
  assert.notEqual((await get(directory, actor)).code, 0)
  assert.equal((await get(artifact + '?kind=requirement&artifact=' + requirement.id, actor)).code, 0)
  console.log('PASS: standard role menu authorizes a single child page and denies unrelated artifact and directory APIs')
} finally {
  await change('share', { username: account.username, access: 'remove' })
  await ok('/system/user/delete?id=' + viewer, undefined, { method: 'DELETE' })
  await ok('/system/role/delete?id=' + role, undefined, { method: 'DELETE' })
}

const models = await configure('model', { model: { name: '交付验收模型 ' + label, providerModel: 'openai/delivery-' + label,
  baseUrl: 'http://127.0.0.1:49152/v1', cloud: false, kind: 'chat', enabled: true, rateLimit: 0 } })
const model = models.models.at(-1)
assert.equal(model.pending, false)
async function settings(purpose) {
  const state = await configure('template', { template: { name: '交付验收模板 ' + label, purpose,
    prompt: '按已确认需求生成交付物。', modelId: model.id, enabled: true } })
  const template = state.templates.at(-1)
  return { purpose, model: model.id, template: template.id, version: template.version, source: requirement.id, sourceVersion: 1 }
}
const prototypeConfig = await settings('prototype')
const proposalConfig = await settings('proposal')
const ppt = new PptxGenJS()
ppt.layout = 'LAYOUT_WIDE'
for (const name of ['封面', '摘要']) {
  const slide = ppt.addSlide()
  slide.background = { color: 'C02345' }
  slide.addText(name, { objectName: 'dlc_title', x: 1, y: 1, w: 8, h: 1 })
  slide.addText('正文', { objectName: 'dlc_body', x: 1, y: 3, w: 8, h: 3 })
  slide.addText('企业页脚 ' + label, { x: 1, y: 6.7, w: 8, h: 0.4 })
}
const form = new FormData()
form.append('purpose', 'proposal')
form.append('format', 'pptx')
form.append('name', '交付验收企业版式 ' + label)
form.append('mapping', JSON.stringify([
  { layout: 'cover', slide: 1, title: 'dlc_title', body: 'dlc_body' },
  { layout: 'summary', slide: 2, title: 'dlc_title', body: 'dlc_body' }
]))
form.append('file', new Blob([await ppt.write({ outputType: 'nodebuffer' })]), 'template.pptx')
const layout = await ok('/dlc/office/layouts', undefined, { body: form })
const jobs = await ok(artifact + '/delivery', [
  { kind: 'prototype', name: '采购后台 ' + label, request: { ...prototypeConfig, style: { platform: 'desktop', preset: 'admin', palette: 'blue' } } },
  { kind: 'proposal', request: proposalConfig, office: { title: '采购售前方案 ' + label, client: '合成客户', format: 'pptx', layout: { id: layout.id, version: layout.version } } }
])
assert.equal(jobs.length, 2)
async function complete(job) {
  for (let attempt = 0; attempt < 80; attempt++) {
    const rows = await ok(artifact + '?kind=' + job.kind + '&artifact=' + job.artifactId)
    const latest = rows.find(row => row.id === job.id)
    assert.notEqual(latest.status, 'failed', latest.error)
    if (latest.status === 'succeeded') return latest
    await pause(700)
  }
  assert.fail('Delivery generation timed out')
}
const [prototype, proposal] = await Promise.all(jobs.map(complete))
assert.ok([prototype, proposal].every(row => row.source === requirement.id && row.sourceVersion === 1))
const htmlFile = await call(artifact + '/' + prototype.id + '/file', { headers })
assert.match(htmlFile.headers.get('content-type'), /text\/html/)
const html = await htmlFile.text()
assert.match(html, /<html lang="zh-CN"/)
assert.match(html, /data-platform="desktop"/)
const pptFile = await call(artifact + '/' + proposal.id + '/file', { headers })
assert.match(pptFile.headers.get('content-type'), /presentationml/)
const zip = await JSZip.loadAsync(await pptFile.arrayBuffer())
const slides = await Promise.all(Object.keys(zip.files).filter(name => /^ppt\/slides\/slide\d+\.xml$/.test(name))
  .map(name => zip.file(name).async('string')))
assert.ok(slides.some(page => page.includes(label) && page.includes('C02345') && page.includes('企业页脚')))
assert.ok(slides.some(page => page.includes('采购交付验收') && page.includes(label)))
console.log('PASS: one PRD produces HTML and editable PPTX in one task submission, preserving the uploaded slide design')

if (process.env.DLC_PLAYWRIGHT_MODULE) {
  const browser = await openBrowser()
  try {
    const page = await browser.newPage()
    const href = '/dlc/requirements?project=' + project.id + '&requirement=' + requirement.id + '&version=1'
    await signIn(page, href)
    if (page.url() !== web + href) await page.goto(web + href, { waitUntil: 'domcontentloaded' })
    await page.getByRole('button', { name: '从此定稿生成交付物' }).click()
    const dialog = page.getByRole('dialog', { name: '生成 HTML / PPTX 交付物' })
    await dialog.getByText('交互 HTML 原型', { exact: true }).waitFor()
    await dialog.getByText('可编辑 PPTX 方案', { exact: true }).waitFor()
    await page.goto(web + '/system/directory', { waitUntil: 'domcontentloaded' })
    await page.getByRole('heading', { name: '目录集成' }).waitFor()
    await page.getByText('Entra 验收连接', { exact: true }).waitFor()
    await page.getByRole('button', { name: '新建连接' }).click()
    await page.getByRole('button', { name: '测试连接' }).waitFor()
    await page.setContent(html)
    await page.getByRole('heading', { name: '录入采购' }).waitFor()
    await page.getByLabel('采购说明').fill('合成采购说明')
    await page.getByRole('button', { name: '提交复核' }).click()
    await page.getByRole('heading', { name: '采购复核' }).waitFor()
    console.log('PASS: browser menu routes, generation wizard, directory UI and interactive prototype')
  } finally { await browser.close() }
}
