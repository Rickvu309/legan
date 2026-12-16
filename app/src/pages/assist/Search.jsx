import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { Collection, Kbd, Input, Button, EmptyState, Icon, IconButton, StatusIcon, Menu, usePopover } from '../../design-system'
import { navigate } from '../../lib/router.js'
import { update, useStore } from '../../lib/store.js'
import { TYPES, group, highlightParts, searchAll, searchable } from './match.js'

const ICON = { search: 'clock', reviews: 'file', documents: 'docRow', projects: 'project', initiatives: 'initiatives' }
const urlFor = (q, type) => {
  const p = new URLSearchParams()
  if (q) p.set('q', q)
  if (type && type !== 'all') p.set('type', type)
  const s = p.toString()
  return '/search' + (s ? '?' + s : '')
}

function Hl({ text, q }) {
  return <>{highlightParts(text, q).map((p, i) => p.hit ? <mark key={i}>{p.t}</mark> : <span key={i}>{p.t}</span>)}</>
}

export function Search({ query }) {
  const q = query.q || ''
  const type = TYPES.some(t => t.id === query.type) ? query.type : 'all'
  const state = useStore(s => s)
  const view = state.searchView
  const recents = state.recents
  const resultsId = useId()
  const input = useRef(null)
  const list = useRef(null)
  const [active, setActive] = useState(0)
  const filterMenu = usePopover()
  const displayMenu = usePopover()

  const filters = { type, team: view.team, done: view.done }
  const hits = useMemo(() => searchAll(state, q, filters), [state.issues, state.reviews, state.session.me, state.projects, state.initiatives, state.documents, state.people, state.teams, q, type, view])
  // Before anything is typed, the list holds recent searches and recently opened records, the way Linear's search does.
  const pool = useMemo(() => q ? [] : searchable(state, filters), [state.issues, state.reviews, state.session.me, state.projects, state.initiatives, state.documents, state.people, state.teams, q, type, view])
  const recentResults = state.recentResults ?? []
  const groups = useMemo(() => {
    if (q) return view.grouped ? group(hits) : [{ type: 'flat', label: null, items: hits }]
    const opened = recentResults.map(r => pool.find(e => e.type === r.type && e.id === r.id)).filter(Boolean)
    return [
      { type: 'searches', label: 'Recent searches', items: recents.map(term => ({ type: 'search', id: term, title: term, meta: [] })) },
      { type: 'opened', label: 'Recently opened', items: opened },
    ].filter(g => g.items.length)
  }, [q, hits, view.grouped, pool, recents, recentResults])
  const flat = useMemo(() => groups.flatMap(g => g.items), [groups])
  const expanded = flat.length > 0
  const noun = TYPES.find(t => t.id === type).noun
  // A fresh workspace has nothing to search; a seeded one with no history gets a quiet hint instead.
  const nothing = !q && !flat.length && !searchable(state, { type }).length
  const missed = q && !flat.length && {
    all: type !== 'all',
    team: view.team !== 'all',
    done: !view.done && searchAll(state, q, { ...filters, done: true }).length > 0,
  }
  const teamKey = state.teams[0]?.key

  useEffect(() => { setActive(0) }, [q, type, view])
  useEffect(() => { input.current?.focus() }, [])
  useEffect(() => { list.current?.querySelector('.as-s-row.active')?.scrollIntoView({ block: 'nearest' }) }, [active])

  const set = (nq, nt = type) => navigate(urlFor(nq, nt), { replace: true })
  const remember = term => { const t = term.trim(); if (t) update(s => ({ recents: [t, ...s.recents.filter(x => x !== t)].slice(0, 6) })) }
  const rememberOpened = item => update(s => ({ recentResults: [{ type: item.type, id: item.id }, ...(s.recentResults ?? []).filter(r => r.type !== item.type || r.id !== item.id)].slice(0, 5) }))
  const open = item => {
    if (!item) return
    if (item.type === 'search') { set(item.title); input.current?.focus(); return }
    remember(q)
    rememberOpened(item)
    navigate(item.to)
  }
  const close = () => { if (q) { set(''); input.current?.focus() } else navigate('/issues') }
  const widen = changes => { update({ searchView: { ...view, ...changes } }); input.current?.focus() }

  const onKey = e => {
    if (e.nativeEvent.isComposing) return
    if (expanded && e.key === 'ArrowDown') { e.preventDefault(); setActive(a => Math.min(flat.length - 1, a + 1)) }
    else if (expanded && e.key === 'ArrowUp') { e.preventDefault(); setActive(a => Math.max(0, a - 1)) }
    else if (e.key === 'Enter') { e.preventDefault(); expanded ? open(flat[active]) : remember(q) }
    else if (e.key === 'Escape') { e.preventDefault(); close() }
  }

  const teams = state.teams
  let n = -1
  return (
    <Collection className="as-search" label="Search in" tabs={TYPES} value={type} onChange={id => set(q, id)}
      resultsRef={list} title={<>
        <Icon name="asSearch12" />
        <Input bare ref={input} value={q} placeholder="Search issues, projects, and documents…" aria-label="Search"
          role="combobox" aria-expanded={expanded} aria-autocomplete="list" aria-controls={expanded ? resultsId : undefined}
          aria-activedescendant={expanded && flat[active] ? resultsId + '-' + active : undefined} onChange={e => set(e.target.value)} onKeyDown={onKey} />
        {q && <IconButton size="sm" label="Clear search" onClick={close}><Kbd>⎋</Kbd></IconButton>}
      </>}
      tools={<>
        {q && flat.length > 0 && <span className="as-count">{flat.length} {flat.length === 1 ? 'result' : 'results'}</span>}
        <IconButton ref={filterMenu.ref} icon="filter" kind="secondary" label="Filter" pressed={filterMenu.open || view.team !== 'all'} onClick={filterMenu.toggle} />
        <IconButton ref={displayMenu.ref} icon="display" kind="secondary" label="Display" pressed={displayMenu.open} onClick={displayMenu.toggle} />
      </>}
      footer={(q || expanded) && (
        <footer className="as-s-foot">
          {expanded && <><Kbd>↑</Kbd><Kbd>↓</Kbd><span>Move</span><Kbd>↵</Kbd><span>{q ? 'Open' : 'Select'}</span></>}
          {q && <><Kbd>⎋</Kbd><span>Clear</span></>}
          {!q && recents.length > 0 && <Button kind="ghost" size="sm" className="as-s-foot-end" onClick={() => { update({ recents: [] }); input.current?.focus() }}>Clear recent searches</Button>}
        </footer>
      )}>
      {filterMenu.open && (
        <Menu anchor={filterMenu.anchor} onClose={filterMenu.close} align="end" width={216}
          items={[{ header: 'Team' }, { id: 'all', label: 'All teams', checked: view.team === 'all', onSelect: () => update({ searchView: { ...view, team: 'all' } }) },
            ...teams.map(t => ({ id: t.id, label: t.name, checked: view.team === t.id, onSelect: () => update({ searchView: { ...view, team: t.id } }) }))]} />
      )}
      {displayMenu.open && (
        <Menu anchor={displayMenu.anchor} onClose={displayMenu.close} align="end" width={216}
          items={[{ header: 'Results' },
            { id: 'grouped', label: 'Group by type', checked: view.grouped, keepOpen: true, onSelect: () => update({ searchView: { ...view, grouped: !view.grouped } }) },
            { id: 'done', label: 'Show completed issues', checked: view.done, keepOpen: true, onSelect: () => update({ searchView: { ...view, done: !view.done } }) }]} />
      )}

      <div className="as-s-body" id={resultsId} role={expanded ? 'listbox' : undefined} aria-label={expanded ? (q ? 'Search results' : 'Recent') : undefined}>
        {!q && !expanded && (
          nothing
            ? <EmptyState variant="compact" title={type === 'all' ? 'Nothing to search yet' : `No ${noun} to search yet`}
                text={`Once your workspace has ${type === 'all' ? 'issues, projects or documents' : noun}, you can find them here.`} />
            : <EmptyState variant="compact" title={type === 'all' ? 'Type to find issues, projects, documents and reviews' : `Type to find ${noun}`}
                text={`Matches titles, IDs${teamKey ? ` like ${teamKey}-1` : ''}, descriptions and team names.`} />
        )}
        {missed && (
          <EmptyState variant="inline" title={type === 'all' ? `No results for “${q}”` : `No ${noun} match “${q}”`}
            text={!missed.all && !missed.team && !missed.done ? 'Check the spelling or try fewer words.' : undefined}>
            {missed.all && <Button size="sm" onClick={() => { set(q, 'all'); input.current?.focus() }}>Search all types</Button>}
            {missed.team && <Button size="sm" onClick={() => widen({ team: 'all' })}>Clear team filter</Button>}
            {missed.done && <Button size="sm" onClick={() => widen({ done: true })}>Show completed issues</Button>}
          </EmptyState>
        )}
        {expanded && groups.map(g => (
          <section key={g.type} role="group" aria-label={g.label || 'Results'}>
            {g.label && <h3 className="as-s-group" aria-hidden="true">{g.label}</h3>}
            {g.items.map(item => {
              const i = ++n
              const sel = i === active
              return (
                <div key={item.type + item.id} id={resultsId + '-' + i} className={'as-s-row' + (sel ? ' active' : '')} role="option" aria-selected={sel} onMouseMove={() => active !== i && setActive(i)} onClick={() => open(item)}>
                  <span className="as-s-lead">
                    <span className="as-s-icon">{item.type === 'issues' ? <StatusIcon status={item.status} /> : <Icon name={ICON[item.type]} />}</span>
                    {item.code && <span className="as-s-id">{item.code}</span>}
                    <span className="as-s-title"><Hl text={item.title} q={q} /></span>
                  </span>
                  <span className="as-s-meta">{item.meta.map((m, k) => <span key={k}>{m}</span>)}</span>
                  {sel && <span className="as-s-open">{item.type === 'search' ? 'Search' : 'Open'}<Kbd>↵</Kbd></span>}
                </div>
              )
            })}
          </section>
        ))}
      </div>
    </Collection>
  )
}
