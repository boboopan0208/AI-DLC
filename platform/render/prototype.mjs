import { createHash } from 'node:crypto'
import { createSSRApp, h } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { applyChanges } from './prototype-state.mjs'

const interaction = `(() => {
  const applyChanges = (${applyChanges.toString()});
  const pages = [...document.querySelectorAll('[data-page]')];
  const history = [];
  const status = document.querySelector('[role=status]');
  const back = document.querySelector('[data-back]');
  const feedback = document.querySelector('[data-feedback]');
  let datasets = JSON.parse(document.body.dataset.records || '{}');
  let selection;
  let serial = 0;
  let current;
  const node = (tag, text) => {
    const element = document.createElement(tag);
    element.textContent = text;
    return element;
  };
  const filter = input => {
    const section = input.closest('.table');
    const value = input.value.trim().toLowerCase();
    let found = false;
    section.querySelectorAll('tbody tr').forEach(row => {
      row.hidden = !row.textContent.toLowerCase().includes(value);
      found ||= !row.hidden;
    });
    section.querySelector('.filter-empty').hidden = found;
  };
  function refresh() {
    document.querySelectorAll('[data-table]').forEach(table => {
      const names = JSON.parse(table.dataset.table || '[]');
      const keys = JSON.parse(table.dataset.keys || '[]');
      const source = table.dataset.dataset;
      const rows = (datasets[source] || []).map(record => {
        const row = node('tr', '');
        keys.forEach((key, index) => {
          const cell = node('td', Object.hasOwn(record, key) ? record[key] : '');
          cell.dataset.column = names[index];
          row.append(cell);
        });
        const cell = node('td', ''); cell.dataset.column = '操作';
        const button = node('button', '选中'); button.type = 'button';
        button.dataset.record = record.id; button.dataset.entity = source;
        button.setAttribute('aria-pressed', String(selection?.dataset === source && selection?.id === record.id));
        cell.append(button); row.append(cell);
        return row;
      });
      table.querySelector('tbody').replaceChildren(...rows);
      filter(table.querySelector('[data-filter]'));
    });
    document.querySelectorAll('[data-chart]').forEach(chart => {
      const rows = datasets[chart.dataset.dataset] || [];
      const values = rows.map(item => Math.max(0, Number(item[chart.dataset.value]) || 0));
      const maximum = Math.max(1, ...values);
      chart.replaceChildren(...rows.map((row, index) => {
        const line = node('div', ''); line.className = 'chart-row';
        const marker = node('meter', ''); marker.max = maximum; marker.value = values[index];
        const title = row[chart.dataset.category] || row.id;
        marker.setAttribute('aria-label', title);
        line.append(node('span', title), marker, node('strong', values[index]));
        return line;
      }));
    });
  }
  function show(key, remember = true) {
    const page = pages.find(item => item.dataset.page === key);
    if (!page || page === current) return;
    if (remember && current) history.push(current.dataset.page);
    current = page;
    for (const item of pages) item.hidden = item !== page;
    for (const link of document.querySelectorAll('a[data-target]')) {
      link.setAttribute('aria-current', link.dataset.target === key ? 'page' : 'false');
    }
    if (back) back.disabled = !history.length;
    status.textContent = page.querySelector('h2').textContent;
    page.querySelector('h2').focus({preventScroll:true});
    window.scrollTo(0, 0);
  }
  document.addEventListener('click', event => {
    const picked = event.target.closest('[data-record]');
    if (picked) {
      selection = { dataset: picked.dataset.entity, id: picked.dataset.record };
      document.querySelectorAll('[data-record]').forEach(item => item.setAttribute('aria-pressed',
        String(item.dataset.entity === selection.dataset && item.dataset.record === selection.id)));
      feedback.textContent = '已选中记录 ' + selection.id;
      return;
    }
    const jump = event.target.closest('[data-target], [data-changes]');
    if (!jump) return;
    event.preventDefault();
    const form = jump.closest('form');
    if (form && !form.reportValidity()) return;
    if (jump.dataset.changes) {
      const fields = new Map([...form.querySelectorAll('[data-field]')].map(input => [input.dataset.field,
        input.type === 'checkbox' ? String(input.checked) : input.value]));
      const next = applyChanges(datasets, JSON.parse(jump.dataset.changes), fields, selection, rows => {
        let id;
        do { id = 'demo-' + (++serial); } while (rows.some(row => row.id === id));
        return id;
      });
      if (!next) { feedback.textContent = '当前记录或状态不符合操作条件，请先选中记录并检查表单。'; return; }
      datasets = next; refresh();
      feedback.textContent = '操作成功 · 已更新演示数据';
    } else feedback.textContent = '';
    if (jump.dataset.target) show(jump.dataset.target);
    const directory = jump.closest('details');
    if (directory) directory.open = false;
  });
  document.addEventListener('submit', event => event.preventDefault());
  back?.addEventListener('click', () => show(history.pop(), false));
  document.querySelectorAll('[data-filter]').forEach(input => input.addEventListener('input', () => filter(input)));
  refresh();
  const initial = location.hash.slice(1);
  show(pages.some(page => page.dataset.page === initial) ? initial : pages[0]?.dataset.page, false);
})();`

const styles = `
*{box-sizing:border-box} [hidden]{display:none!important}
body{margin:0;background:var(--bg);color:var(--text);font:15px/1.55 system-ui,"Microsoft YaHei",sans-serif}
header{display:flex;gap:16px;align-items:center;flex-wrap:wrap;background:var(--card);padding:18px 26px;border-bottom:1px solid var(--edge)}
header h1{font-size:20px;margin:0}header p{margin:0;color:var(--muted);overflow-wrap:anywhere}
.layout{display:grid;grid-template-columns:minmax(155px,230px) minmax(0,1fr);min-height:85vh}
nav{padding:18px;display:grid;align-content:start;gap:7px;background:var(--card)}nav a{padding:9px 10px;border-radius:8px;text-decoration:none;color:var(--text);overflow-wrap:anywhere}nav a[aria-current=page]{background:var(--accent);color:var(--on-accent)}
main{padding:24px;min-width:0}h2{margin:0;font-size:25px}h3{margin:0 0 10px;font-size:15px}.details{color:var(--muted);white-space:pre-wrap;overflow-wrap:anywhere}
.components{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px}
.block,form{padding:16px;border:1px solid var(--edge);border-radius:12px;background:var(--card);min-width:0}
.block.table{grid-column:1/-1}.block ul,.block ol{margin:0;padding:0;list-style:none}.block li{padding:8px 0;border-bottom:1px solid var(--edge);overflow-wrap:anywhere}
.block li:last-child{border:0}.block strong,.block span{display:block}.block span{color:var(--muted)}
.stats ul{display:grid;grid-template-columns:repeat(auto-fit,minmax(115px,1fr));gap:10px}.stats li{border:0;border-left:3px solid var(--signal);padding-left:10px}.stats span{font-size:21px;color:var(--text)}
.steps li{counter-increment:step}.steps li strong:before{content:counter(step) ". ";color:var(--signal)}
form{margin-top:14px}.fields{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}
label{display:grid;gap:4px;font-weight:600}input,textarea,select{max-width:100%;font:inherit;color:var(--text);background:var(--bg);border:1px solid var(--edge);padding:8px;border-radius:7px}textarea{min-height:78px}
.filter{max-width:320px;margin-bottom:12px}.table-wrap{overflow:auto}table{width:100%;border-collapse:collapse}th,td{text-align:left;padding:10px;border-bottom:1px solid var(--edge);overflow-wrap:anywhere}
.actions{display:flex;flex-wrap:wrap;gap:8px;margin-top:12px}.actions:empty,form:not(:has(label,button)){display:none}
button{font:inherit;padding:8px 13px;border-radius:8px;border:1px solid var(--edge);background:var(--card);color:var(--text);cursor:pointer}button[data-target]{border:0;background:var(--accent);color:var(--on-accent)}button:disabled{opacity:.55;cursor:default}
.sr{position:absolute;overflow:hidden;width:1px;height:1px;clip-path:inset(50%)}
.mobile{max-width:460px;min-height:100vh;margin:0 auto;border-inline:1px solid var(--edge)}
.mobile header{padding:12px;position:sticky;top:0;z-index:2}.mobile header h1{flex:1;font-size:17px}.mobile .layout{display:block}.mobile main{padding:14px 14px 80px}
.mobile .components,.mobile .fields{grid-template-columns:1fr}
.mobile .layout>nav{position:fixed;bottom:0;width:min(458px,100%);z-index:2;display:flex;justify-content:space-around;padding:7px;border-top:1px solid var(--edge)}
.mobile nav a{padding:6px;font-size:13px;text-align:center}
.mobile .page-directory nav{position:absolute;right:4px;top:46px;min-width:170px;border:1px solid var(--edge);border-radius:8px}
@media(max-width:680px){.desktop .layout{display:block}.desktop nav{display:flex;overflow:auto}.desktop main{padding:14px}.desktop .components,.desktop .fields{grid-template-columns:1fr}}
.nav-group{margin:14px 0 0;padding-inline:10px;color:var(--muted);font-size:12px;font-weight:700}.nav-group:first-child{margin-top:0}
[data-feedback]{margin:0 0 14px;padding:10px 12px;border-left:3px solid var(--accent);background:var(--card);color:var(--text)}[data-feedback]:empty{display:none}
button[aria-pressed=true]{border-color:var(--accent);color:var(--accent);font-weight:700}
.chart-row{display:grid;grid-template-columns:minmax(65px,1fr) minmax(90px,3fr) auto;gap:12px;align-items:center;padding:.35rem 0}.chart-row meter{width:100%;height:16px;accent-color:var(--accent)}
[data-layout=dialog] form,[data-layout=drawer] form{box-shadow:0 12px 30px #16294b20;border-top:3px solid var(--accent);max-width:850px}
[data-layout=drawer] form{margin-inline-start:auto}[data-layout=dashboard] .stats{grid-column:1/-1}
`

const list = value => Array.isArray(value) ? value : []
const required = field => field.required ? { required: true } : {}
const elementTypes = new Set(['text', 'number', 'date', 'email', 'tel', 'password', 'time', 'url'])
const hex = (value, fallback) => /^#[\da-f]{6}$/i.test(value ?? '') ? value : fallback

function fieldView(field) {
  const attrs = { ...required(field), 'data-field': field.label }
  const input = field.type === 'select'
    ? h('select', attrs, [h('option', { value: '' }, '请选择'), ...list(field.options).map(option => h('option', {}, option))])
    : field.type === 'textarea'
      ? h('textarea', attrs)
      : h('input', { ...attrs, type: field.type === 'checkbox' ? 'checkbox' : elementTypes.has(field.type) ? field.type : 'text' })
  return h('label', {}, [field.label, input])
}

function blockView(block) {
  if (block.type === 'chart') return h('div', { class: 'block' }, [h('h3', {}, block.title),
    h('div', { 'data-chart': '', 'data-dataset': block.dataset, 'data-category': block.category, 'data-value': block.value })])
  const type = ['table', 'steps', 'stats', 'list', 'card', 'status'].includes(block.type) ? block.type : 'list'
  const bound = type === 'table' && block.dataset
  const content = type === 'table' ? [
    h('label', { class: 'filter' }, ['筛选记录', h('input', { type: 'search', 'data-filter': '' })]),
    h('div', { class: 'table-wrap' }, [h('table', {}, [
      h('thead', {}, [h('tr', {}, [...list(block.columns), ...(bound ? ['操作'] : [])].map(column => h('th', { scope: 'col' }, column)))]),
      h('tbody', {}, list(block.rows).map(row => h('tr', {}, list(row).map((cell, index) =>
        h('td', { 'data-column': list(block.columns)[index] }, cell)))))
    ])]),
    h('p', { class: 'filter-empty', hidden: Boolean(block.rows?.length) }, '暂无匹配记录')
  ] : [h(type === 'steps' ? 'ol' : 'ul', {}, list(block.items).map(item =>
    h('li', {}, [h('strong', {}, item.label), h('span', {}, item.value)])))]
  return h('div', { class: ['block', type], ...(bound ? { 'data-table': JSON.stringify(block.columns),
    'data-keys': JSON.stringify(block.columnKeys), 'data-dataset': block.dataset } : {}) }, [h('h3', {}, block.title), ...content])
}

export async function prototypeHtml({ title, source, screens, datasets, theme, style }) {
  if (!Array.isArray(screens) || !screens.length) throw new Error('No valid prototype pages')
  const mobile = style.platform === 'mini-program'
  const ids = new Set(screens.map(screen => screen.key))
  const menu = mobile ? screens.filter(screen => screen.navigation).slice(0, 4) : screens
  const nav = (items, label) => h('nav', { 'aria-label': label }, items.flatMap((page, index) => [
    !mobile && page.group && page.group !== items[index - 1]?.group ? h('p', { class: 'nav-group' }, page.group) : null,
    h('a', { href: '#' + page.key, 'data-target': page.key }, page.name)]))
  const reachable = new Set([screens[0].key, ...menu.map(screen => screen.key)])
  for (let size = 0; size !== reachable.size;) {
    size = reachable.size
    for (const screen of screens) if (reachable.has(screen.key)) {
      for (const action of list(screen.actions)) if (ids.has(action.target)) reachable.add(action.target)
    }
  }
  const app = createSSRApp({ render: () => h('body', {
    class: mobile ? 'mobile' : 'desktop', 'data-platform': style.platform, 'data-preset': style.preset, 'data-palette': style.palette,
    'data-records': JSON.stringify(datasets ?? {})
  }, [
    h('header', {}, [
      mobile ? h('button', { type: 'button', 'data-back': '', disabled: true }, '返回') : null,
      h('h1', {}, title),
      h('p', { class: mobile ? 'sr' : '' }, source),
      mobile && reachable.size < screens.length ? h('details', { class: 'page-directory' },
        [h('summary', {}, '目录'), nav(screens, '页面目录')]) : null
    ]),
    h('div', { class: 'layout' }, [
      menu.length ? nav(menu, '原型页面') : null,
      h('main', {}, [h('p', { class: 'sr', role: 'status' }), h('p', { 'data-feedback': '', 'aria-live': 'polite' }),
        ...screens.map(screen => h('section', { hidden: true, 'data-page': screen.key, 'data-layout': screen.layout || undefined }, [
          h('h2', { tabindex: -1 }, screen.name), h('p', { class: 'details' }, screen.description),
          h('div', { class: 'components' }, list(screen.blocks).map(blockView)),
          h('form', {}, [h('div', { class: 'fields' }, list(screen.fields).map(fieldView)),
            h('div', { class: 'actions' }, list(screen.actions).map(action => {
              const linked = ids.has(action.target)
              const mutates = list(action.mutations).length > 0
              return h('button', { type: 'button', disabled: !linked && !mutates, 'data-target': linked ? action.target : undefined,
                'data-changes': mutates ? JSON.stringify(action.mutations) : undefined }, linked || mutates ? action.label : action.label + '（待连接）')
            }))])
        ]))
      ])
    ])
  ]) })
  const body = await renderToString(app)
  const hash = createHash('sha256').update(interaction).digest('base64')
  const dark = Boolean(theme.dark)
  const colors = `:root{--accent:${hex(theme.primary, '#2056C7')};--signal:${hex(theme.secondary, '#3B82AE')};--bg:${hex(theme.background, '#EDF3FA')};--on-accent:${hex(theme.onAccent, '#FFFFFF')};--card:${dark ? '#1b2540' : '#fff'};--text:${dark ? '#edf2ff' : '#172640'};--muted:${dark ? '#bac7e2' : '#54647e'};--edge:${dark ? '#35415d' : '#dae1ec'}}`
  const head = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'sha256-${hash}'; form-action 'none'; base-uri 'none'"><title>可交互原型</title><style>${colors}${styles}</style></head>`
  return head + body.replace('</body>', `<script>${interaction}</script></body>`) + '</html>'
}
