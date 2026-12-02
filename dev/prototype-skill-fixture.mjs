export function prototypeSkillFixture(facilities) {
  const domain = facilities
    ? { input: '报修单', output: '维修工单', review: '完工验收', initial: '待派工', transitioned: '已派工', pending: '待验收', done: '验收通过', label: '三楼照明' }
    : { input: '销售线索', output: '客户档案', review: '报价审批', initial: '待转化', transitioned: '已转化', pending: '待审批', done: '已审批', label: '示例客户' };
  const dataset = (name, key) => ({ title: name, type: 'table', dataset: key,
    columns: [{ key: 'name', label: '名称' }, { key: 'status', label: '状态' }] });
  const move = (dataset, before, status, extra = {}) => ({
    dataset, operation: 'update', expect: { status: before }, values: { status, ...extra }
  });
  return {
    datasets: {
      incoming: [{ id: 'i-1', name: domain.label, status: domain.initial, points: '3' }],
      records: [],
      approvals: [{ id: 'a-1', name: domain.review, status: domain.pending }]
    },
    screens: [
      { key: 'entry', name: domain.input, group: '受理', layout: 'list', navigation: true,
        blocks: [dataset(domain.input, 'incoming')],
        actions: [{ label: facilities ? '派发维修工单' : '转化为客户', target: 'record', mutations: [
          { dataset: 'records', operation: 'create', values: { name: { record: 'name' }, status: '新建' } },
          move('incoming', domain.initial, domain.transitioned, { recordId: { created: 'records' } })
        ] }] },
      { key: 'record', name: domain.output, group: '交付', layout: 'detail', navigation: true,
        blocks: [dataset(domain.output, 'records')],
        actions: [{ label: '进入' + domain.review, target: 'approval' }] },
      { key: 'approval', name: domain.review, group: '交付', layout: 'workflow', navigation: true,
        blocks: [dataset(domain.review, 'approvals')],
        actions: [{ label: '通过', mutations: [move('approvals', domain.pending, domain.done)] }] },
      { key: 'dashboard', name: '运营概览', group: '运营', layout: 'dashboard', navigation: true,
        blocks: [{ type: 'chart', title: '工作量', dataset: 'incoming', category: 'name', value: 'points' }] }
    ]
  };
}
