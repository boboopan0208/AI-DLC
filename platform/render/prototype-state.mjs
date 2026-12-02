export function applyChanges(datasets, changes, fields, selection, nextId) {
  const draft = structuredClone(datasets)
  const created = new Map()
  let previous
  const selected = draft[selection?.dataset]?.find(row => row.id === selection.id)
  const resolve = expression => {
    if (typeof expression === 'string') return expression
    if (Object.hasOwn(expression, 'field')) return fields.get(expression.field)
    if (Object.hasOwn(expression, 'record')) return selected?.[expression.record]
    if (Object.hasOwn(expression, 'previous')) return previous?.[expression.previous]
    return created.get(expression.created)
  }
  for (const change of changes) {
    if (!Object.hasOwn(draft, change.dataset) || !['create', 'update'].includes(change.operation)) return null
    const rows = draft[change.dataset]
    const values = Object.fromEntries(Object.entries(change.values).map(([key, expr]) => [key, resolve(expr)]))
    if (Object.values(values).some(value => value === undefined)) return null
    if (change.operation === 'create') {
      previous = { ...values, id: nextId(rows) }
      rows.unshift(previous)
      created.set(change.dataset, previous.id)
    } else {
      const id = change.record === undefined ? (selection?.dataset === change.dataset ? selection.id : undefined) : resolve(change.record)
      const row = rows.find(item => item.id === id)
      if (!row || Object.entries(change.expect ?? {}).some(([key, value]) => row[key] !== value)) return null
      previous = { ...row, ...values, id: row.id }
      rows[rows.indexOf(row)] = previous
    }
  }
  return draft
}
