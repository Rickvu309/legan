// Store references, not copies of documents. Changes to access, title or
// location take effect on the next render, including after a delete and undo.
export function visibleResources(section, documents) {
  return section.items.flatMap(item => {
    if (item.url) return [item]
    const doc = documents.find(d => d.id === item.doc)
    return doc ? [{ ...item, title: doc.title }] : []
  })
}

export function webLink(value) {
  if (typeof value !== 'string' || !/^https?:\/\/[^\s/]/i.test(value.trim())) return null
  try {
    const url = new URL(value.trim())
    if (['https:', 'http:'].includes(url.protocol) && !url.username && !url.password) return url
  } catch { /* The form reports the error next to the field. */ }
  return null
}

// The main Add menu has a stable destination even when someone reorders the sections.
export const defaultSection = sections => sections.find(s => s.id === 'resources') ||
  sections.find(s => s.name.toLowerCase() === 'resources')

export function addResource(sections, sectionId, item) {
  if (!sectionId) return [{ id: 'resources', name: 'Resources', items: [item] }, ...sections]
  return sections.map(section => section.id === sectionId && !(item.doc && section.items.some(i => i.doc === item.doc))
    ? { ...section, collapsed: false, items: [...section.items, item] } : section)
}

export function moveSection(sections, id, delta) {
  const from = sections.findIndex(section => section.id === id)
  const to = from + delta
  if (from < 0 || to < 0 || to >= sections.length) return sections
  const result = [...sections]
  result.splice(to, 0, ...result.splice(from, 1))
  return result
}
