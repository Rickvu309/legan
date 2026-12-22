export interface PagefindSubResult {
  title: string
  url: string
  excerpt: string
  anchor?: { element: string; id: string; text?: string }
}

export interface PagefindData {
  url: string
  excerpt: string
  meta: Record<string, string | undefined>
  filters?: Record<string, string[] | undefined>
  sub_results?: PagefindSubResult[]
}

export interface Segment {
  text: string
  mark: boolean
}

export interface SearchSection {
  url: string
  title: string
  excerpt: Segment[]
}

export interface SearchHit {
  url: string
  title: string
  crumbs: string[]
  excerpt: Segment[]
  sections: SearchSection[]
}

export const TABS = ['Docs', 'Learn', 'Use Cases'] as const
export type TabFilter = 'All' | (typeof TABS)[number]

const entities: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }

export function decode(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, name: string) => {
    if (name[0] === '#') {
      const code = name[1].toLowerCase() === 'x' ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10)
      return Number.isFinite(code) ? String.fromCodePoint(code) : whole
    }
    return entities[name.toLowerCase()] ?? whole
  })
}

export function segments(excerpt: string): Segment[] {
  const out: Segment[] = []
  const pattern = /<mark>([\s\S]*?)<\/mark>/g
  let last = 0
  for (const match of excerpt.matchAll(pattern)) {
    if (match.index > last) out.push({ text: decode(excerpt.slice(last, match.index).replace(/<[^>]*>/g, '')), mark: false })
    out.push({ text: decode(match[1].replace(/<[^>]*>/g, '')), mark: true })
    last = match.index + match[0].length
  }
  if (last < excerpt.length) out.push({ text: decode(excerpt.slice(last).replace(/<[^>]*>/g, '')), mark: false })
  return out.filter(part => part.text)
}

const clean = (url: string) => url.replace(/\/index\.html(?=$|#)/, '/').replace(/\.html(?=$|#)/, '').replace(/(.)\/(?=$|#)/, '$1')

export function toHit(data: PagefindData, maxSections = 3): SearchHit {
  const url = clean(data.url)
  const tab = data.filters?.tab?.[0]
  const group = data.meta.group
  const sections = (data.sub_results ?? [])
    .filter(sub => sub.anchor?.id && clean(sub.url) !== url)
    .slice(0, maxSections)
    .map(sub => ({ url: clean(sub.url), title: decode(sub.title), excerpt: segments(sub.excerpt) }))
  return {
    url,
    title: decode(data.meta.title ?? url),
    crumbs: [tab, group].filter((part): part is string => !!part),
    excerpt: sections.length ? [] : segments(data.excerpt),
    sections,
  }
}

export const filtersFor = (tab: TabFilter) => (tab === 'All' ? {} : { tab })
