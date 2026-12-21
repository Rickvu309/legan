import type { Doc, HomeResource, HomeSection } from '../../../../../shared/index.ts'

type ShownResource = { id: string; title: string; url?: string | undefined; doc?: string | undefined }

export function visibleResources(section: Pick<HomeSection, 'items'>, documents: readonly Pick<Doc, 'id' | 'title'>[]): ShownResource[] {
  return section.items.flatMap(item => {
    if ('url' in item && item.url) return [item]
    const doc = documents.find(d => 'doc' in item && d.id === item.doc)
    return doc ? [{ ...item, title: doc.title }] : []
  })
}

export function webLink(value: unknown): URL | null {
  if (typeof value !== 'string' || !/^https?:\/\/[^\s/]/i.test(value.trim())) return null
  try {
    const url = new URL(value.trim())
    if (['https:', 'http:'].includes(url.protocol) && !url.username && !url.password) return url
  } catch {}
  return null
}

export const defaultSection = (sections: readonly HomeSection[]): HomeSection | undefined => sections.find(s => s.id === 'resources') ||
  sections.find(s => s.name.toLowerCase() === 'resources')

export function addResource(sections: HomeSection[], sectionId: string | undefined, item: HomeResource): HomeSection[] {
  if (!sectionId) return [{ id: 'resources', name: 'Resources', items: [item] }, ...sections]
  return sections.map(section => section.id === sectionId && !('doc' in item && item.doc && section.items.some(i => 'doc' in i && i.doc === item.doc))
    ? { ...section, collapsed: false, items: [...section.items, item] } : section)
}

export function moveSection<T extends { id: string }>(sections: T[], id: string, delta: number): T[] {
  const from = sections.findIndex(section => section.id === id)
  const to = from + delta
  if (from < 0 || to < 0 || to >= sections.length) return sections
  const result = [...sections]
  result.splice(to, 0, ...result.splice(from, 1))
  return result
}
