import { useEffect, useRef, useState } from 'react'
import { CommandMenu, type CommandItem } from '../../../app/src/design-system/commandMenu.ts'
import { filtersFor, TABS, toHit, type PagefindData, type SearchHit, type Segment, type TabFilter } from './results.ts'

interface PagefindResult {
  id: string
  data: () => Promise<PagefindData>
}

interface Pagefind {
  options: (options: Record<string, unknown>) => Promise<void>
  init: () => Promise<void>
  search: (query: string, options?: { filters?: Record<string, string> }) => Promise<{ results: PagefindResult[] } | null>
}

const LIMIT = 8
const PAGEFIND_URL = '/pagefind/pagefind.js'
let loading: Promise<Pagefind> | undefined

export function loadPagefind() {
  loading ??= (async () => {
    const pagefind: Pagefind = await import(PAGEFIND_URL)
    await pagefind.options({ excerptLength: 22 })
    await pagefind.init()
    return pagefind
  })()
  loading.catch(() => { loading = undefined })
  return loading
}

function Excerpt({ parts }: { parts: Segment[] }) {
  if (!parts.length) return null
  return <span className="docs-search-excerpt">{parts.map((part, i) => part.mark ? <mark key={i}>{part.text}</mark> : part.text)}</span>
}

function items(hits: SearchHit[]): CommandItem[] {
  const go = (url: string) => () => { location.assign(url) }
  return hits.flatMap(hit => [
    {
      id: hit.url,
      label: hit.title,
      onSelect: go(hit.url),
      content: (
        <span className="docs-search-hit">
          {hit.crumbs.length > 0 && <span className="docs-search-crumbs">{hit.crumbs.join(' › ')}</span>}
          <span className="docs-search-title">{hit.title}</span>
          <Excerpt parts={hit.excerpt} />
        </span>
      ),
    },
    ...hit.sections.map(section => ({
      id: section.url,
      label: `${hit.title}: ${section.title}`,
      onSelect: go(section.url),
      iconNode: <span className="docs-search-hash" aria-hidden="true">#</span>,
      content: (
        <span className="docs-search-hit docs-search-section">
          <span className="docs-search-heading">{section.title}</span>
          <Excerpt parts={section.excerpt} />
        </span>
      ),
    })),
  ])
}

type State = { status: 'idle' } | { status: 'searching' } | { status: 'done'; query: string; hits: SearchHit[] } | { status: 'failed' }

export function SearchMenu({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [query, setQuery] = useState('')
  const [tab, setTab] = useState<TabFilter>('All')
  const [state, setState] = useState<State>({ status: 'idle' })
  const run = useRef(0)

  const [wasOpen, setWasOpen] = useState(open)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) setQuery('')
  }

  useEffect(() => {
    const term = query.trim()
    const id = ++run.current
    if (!term) { setState({ status: 'idle' }); return }
    setState(current => current.status === 'done' ? current : { status: 'searching' })
    const timer = setTimeout(async () => {
      try {
        const pagefind = await loadPagefind()
        const found = await pagefind.search(term, { filters: filtersFor(tab) })
        if (!found || id !== run.current) return
        const data = await Promise.all(found.results.slice(0, LIMIT).map(result => result.data()))
        if (id === run.current) setState({ status: 'done', query: term, hits: data.map(entry => toHit(entry)) })
      } catch {
        if (id === run.current) setState({ status: 'failed' })
      }
    }, 120)
    return () => clearTimeout(timer)
  }, [query, tab])

  const hits = state.status === 'done' ? state.hits : []
  const empty = state.status === 'failed' ? 'Search could not load. Check your connection and try again.'
    : state.status === 'done' ? `No results for “${state.query}”`
    : state.status === 'searching' ? 'Searching…'
    : 'Type to search the docs'

  const toolbar = (
    <div className="docs-search-filters" role="radiogroup" aria-label="Search in">
      {(['All', ...TABS] as TabFilter[]).map(choice => (
        <button key={choice} type="button" role="radio" aria-checked={choice === tab} className="docs-search-filter" onClick={() => setTab(choice)}>{choice}</button>
      ))}
    </div>
  )

  return (
    <CommandMenu open={open} onClose={onClose} items={items(hits)} filter={false} label="Search the docs"
      placeholder="Search the docs" emptyText={empty} toolbar={toolbar} onQueryChange={setQuery} className="docs-search" />
  )
}
