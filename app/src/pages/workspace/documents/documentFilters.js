// Within a field, selection is a union. Across fields, each condition must hold.
// A field may read several values, like a created and an updated date.
export function filterDocuments(documents, filters, fields) {
  return documents.filter(doc => filters.every(({ id, values, exclude }) => {
    if (id === 'title') return doc.title.toLowerCase().includes(values[0].trim().toLowerCase())
    const field = fields.find(f => f.id === id)
    if (!field) return true
    const read = [field.read(doc)].flat()
    return values.some(v => read.includes(v)) !== !!exclude
  }))
}

export function toggleDocumentFilter(filters, id, value) {
  const current = filters.find(f => f.id === id)
  if (!current) return [...filters, { id, values: [value] }]
  const values = current.values.includes(value)
    ? current.values.filter(v => v !== value)
    : [...current.values, value]
  return values.length ? filters.map(f => f === current ? { ...f, values } : f) : filters.filter(f => f !== current)
}

// A matching page keeps its parent pages in the list for context. Those
// parents come back separately so the list can show them as non-matching.
export function withParents(matched, documents) {
  const byId = new Map(documents.map(doc => [doc.id, doc]))
  const ids = new Set(matched.map(doc => doc.id))
  const context = new Set()
  for (const doc of matched) {
    for (let parent = byId.get(doc.parent); parent && !ids.has(parent.id) && !context.has(parent.id); parent = byId.get(parent.parent)) {
      context.add(parent.id)
    }
  }
  return { rows: documents.filter(doc => ids.has(doc.id) || context.has(doc.id)), context }
}
