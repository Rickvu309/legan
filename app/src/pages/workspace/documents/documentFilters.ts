import type { DocumentFilter } from '../../../../../shared/index.ts'

type Search = (query: string) => (text: string) => boolean

type FilterField<D> = { id: string; read: (doc: D) => unknown }

export function documentOptions<D, O extends { value: string }>(documents: readonly D[], field: FilterField<D> & { options: readonly O[] }) {
  const values = new Set(documents.flatMap(doc => field.read(doc)))
  return field.options.filter(option => values.has(option.value))
}

export function filterDocuments<D extends { title: string }>(documents: readonly D[], filters: readonly DocumentFilter[], fields: readonly FilterField<D>[], findsIn: Search): D[] {
  return documents.filter(doc => filters.every(({ id, values, exclude }) => {
    if (id === 'title') return !values[0]!.trim() || findsIn(values[0]!.trim())(doc.title)
    const field = fields.find(f => f.id === id)
    if (!field) return true
    const read: unknown[] = [field.read(doc)].flat()
    return values.some(v => read.includes(v)) !== !!exclude
  }))
}

export function toggleDocumentFilter(filters: readonly DocumentFilter[], id: string, value: string): DocumentFilter[] {
  const current = filters.find(f => f.id === id)
  if (!current) return [...filters, { id, values: [value] }]
  const values = current.values.includes(value)
    ? current.values.filter(v => v !== value)
    : [...current.values, value]
  return values.length ? filters.map(f => f === current ? { ...f, values } : f) : filters.filter(f => f !== current)
}

export function withParents<D extends { id: string; parent?: string | undefined }>(matched: readonly D[], documents: readonly D[]) {
  const byId = new Map<string | undefined, D>(documents.map(doc => [doc.id, doc]))
  const ids = new Set(matched.map(doc => doc.id))
  const context = new Set<string>()
  for (const doc of matched) {
    for (let parent = byId.get(doc.parent); parent && !ids.has(parent.id) && !context.has(parent.id); parent = byId.get(parent.parent)) {
      context.add(parent.id)
    }
  }
  return { rows: documents.filter(doc => ids.has(doc.id) || context.has(doc.id)), context }
}
