import { useEffect, useRef, useState } from 'react'
import { CommandMenu, type CommandItem } from '../../../app/src/design-system/commandMenu.ts'
import { createSearch, FILTERS, stepFilter } from './ask.ts'
import type { SearchHit, Segment, TabFilter } from './results.ts'

const { load: loadPagefind, ask } = createSearch()
export { loadPagefind }

function configureSearch(filters: HTMLDivElement | null) {
  const input = filters?.closest('[role=dialog]')?.querySelector<HTMLInputElement>('[role=combobox]')
  if (!input) return
  input.enterKeyHint = 'search'
  input.autocapitalize = 'none'
  input.setAttribute('autocorrect', 'off')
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
  const [attempt, retry] = useState(0)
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
        const hits = await ask(term, tab)
        if (id === run.current) setState({ status: 'done', query: term, hits })
      } catch {
        if (id === run.current) setState({ status: 'failed' })
      }
    }, 120)
    return () => clearTimeout(timer)
  }, [query, tab, attempt])

  const hits = state.status === 'done' ? state.hits : []
  const empty = state.status === 'failed' ? 'Search could not load. Check your connection and try again.'
    : state.status === 'done' ? `No results for “${state.query}”`
    : state.status === 'searching' ? 'Searching…'
    : 'Type to search the docs'

  const toolbar = (
    <>
      <div ref={configureSearch} className="docs-search-filters" role="radiogroup" aria-label="Search in" onKeyDown={event => {
        if (event.key === 'Enter') event.stopPropagation()
        if (event.altKey || event.ctrlKey || event.metaKey) return
        const next = stepFilter(tab, event.key, getComputedStyle(event.currentTarget).direction === 'rtl')
        if (!next) return
        event.preventDefault()
        event.stopPropagation()
        setTab(next)
        event.currentTarget.querySelectorAll('button')[FILTERS.indexOf(next)]?.focus()
      }}>
        {FILTERS.map(choice => (
          <button key={choice} type="button" role="radio" aria-checked={choice === tab} tabIndex={choice === tab ? 0 : -1}
            className="docs-search-filter" onClick={() => setTab(choice)}>{choice}</button>
        ))}
      </div>
      {state.status === 'failed' && <button type="button" className="btn secondary docs-search-retry" onKeyDown={event => {
        if (event.key === 'Enter') event.stopPropagation()
      }} onClick={event => {
        event.currentTarget.closest('[role=dialog]')?.querySelector<HTMLInputElement>('[role=combobox]')?.focus()
        retry(n => n + 1)
      }}>Try again</button>}
    </>
  )

  return (
    <CommandMenu open={open} onClose={onClose} items={items(hits)} filter={false} label="Search the docs"
      placeholder="Search the docs" emptyText={empty} toolbar={toolbar} onQueryChange={setQuery} className="docs-search" />
  )
}
