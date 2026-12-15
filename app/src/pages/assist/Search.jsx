import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { Collection, Kbd, Input, Button, EmptyState, Icon, IconButton, StatusIcon, Menu, usePopover } from '../../design-system'
import { navigate } from '../../lib/router.js'
import { update, useStore } from '../../lib/store.js'
import { GROUPS, TYPES, group, highlightParts, searchAll } from './match.js'

const ICON = { reviews: 'file', documents: 'docRow', projects: 'project', initiatives: 'initiatives' }
const urlFor = (q, type) => {
  const p = new URLSearchParams()
  if (q) p.set('q', q)
  if (type && type !== 'all') p.set('type', type)
  const s = p.toString()
  return '/search' + (s ? '?' + s : '')
}

// Linear's search drawing: a lens over isometric tiles. Strokes follow the text color.
const SearchArt = () => (
  <svg className="as-s-art" width="120" height="90" viewBox="0 0 120 90" fill="none" role="img" aria-label="Magnifier over tiles">
    <g stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round">
      <path d="M48 62l12-7 12 7-12 7z" style={{ fill: 'var(--panel)' }} />
      <path d="M64 56l12-7 12 7-12 7z" style={{ fill: 'var(--panel)' }} />
      <path d="M56 70l12-7 12 7-12 7z" style={{ fill: 'var(--panel)' }} />
      <path d="M48 62v3l12 7 12-7v-3M56 70v3l12 7 12-7v-3M64 56v3l12 7 12-7v-3" />
      <ellipse cx="70" cy="34" rx="25" ry="16" style={{ fill: 'var(--raised)' }} />
      <ellipse cx="70" cy="34" rx="20" ry="12" style={{ fill: 'var(--hover-raised)' }} />
      <path d="M58 30l12 7M64 26l14 8M76 28l-12 8" strokeOpacity=".45" />
      <path d="M48 43L30 54c-1.6 1-1.2 3 .8 3.2l2.4-.2 19-11" style={{ fill: 'var(--raised)' }} />
    </g>
  </svg>
)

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

  const hits = useMemo(() => searchAll(state, q, { type, team: view.team, done: view.done }), [state.issues, state.reviews, state.session.me, state.projects, state.initiatives, state.documents, state.people, state.teams, q, type, view])
  const groups = useMemo(() => view.grouped ? group(hits) : [{ type: 'flat', label: null, items: hits }], [hits, view.grouped])
  const flat = useMemo(() => groups.flatMap(g => g.items), [groups])
  const expanded = !!q && flat.length > 0
  const noun = TYPES.find(t => t.id === type).noun

  useEffect(() => { setActive(0) }, [q, type, view])
  useEffect(() => { input.current?.focus() }, [])
  useEffect(() => { list.current?.querySelector('.as-s-row.active')?.scrollIntoView({ block: 'nearest' }) }, [active])

  const set = (nq, nt = type) => navigate(urlFor(nq, nt), { replace: true })
  const remember = term => { const t = term.trim(); if (t) update(s => ({ recents: [t, ...s.recents.filter(x => x !== t)].slice(0, 6) })) }
  const open = item => { if (!item) return; remember(q); navigate(item.to) }
  const close = () => { if (q) { set(''); input.current?.focus() } else navigate('/issues') }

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
      footer={q && (
        <footer className="as-s-foot">
          {flat.length > 0 && <><Kbd>↑</Kbd><Kbd>↓</Kbd><span>Move</span><Kbd>↵</Kbd><span>Open</span></>}
          <Kbd>⎋</Kbd><span>Clear</span>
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

      <div className="as-s-body" id={resultsId} role={expanded ? 'listbox' : undefined} aria-label={expanded ? 'Search results' : undefined}>
        {!q && (
          <EmptyState illustration={<SearchArt />} title="Search" text="Find issues, projects, initiatives, documents, and reviews"
            after={recents.length > 0 && (
              <div className="as-recents">
                <div className="as-recents-head"><span>Recent searches</span><button onClick={() => update({ recents: [] })}>Clear</button></div>
                {recents.map(r => <button key={r} className="as-recent" onClick={() => { set(r); input.current?.focus() }}><Icon name="clock" />{r}</button>)}
              </div>
            )} />
        )}
        {q && flat.length === 0 && (
          <EmptyState illustration={<SearchArt />} title={'No matching ' + noun} text={type === 'all' ? 'Check the spelling or try different words' : 'Check the spelling or search all types'}>
            {type !== 'all' && <Button kind="primary" onClick={() => { set(q, 'all'); input.current?.focus() }}>Search all types</Button>}
            <Button kind={type === 'all' ? 'primary' : 'secondary'} onClick={close}>Clear search</Button>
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
                  {sel && <span className="as-s-open">Open<Kbd>↵</Kbd></span>}
                </div>
              )
            })}
          </section>
        ))}
      </div>
    </Collection>
  )
}
