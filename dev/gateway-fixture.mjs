import { createServer } from 'node:http';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { prototypeSkillFixture } from './prototype-skill-fixture.mjs';

const calls = [];
const transientFailures = new Map();

export function fixtureAnswer(input, model, embedding) {
  if (model.startsWith('kimi-unknown-')) return [404, { error: { message: 'fixture-private-kimi-detail', code: 'model_not_found' } }];
  if (model === 'fixture-failure') return [503, { error: { message: 'Fixture temporary failure', type: 'server_error' } }];
  if (model.startsWith('fixture-office-failure-')) return [500, { error: { message: 'Fixture proposal failure', type: 'server_error' } }];
  if (model.startsWith('fixture-upstream-context-')) {
    return [400, { error: { code: 'context_length_exceeded', message: 'fixture-private-error-text' } }];
  }
  if (model.startsWith('fixture-no-output-cap-') && input.max_tokens !== undefined
      || model.startsWith('fixture-output-cap-') && input.max_tokens !== 2800) {
    return [400, { error: { message: 'Fixture got unexpected max_tokens parameter', code: 'fixture-output-cap' } }];
  }
  if (model.startsWith('fixture-transient-') || model.startsWith('fixture-retry-500-')) {
    const failures = transientFailures.get(model) ?? 0;
    const fileRetry = model.startsWith('fixture-retry-500-');
    if (failures < (fileRetry ? 1 : 2)) {
      transientFailures.set(model, failures + 1);
      return [fileRetry ? 500 : 503, { error: { message: 'Fixture temporary failure', type: 'server_error' } }];
    }
  }
  calls.push(model);
  if (embedding) return [200, { object: 'list', model, data: input.input.map((_, index) => ({ object: 'embedding', index, embedding: [0.25, 0.5, 0.7] })), usage: { prompt_tokens: 22, total_tokens: 22 } }];
  const instruction = input.messages[0].content;
  const userContent = input.messages[1].content;
  if (model === 'kimi-k3.1-pro' && (instruction.includes('你正在生成项目计划草案') || instruction.includes('字段 goal、scope、roles'))
      && input.reasoning_effort !== 'low') return [400, { error: { message: 'Expected low effort for structured Kimi generation' } }];
  if (instruction.includes('为企业知识检索改写检索语句')) {
    const context = JSON.parse(userContent);
    return [200, { choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({
      query: (context.previousTurn?.topic ?? context.searchTopic).slice(0, 400)
    }) } }], usage: { prompt_tokens: 100, completion_tokens: 25 } }];
  }
  if (instruction.includes('你是企业知识助手')) {
    const context = JSON.parse(userContent);
    const source = context.sources[0];
    return [200, { choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({
      answer: source ? '已核对知识资料。' + source.text + ' [1]' : '没有足够依据。',
      suggestions: [
        { label: '查看执行步骤', question: '继续核对这项工作的执行步骤和负责人' },
        { label: '对比历史记录', question: '对比同一项目的历史记录' },
        { label: '查找相关案例', question: '继续查找相关项目案例' }
      ]
    }) } }], usage: { prompt_tokens: 100, completion_tokens: 45 } }];
  }
  if (model === 'kimi-k3.1-pro' && input.messages[1].content === 'DLC connection test' && input.reasoning_effort !== 'low') {
    return [400, { error: { message: 'Expected a low-effort Kimi probe' } }];
  }
  if (/润色(?:需求文档|售前方案)区块|起草售前方案区块/.test(instruction)) {
    const context = JSON.parse(input.messages[1].content);
    const source = context.text || context.notes || context.requirement?.fields?.goal;
    if (typeof source !== 'string') return [400, {}];
    const result = model.startsWith('fixture-polish-identical-') ? source
      : model.startsWith('fixture-polish-facts-') ? '保留 20 天记录。' : `润色建议：${source}`;
    return [200, { choices: [{ finish_reason: 'stop', message: { content: result } }],
      usage: { prompt_tokens: 100, completion_tokens: 40 } }];
  }
  if (instruction.includes('只根据提供的资料回答问题')) {
    const context = JSON.parse(userContent);
    return [200, { choices: [{ finish_reason: 'stop', message: { content: context.sources[0].text + ' [1]' } }],
      usage: { prompt_tokens: 100, completion_tokens: 40 } }];
  }
  const fileContext = instruction.includes('输出必须是可解析的 JSON') ? JSON.parse(typeof userContent === 'string' ? userContent : userContent[0].text) : {};
  const recovery = instruction.includes('上次未收到完整 JSON');
  const revised = Boolean(fileContext.previousVersion && fileContext.revisionNotes);
  const content = instruction.includes('拆分可报价的工作包') ? {
    effort: Object.keys(JSON.parse(fileContext.task).roles).map(role => ({
      category: '采购管理', role, daysPerPerson: 2.5,
      basis: JSON.parse(fileContext.task).requirement.fields.goal
    }))
  } : instruction.includes('你正在进行项目计划补问') ? {
    questions: ['哪一天进行交付验收？', '是否有跨团队依赖？']
  } : instruction.includes('你正在生成项目计划草案') ? projectPlan(fileContext.task)
    : instruction.includes('包含 1 至 16 个章节') ? {
    sections: [{ title: revised ? '修订结果' : '交付概要', text: revised ? fileContext.revisionNotes : '确认业务范围，追踪交付与服务指标。' }],
    suggestions: (() => {
      const task = fileContext.task?.startsWith('{') ? JSON.parse(fileContext.task) : {};
      return task.catalog?.length ? [{ code: task.catalog[0].code, quantity: 2 }, { code: 'unknown-item', quantity: 4 }] : [];
    })()
  } : instruction.includes('字段 screens') ? { screens: [
    { key: 'entry', name: '录入采购', description: '填写采购内容', fields: [{ label: '采购说明', type: 'text', required: true }],
      actions: [{ label: '提交复核', target: 'review' }] },
    { key: 'review', name: revised ? '扫码失败重试' : '采购复核', description: revised ? '按修改意见增加重试路径' : '核对采购明细',
      fields: [], actions: [{ label: '重新填写', target: 'entry' }] }
  ] } : instruction.includes('字段 goal、scope、roles') ? {
    goal: '采购须完成采购单复核并保存记录。', scope: '提交、复核、查看结果。', roles: '申请人与复核人权限分离。',
    flows: '提交后进入复核，复核后写入结果。', features: revised ? 'FR-01 以修改意见补充复核记录。' : 'FR-01 记录采购单。',
    exceptions: '校验失败时可重新提交。', acceptance: '每条记录可追溯。', questions: '采购金额上限待确认。'
  } : instruction.includes('字段 pages') ? { pages: [
    { name: '录入采购', body: '填写采购内容', field: '采购说明', action: '提交' },
    { name: '审批采购', body: '核对采购内容', field: '采购说明', action: '批准' },
    { name: '采购结果', body: '显示采购处理结果', field: '已批准', action: '返回' }
  ] } : instruction.includes('字段 tasks') ? { tasks: [
    { name: '采购验收联调', milestone: '验收', owner: '验收负责人', start: '2026-12-01', end: '2026-12-03' }
  ] } : {
    goal: '采购须完成采购单复核并保存记录。', scope: '提交、复核、查看结果。', acceptance: '保留采购编号和审批记录。', questions: '采购金额上限待确认。'
  };
  if (instruction.includes('字段 goal、scope、roles') && fileContext.task?.includes('附件末尾验收规则')) {
    content.acceptance += '已纳入附件末尾验收规则。';
  }
  if (content.sections && fileContext.task?.startsWith('{')) {
    const task = JSON.parse(fileContext.task);
    if (task.finalRequirement) content.sections[0].text += ' ' + task.finalRequirement.fields.goal;
    if (task.document?.outline) content.sections[0].text += ' ' + task.document.outline;
    if (task.document?.approach) content.sections[0].text += ' ' + task.document.approach;
    if (model.startsWith('fixture-high-fidelity-')) {
      if (!task.confirmedPrototype?.pages?.find(page => page.key === 'approval')
          || !fileContext.skills?.some(skill => skill.name === '售前演示 PPT 设计')) {
        return [400, { error: { code: 'missing-prototype-or-slide-skill' } }];
      }
      content.sections[0].screen = 'approval';
    }
  }
  if (content.screens && model.startsWith('fixture-high-fidelity-')) {
    if (!instruction.includes('datasets') || !fileContext.skills?.some(skill => skill.name === '通用高保真原型设计')) {
      return [400, { error: { code: 'missing-prototype-skill' } }];
    }
    Object.assign(content, prototypeSkillFixture(model.includes('-facilities-')));
  }
  if (content.screens) {
    const entry = content.screens[0];
    entry.navigation = true;
    content.screens[1].navigation = true;
    entry.blocks ??= instruction.includes('手机小程序') ? [{
      type: instruction.includes('手机小程序的办理流程') ? 'steps' : 'list',
      title: '采购办理进度', items: [{ label: '录入采购', value: '输入采购需求后提交复核。' }]
    }] : [{ type: 'table', title: '采购清单', columns: ['单号', '状态'], rows: [['CG-001', '待审核'], ['CG-002', '已完成']] }];
    if (fileContext.designReferences?.length) {
      const designs = fileContext.designReferences;
      if (designs.some(item => item.signals.includes('fixture-script-sentinel'))) return [400, { error: { code: 'unexpected-reference-script' } }];
      entry.description += ' 已应用参考布局 ' + designs.map(item => item.note).join(' ');
      if (Array.isArray(userContent) && userContent.some(part => part.type === 'image_url' && part.image_url?.url?.startsWith('data:image/jpeg;base64,'))) {
        entry.description += ' 已读取截图';
      }
    }
  }
  const skill = fileContext.skills?.find(item => /^fixture-skill-v\d$/.test(item.rules));
  if (skill) {
    if (content.goal) content.goal += ` ${skill.rules}`;
    if (content.screens) content.screens[0].description += ` ${skill.rules}`;
    if (content.tasks) content.tasks[0].name += ` ${skill.rules}`;
  }
  let finish = 'stop';
  let rendered = JSON.stringify(content);
  if (model.startsWith('fixture-prototype-page-count-') || model.startsWith('fixture-prototype-timeout-')) {
    const timeoutCase = model.startsWith('fixture-prototype-timeout-');
    if (!content.screens || (timeoutCase && input.timeout !== 360)) {
      return [400, { error: { code: 'fixture-prototype-request' } }];
    }
    if (timeoutCase && !instruction.includes('上次模型调用超时')) return [504, { error: { code: 'fixture-timeout' } }];
    const count = model.startsWith('fixture-prototype-page-count-single-') ? 1 : 28;
    const screens = Array.from({ length: count }, (_, index) => ({
      key: `crm-${index + 1}`, name: `CRM 页面 ${index + 1}`, description: '虚构客户管理流程',
      fields: index === 0 ? Array.from({ length: 12 }, (_, field) => ({ label: `客户字段 ${field + 1}`, type: 'text' })) : [],
      actions: index === 0 && count > 1 ? Array.from({ length: 7 }, (_, action) => ({ label: `查看项目 ${action + 1}`, target: `crm-${count - action}` })) : []
    }));
    rendered = JSON.stringify({ screens });
  }
  if (model.startsWith('fixture-prototype-variants-')) {
    rendered = '以下是原型：\n' + '```json\n' + `{"pages":[
      {"id":"采购_录入","title":"录入采购","body":"第一行
第二行","inputs":[{"title":"申请类型","type":"radio","required":"true","options":[{"label":"新增"},{"label":"补办"}]}],
       "buttons":[{"text":"提交复核","to":{"id":"review_result"}}],
       "blocks":[{"type":"chart"},{"type":"table","name":"采购清单","columns":[{"key":"n","title":"单号"},{"key":"s","title":"状态"}],
          "rows":[{"n":1,"s":"<script>不执行</script>"},["CG-002",],]}]},
      {"id":"review_result","title":"采购复核","summary":"核对采购明细","actions":[{"label":"返回录入","target":"录入采购"}],},
    ],}` + '\n```';
  }
  if (model.startsWith('fixture-prototype-repair-') || model.startsWith('fixture-prototype-invalid-')) {
    const compact = instruction.includes('本轮启用简化结构');
    if (recovery && (instruction.includes('fixture-private-target')
        || (!compact && !instruction.includes('第 1 页缺少名称'))
        || (compact && !instruction.includes('返回内容无法解析为完整 JSON') && !model.startsWith('fixture-prototype-invalid-')))) {
      return [400, { error: { code: 'fixture-wrong-recovery' } }];
    }
    if (!recovery || model.startsWith('fixture-prototype-invalid-')) {
      delete content.screens[0].name;
      content.screens[0].description = 'fixture-private-target';
      rendered = JSON.stringify(content);
    } else if (!compact) rendered = '{"screens": [invalid-json';
  }
  if (model.startsWith('fixture-prototype-directory-')) {
    const partial = model.startsWith('fixture-prototype-directory-partial-');
    delete content.screens[0].navigation;
    delete content.screens[1].navigation;
    if (!partial) delete content.screens[0].actions;
    content.screens[1].actions = [{ label: '导出复核记录', target: 'javascript:fixture-private-target' }];
    content.screens.push({ key: 'help', name: '办理帮助', description: '采购办理说明。' });
    rendered = JSON.stringify(content);
  }
  if (!recovery && model.startsWith('fixture-truncated-')) { finish = 'length'; rendered = '{"screens":['; }
  if (!recovery && model.startsWith('fixture-empty-')) rendered = '   ';
  if (!recovery && model.startsWith('fixture-schema-')) rendered = '{}';
  if (model.startsWith('fixture-always-truncated-')) { finish = 'length'; rendered = '{'; }
  return [200, { id: 'fixture-reply', object: 'chat.completion', created: 1760000000, model,
    choices: [{ index: 0, finish_reason: finish, message: { role: 'assistant', content: rendered } }],
    usage: { prompt_tokens: 100, completion_tokens: 40, total_tokens: 140, prompt_tokens_details: { cached_tokens: 25 } } }];
}

function projectPlan(task) {
  const input = JSON.parse(task);
  const agile = input.mode === 'agile';
  const iteration = agile ? 's1' : undefined;
  const requirements = input.requirements.map(item => item.key);
  const assignees = input.members.slice(0, 2).map(item => item.username);
  return {
    iterations: agile ? [{ key: iteration, name: '首轮交付', start: input.start, end: input.deadline, capacity: input.capacity }] : [],
    tasks: [
      { key: 'prepare', name: '采购验收联调', phase: '验收', milestone: '验收准备', iteration,
        start: input.start, end: input.start, estimatedHours: 12, assignees, requirements },
      { key: 'review', name: '跨团队验收', phase: '验收', milestone: '验收确认', iteration,
        start: input.deadline, end: input.deadline, estimatedHours: 8, assignees, requirements, dependencies: ['prepare'] },
      ...agile ? [{ key: 'backlog', name: '复盘改进', priority: 'low', assignees: [], requirements: [] }] : []
    ]
  };
}

export async function listen({ port, host = '127.0.0.1', stub = false, key = '', onRegister, onUpdate, forwardChat, providerKey }) {
  const routes = new Map();
  const server = createServer(async (request, response) => {
    const send = (status, body, headers = {}) => response.writeHead(status, { 'content-type': 'application/json', ...headers }).end(JSON.stringify(body));
    if (request.url === '/calls') return send(200, calls);
    if (stub && request.headers.authorization !== `Bearer ${key}`) return send(401, {});
    if (providerKey && request.headers.authorization !== `Bearer ${providerKey}`) return send(401, {});
    let data;
    try {
      const parts = [];
      for await (const part of request) parts.push(part);
      data = JSON.parse(Buffer.concat(parts));
    } catch { return send(400, {}); }
    if (stub && request.url === '/model/new') {
      routes.set(data.model_name, { id: data.model_info.id, model: data.litellm_params.model.split('/').at(-1) });
      onRegister?.(data);
      return send(200, { model_name: data.model_name });
    }
    const update = stub && request.method === 'PATCH' && request.url.match(/^\/model\/([^/]+)\/update$/);
    if (update) {
      const route = [...routes.values()].find(entry => entry.id === update[1]);
      if (!route) return send(404, {});
      route.model = data.litellm_params.model.split('/').at(-1);
      onUpdate?.(route.id, data);
      return send(200, {});
    }
    if (request.url !== '/v1/chat/completions' && request.url !== '/v1/embeddings') return send(404, {});
    const model = stub ? routes.get(data.model)?.model : data.model;
    if (!model) return send(404, {});
    if (request.url === '/v1/chat/completions' && forwardChat) {
      try {
        return send(...await forwardChat(model, data));
      } catch {
        return send(502, { error: { code: 'fixture-forward-failed' } });
      }
    }
    const [status, result] = fixtureAnswer(data, model, request.url.endsWith('embeddings'));
    return send(status, result);
  });
  server.listen(port, host);
  await once(server, 'listening');
  return server;
}

if (process.argv.includes('--provider')) await listen({ port: 49152, host: process.env.DLC_FIXTURE_HOST });
if (process.argv.includes('--proxy-stub')) {
  const key = (await readFile(new URL('../.dlc-local/run/gateway-validation-key', import.meta.url), 'utf8')).trim();
  await listen({ port: Number(process.env.DLC_FIXTURE_PORT ?? 49151), stub: true, key });
}
