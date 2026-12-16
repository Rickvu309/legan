import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { Avatar, Button, Collection, EmptyState, FilterBar, Icon, IconButton, Input, Menu, Popover, Select, Skeleton, StatusIcon, Toggle, useHotkey, usePopover } from '../../design-system'
import { navigate } from '../../lib/router.js'
import { update, useStore } from '../../lib/store.js'
import { STATUS_TYPES, TYPES, ageText, highlightParts, searchAll } from './match.js'

const ICON = { reviews: 'file', documents: 'docRow', projects: 'project', initiatives: 'initiatives' }
const ORDERS = [{ value: 'relevance', label: 'Most relevant' }, { value: 'updated', label: 'Last updated' }, { value: 'created', label: 'Last created' }]
const SKELETON = [168, 112, 182, 128, 96, 160, 120, 140, 104, 176, 132, 88]
const teamIcon = t => (t.id === 'fin' ? 'finance' : t.icon) || 'teamClient'
const urlFor = (q, type) => {
  const p = new URLSearchParams()
  if (q) p.set('q', q)
  if (type && type !== 'all') p.set('type', type)
  const s = p.toString()
  return '/search' + (s ? '?' + s : '')
}

// The text around a match stays plain text: wrapped in elements, its edge spaces drop out of the row's accessible name.
function Hl({ text, q }) {
  return <>{highlightParts(text, q).map((p, i) => p.hit ? <mark key={i}>{p.t}</mark> : p.t)}</>
}

// Linear's search: typing edits the query and Enter runs it. Results are one flat list of typed rows.
export function Search({ query }) {
  const q = (query.q || '').trim()
  const type = TYPES.some(t => t.id === query.type) ? query.type : 'all'
  const state = useStore(s => s)
  const view = state.searchView
  const filters = useMemo(() => view.filters ?? [], [view.filters])
  const order = view.order ?? 'relevance'
  const recents = state.recents
  const resultsId = useId()
  const input = useRef(null)
  const list = useRef(null)
  const [text, setText] = useState(q)
  const [active, setActive] = useState(-1)
  const filterMenu = usePopover()
  const displayMenu = usePopover()

  // A run shows Linear's skeleton for a moment before the rows, the way a fetch would.
  const run = q && q + '\n' + type
  const [ran, setRan] = useState(null)
  const loading = !!q && ran !== run
  useEffect(() => {
    if (!run) return
    const t = setTimeout(() => setRan(run), 150)
    return () => clearTimeout(t)
  }, [run])

  const hits = useMemo(() => q ? searchAll(state, q, { type, done: view.done, filters, order }) : [],
    [state.issues, state.reviews, state.session.me, state.projects, state.initiatives, state.documents, state.people, state.teams, q, type, view.done, filters, order])
  const rows = q ? hits : recents.length ? [...recents.map(term => ({ type: 'recent', id: term, title: term })), { type: 'clear', id: 'clear', title: 'Clear History' }] : []
  const expanded = !loading && rows.length > 0
  const missed = q && !loading && !hits.length && {
    all: type !== 'all',
    filters: filters.length > 0,
    done: !view.done && searchAll(state, q, { type, done: true, filters }).length > 0,
  }

  useEffect(() => { setText(q) }, [q])
  useEffect(() => { setActive(-1) }, [q, type, view])
  useEffect(() => { input.current?.focus() }, [])
  useEffect(() => { list.current?.querySelector('.as-s-row.active, .as-s-recent.active')?.scrollIntoView({ block: 'nearest' }) }, [active])

  const set = (nq, nt = type) => navigate(urlFor(nq, nt), { replace: true })
  const commit = term => {
    const t = term.trim()
    if (t) update(s => ({ recents: [t, ...s.recents.filter(x => x !== t)].slice(0, 6) }))
    set(t)
  }
  const open = item => {
    if (!item) return
    if (item.type === 'clear') { update({ recents: [] }); input.current?.focus(); return }
    if (item.type === 'recent') { setText(item.title); commit(item.title); input.current?.focus(); return }
    navigate(item.to)
  }
  const clear = () => { setText(''); set(''); input.current?.focus() }
  const setView = changes => update(s => ({ searchView: { ...s.searchView, ...changes } }))
  const setFilters = fn => update(s => ({ searchView: { ...s.searchView, filters: fn(s.searchView.filters ?? []) } }))

  const onKey = e => {
    if (e.nativeEvent.isComposing) return
    if (expanded && e.key === 'ArrowDown') { e.preventDefault(); setActive(a => Math.min(rows.length - 1, a + 1)) }
    else if (expanded && e.key === 'ArrowUp') { e.preventDefault(); setActive(a => Math.max(0, a - 1)) }
    else if (e.key === 'Enter') { e.preventDefault(); text.trim() === q && active >= 0 ? open(rows[active]) : commit(text) }
    // The first Escape leaves the field with the query kept; the next one leaves search.
    else if (e.key === 'Escape') { e.preventDefault(); e.currentTarget.blur() }
  }
  useHotkey('escape', () => navigate('/issues'))
  useHotkey('f', () => filterMenu.show())

  const people = [{ id: 'legan', name: state.agent?.name || 'Legan' }, ...state.people]
  const on = (key, val) => filters.some(f => f.key === key && f.val === val)
  const personOptions = people.map(p => ({ value: p.id, label: p.name, iconNode: <Avatar id={p.id} size={16} /> }))
  const definitions = [
    { id: 'team', label: 'Team', icon: 'teams', options: state.teams.map(t => ({ value: t.id, label: t.name, icon: teamIcon(t) })) },
    { id: 'statusType', label: 'Status type', icon: 'statusTodo', options: STATUS_TYPES.map(s => ({ value: s.id, label: s.label, iconNode: <StatusIcon status={s.status} /> })) },
    { id: 'lead', label: 'Assignee / Lead', icon: 'user', options: personOptions },
    { id: 'creator', label: 'Creator', icon: 'person', options: personOptions },
  ].map(d => ({ ...d, options: d.options.map(o => ({ ...o, checked: on(d.id, o.value) })) }))
  const addFilter = (def, option) => setFilters(list => list.some(f => f.key === def.id && f.val === option.value)
    ? list.filter(f => !(f.key === def.id && f.val === option.value))
    : [...list, { id: def.id + ':' + option.value, key: def.id, val: option.value, field: def.label, fieldIcon: def.icon, operator: 'is', value: option.label }])
  const filterItems = definitions.flatMap((d, i) => [
    ...(i === 2 ? [{ separator: true }] : []),
    { id: d.id, label: d.label, icon: d.icon, submenuSearch: d.options.length > 6, submenuWidth: 200,
      submenu: d.options.map(o => ({ id: String(o.value), label: o.label, icon: o.icon, iconNode: o.iconNode, checked: o.checked, onSelect: () => addFilter(d, o) })) },
  ])
  const shown = filters.map(f => ({ ...f, valueNode: definitions.find(d => d.id === f.key)?.options.find(o => o.value === f.val)?.iconNode }))

  const teams = state.teams
  return (
    <Collection className="as-search" label="Search in" tabs={TYPES} value={type} onChange={id => set(q, id)}
      resultsRef={list} title={<>
        <Icon name="asSearch14" />
        <Input bare ref={input} value={text} placeholder="Search issues, projects, and documents…" aria-label="Search"
          role="combobox" aria-expanded={expanded} aria-autocomplete="list" aria-controls={expanded ? resultsId : undefined}
          aria-activedescendant={expanded && rows[active] ? resultsId + '-' + active : undefined}
          onChange={e => { setText(e.target.value); if (!e.target.value.trim() && q) set('') }} onKeyDown={onKey} />
        {text && <IconButton icon="close" label="Clear search" onClick={clear} />}
      </>}
      tools={<>
        <IconButton ref={filterMenu.ref} icon="filter" kind="secondary" label="Filter" keys="F" pressed={filterMenu.open || filters.length > 0} onClick={filterMenu.toggle} />
        <IconButton ref={displayMenu.ref} icon="display" kind="secondary" label="Display options" pressed={displayMenu.open} onClick={displayMenu.toggle} />
      </>}
      filters={filters.length > 0 && (
        <FilterBar className="as-s-filters" filters={shown} onRemove={id => setFilters(l => l.filter(f => f.id !== id))}
          availableFilters={definitions} onAdd={(_, def, option) => addFilter(def, option)}
          onToggleOperator={(id, operator) => setFilters(l => l.map(f => f.id === id ? { ...f, operator } : f))}
          onClear={() => setFilters(() => [])} />
      )}>
      {filterMenu.open && (
        <Menu anchor={filterMenu.anchor} onClose={filterMenu.close} align="end" width={184}
          search placeholder="Add Filter…" searchShortcut="F" items={filterItems} />
      )}
      {displayMenu.open && (
        <Popover anchor={displayMenu.anchor} onClose={displayMenu.close} align="end" width={302} className="as-s-display" label="Display options">
          <div className="dpop">
            <div className="dpop-section">
              <div className="dpop-row">
                <span className="dpop-row-label">Ordering</span>
                <Select size="sm" value={order} ariaLabel="Ordering" options={ORDERS} onChange={v => setView({ order: v })} />
              </div>
              <div className="dpop-row">
                <span className="dpop-row-label" aria-hidden="true">Include completed</span>
                <Toggle label="Include completed" checked={!!view.done} onChange={v => setView({ done: v })} />
              </div>
            </div>
          </div>
        </Popover>
      )}

      <div className="as-s-body" id={resultsId} role={expanded ? 'listbox' : undefined} aria-label={expanded ? (q ? 'Search results' : 'Recent searches') : undefined}>
        {loading && (
          <div className="as-s-skeleton" role="status" aria-label="Searching">
            {SKELETON.map((w, i) => <div key={i} className="as-s-skel"><Skeleton shape="rect" width={16} height={16} radius={4} /><Skeleton width={w} /><Skeleton className="as-s-skel-end" width={28} /></div>)}
          </div>
        )}
        {!q && !rows.length && (
          <EmptyState illustration="search" variant="compact" title="Search" text="Find issues, projects, initiatives, documents, and reviews" />
        )}
        {missed && (
          <EmptyState variant="inline" title={type === 'all' ? `No results for “${q}”` : `No ${TYPES.find(t => t.id === type).noun} match “${q}”`}
            text={!missed.all && !missed.filters && !missed.done ? 'Check the spelling or try fewer words.' : undefined}>
            {missed.all && <Button size="sm" onClick={() => { set(q, 'all'); input.current?.focus() }}>Search all types</Button>}
            {missed.filters && <Button size="sm" onClick={() => setFilters(() => [])}>Clear filters</Button>}
            {missed.done && <Button size="sm" onClick={() => setView({ done: true })}>Include completed</Button>}
          </EmptyState>
        )}
        {expanded && !q && <h3 className="as-s-head" aria-hidden="true">Recent searches</h3>}
        {expanded && rows.map((item, i) => {
          const sel = i === active
          const pick = { id: resultsId + '-' + i, role: 'option', 'aria-selected': sel, onMouseMove: () => active !== i && setActive(i), onClick: () => open(item) }
          if (!q) {
            return (
              <div key={item.type + item.id} {...pick} className={'as-s-recent' + (item.type === 'clear' ? ' clear' : '') + (sel ? ' active' : '')}>
                <Icon name={item.type === 'clear' ? 'close' : 'asSearch14'} /><span className="as-s-term">{item.title}</span>
              </div>
            )
          }
          const team = teams.find(t => t.id === item.team)
          return (
            <div key={item.type + item.id} {...pick} className={'as-s-row' + (sel ? ' active' : '')}>
              {type === 'all' && <span className="as-s-kind">{TYPES.find(t => t.id === item.type).kind}</span>}
              <span className="as-s-icon" title={item.state}>{item.type === 'issues' ? <StatusIcon status={item.status} /> : <Icon name={ICON[item.type]} />}</span>
              <span className="as-s-title">
                <span className="as-s-name"><Hl text={item.title} q={q} /></span>
                {item.context && <span className="as-s-ctx"><Icon name="chevronRight" />{item.context}</span>}
              </span>
              <span className="as-s-team">{item.ref ? item.ref : team && <><Icon name={teamIcon(team)} /><span className="as-s-team-name">{team.name}</span></>}</span>
              <span className="as-s-time">{ageText(item.updated)}</span>
            </div>
          )
        })}
      </div>
    </Collection>
  )
}
