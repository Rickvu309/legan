// Within a field, selection is a union. Across fields, each condition must hold.
export function filterDocuments(documents, filters, fields) {
  return documents.filter(doc => filters.every(({ id, values, exclude }) => {
    if (id === 'title') return doc.title.toLowerCase().includes(values[0].trim().toLowerCase())
    const field = fields.find(f => f.id === id)
    return !field || values.includes(field.read(doc)) !== !!exclude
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
