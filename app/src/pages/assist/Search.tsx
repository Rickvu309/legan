import { useCallback, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { Avatar, Button, Collection, EmptyState, FilterBar, Icon, IconButton, Input, Menu, Popover, Select, StatusIcon, Toggle, VirtualList, useHotkey, usePopover } from '../../design-system/index.ts'
import { navigate } from '../../lib/router.ts'
import { actions } from '../../shell/actions.ts'
import { update, useStore } from '../../lib/store.ts'
import type { AppState } from '../../lib/store.ts'
import { STATUS_TYPES, ageText, highlightParts, searchAll, searchTypes } from './match.ts'

type SearchView = AppState['searchView']
type ListFilter = SearchView['filters'][number]
type Hit = ReturnType<typeof searchAll>[number]
type Row = { type: string; id: string; title: string } & Partial<Omit<Hit, 'type' | 'id' | 'title'>>
type Option = { value: string; label: string; icon?: string; iconNode?: ReactNode }
type Definition = { id: string; label: string; icon: string; options: Option[] }

const ICON: Record<string, string> = { reviews: 'file', documents: 'docRow', projects: 'project', initiatives: 'initiatives', chats: 'railWorkbench' }
const ORDERS = [{ value: 'relevance', label: 'Most relevant' }, { value: 'updated', label: 'Last updated' }, { value: 'created', label: 'Last created' }]
const teamIcon = (t: AppState['teams'][number]) => (t.id === 'fin' ? 'finance' : t.icon) || 'teamClient'
const urlFor = (q: string, type: string) => {
  const p = new URLSearchParams()
  if (q) p.set('q', q)
  if (type && type !== 'all') p.set('type', type)
  const s = p.toString()
  return '/search' + (s ? '?' + s : '')
}

function Hl({ text, q }: { text: string; q: string }) {
  return <>{highlightParts(text, q).map((p, i) => p.hit ? <mark key={i}>{p.t}</mark> : p.t)}</>
}

const rowKey = (item: Row) => item.type + item.id

const PAUSE = 150

export function Search({ query }: { query: { q?: string; type?: string } }) {
  const q = (query.q || '').trim()
  const state = useStore(s => s)
  const { finding } = actions
  const found = useMemo(() => finding?.(state, '/search'), [finding, state.settings.features, state.requirements, state.blueprints, state.factoryRevisions, state.workOrders, state.workAttempts, state.testCases, state.testRuns, state.feedback, state.feedbackThemes, state.projects])
  const types = useMemo(() => searchTypes(found), [found])
  const typesById = useMemo(() => new Map(types.map(t => [t.id, t])), [types])
  const teamsById = useMemo(() => new Map(state.teams.map(t => [t.id, t])), [state.teams])
  const type = typesById.has(query.type ?? '') ? query.type! : 'all'
  const view = state.searchView
  const filters = useMemo(() => view.filters ?? [], [view.filters])
  const order = view.order ?? 'relevance'
  const recents = state.recents
  const resultsId = useId()
  const input = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const [text, setText] = useState(q)
  const [chosen, setChosen] = useState<string | null>(null)
  const filterMenu = usePopover<HTMLButtonElement>()
  const displayMenu = usePopover<HTMLButtonElement>()

  const typed = text.trim()
  const [term, setTerm] = useState(q)
  const shownTerm = useRef(q)
  const showTerm = useCallback((words: string) => {
    if (words !== shownTerm.current && list.current) list.current.scrollTop = 0
    shownTerm.current = words
    setTerm(words)
  }, [])
  useEffect(() => {
    if (!typed) { showTerm(''); return undefined }
    const t = setTimeout(() => showTerm(typed), PAUSE)
    return () => clearTimeout(t)
  }, [typed, showTerm])
  const settled = term === typed

  const hits = useMemo(() => term ? searchAll(state, term, { found, type, done: view.done, filters, order }) : [],
    [found, state.issues, state.reviews, state.session.me, state.projects, state.initiatives, state.documents, state.people, state.teams, state.runs, state.agentSessions, state.agent, term, type, view.done, filters, order])
  const recentRows: Row[] = recents.length ? [...recents.map(item => ({ type: 'recent', id: item, title: item })), { type: 'clear', id: 'clear', title: 'Clear history' }] : []
  const [held, setHeld] = useState(hits)
  useEffect(() => { if (settled || hits.length) setHeld(hits) }, [hits, settled])
  const live = typed ? (settled ? hits : held) : []
  const rows: Row[] = typed ? live : recentRows
  const active = chosen === null ? -1 : rows.findIndex(row => rowKey(row) === chosen)
  const expanded = rows.length > 0
  const none = type === 'all' ? `No results for “${term}”` : `No ${typesById.get(type)!.noun} match “${term}”`
  const said = !typed || !settled ? '' : hits.length ? `${hits.length} ${hits.length === 1 ? 'result' : 'results'}` : none
  const [announced, setAnnounced] = useState('')
  useEffect(() => { if (!typed || settled) setAnnounced(said) }, [said, typed, settled])
  const answered = Boolean(typed && term)
  const missed = useMemo(() => {
    if (!answered || hits.length) return false
    const inAll = type !== 'all' ? searchAll(state, term, { found, done: view.done, filters }).length : 0
    return {
      all: inAll,
      filters: filters.length > 0,
      done: !view.done && searchAll(state, term, { found, type, done: true, filters }).length > 0,
    }
  }, [answered, hits.length, type, state.issues, state.reviews, state.session.me, state.projects, state.initiatives, state.documents, state.people, state.teams, state.runs, state.agentSessions, state.agent, term, found, view.done, filters])

  useEffect(() => { setText(q); showTerm(q) }, [q, showTerm])
  useEffect(() => { setChosen(null) }, [term, typed === '', type, view])
  useEffect(() => { input.current?.focus() }, [])
  useEffect(() => { list.current?.querySelector('.as-s-row.active, .as-s-recent.active')?.scrollIntoView({ block: 'nearest' }) }, [active])

  const set = (nq: string, nt: string = type) => navigate(urlFor(nq, nt), { replace: true })
  const remember = (t: string) => { if (t) update(s => ({ recents: [t, ...s.recents.filter(x => x !== t)].slice(0, 6) })) }
  const commit = (value: string) => {
    const t = value.trim()
    remember(t)
    showTerm(t)
    set(t)
  }
  const open = (item: Row | undefined) => {
    if (!item) return
    if (item.type === 'clear') { update({ recents: [] }); input.current?.focus(); return }
    if (item.type === 'recent') { setText(item.title); commit(item.title); input.current?.focus(); return }
    commit(typed)
    navigate(item.to!)
  }
  const clear = () => { setText(''); set(''); input.current?.focus() }
  const setView = (changes: Partial<SearchView>) => update(s => ({ searchView: { ...s.searchView, ...changes } }))
  const setFilters = (fn: (filters: ListFilter[]) => ListFilter[]) => update(s => ({ searchView: { ...s.searchView, filters: fn(s.searchView.filters ?? []) } }))

  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) return
    if (expanded && e.key === 'ArrowDown') { e.preventDefault(); setChosen(rowKey(rows[Math.min(rows.length - 1, active + 1)]!)) }
    else if (expanded && e.key === 'ArrowUp') { e.preventDefault(); setChosen(rowKey(rows[active < 0 && chosen !== null ? rows.length - 1 : Math.max(0, active - 1)]!)) }
    else if (e.key === 'Enter') { e.preventDefault(); if (chosen === null) commit(text); else open(rows[active]) }
    else if (e.key === 'Escape') { e.preventDefault(); e.currentTarget.blur() }
  }
  useHotkey('escape', () => navigate('/issues'))
  useHotkey('f', () => filterMenu.show())

  const people = [{ id: 'legan', name: state.agent?.name || 'Legan' }, ...state.people]
  const on = (key: string, val: string) => filters.some(f => f.key === key && f.val === val)
  const personOptions = people.map(p => ({ value: p.id, label: p.name, iconNode: <Avatar id={p.id} size={16} /> }))
  const definitions = [
    { id: 'team', label: 'Team', icon: 'teams', options: state.teams.map(t => ({ value: t.id, label: t.name, icon: teamIcon(t) })) },
    { id: 'statusType', label: 'Status type', icon: 'statusTodo', options: STATUS_TYPES.map(s => ({ value: s.id, label: s.label, iconNode: <StatusIcon status={s.status} /> })) },
    { id: 'lead', label: 'Assignee / Lead', icon: 'user', options: personOptions },
    { id: 'creator', label: 'Creator', icon: 'person', options: personOptions },
  ].map((d: Definition) => ({ ...d, options: d.options.map(o => ({ ...o, checked: on(d.id, o.value) })) }))
  const addFilter = (def: Definition, option: Option) => setFilters(list => list.some(f => f.key === def.id && f.val === option.value)
    ? list.filter(f => !(f.key === def.id && f.val === option.value))
    : [...list, { id: def.id + ':' + option.value, key: def.id, val: option.value, field: def.label, fieldIcon: def.icon, operator: 'is', value: option.label }])
  const filterItems = definitions.flatMap((d, i) => [
    ...(i === 2 ? [{ separator: true }] : []),
    { id: d.id, label: d.label, icon: d.icon, submenuSearch: d.options.length > 6, submenuWidth: 200,
      submenu: d.options.map(o => ({ id: String(o.value), label: o.label, icon: o.icon, iconNode: o.iconNode, checked: o.checked, onSelect: () => addFilter(d, o) })) },
  ])
  const shown = filters.map(f => ({ ...f, valueNode: definitions.find(d => d.id === f.key)?.options.find(o => o.value === f.val)?.iconNode }))

  return (
    <Collection className="as-search" label="Search in" tabs={types} value={type} onChange={id => set(typed, id)}
      resultsRef={list} title={<>
        <Icon name="asSearch14" />
        <Input bare ref={input} value={text} placeholder="Search…" aria-label="Search"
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
          availableFilters={definitions} onAdd={(_, def, option) => addFilter(def as Definition, option as Option)}
          onToggleOperator={(id, operator) => setFilters(l => l.map(f => f.id === id ? { ...f, operator: operator as ListFilter['operator'] } : f))}
          onClear={() => setFilters(() => [])} />
      )}>
      {filterMenu.open && (
        <Menu anchor={filterMenu.anchor} onClose={filterMenu.close} align="end" width={184}
          search placeholder="Add filter…" searchShortcut="F" items={filterItems} />
      )}
      {displayMenu.open && (
        <Popover anchor={displayMenu.anchor} onClose={displayMenu.close} align="end" width={302} className="as-s-display" label="Display options">
          <div className="dpop">
            <div className="dpop-section">
              <div className="dpop-row">
                <span className="dpop-row-label">Ordering</span>
                <Select size="sm" value={order} ariaLabel="Ordering" options={ORDERS} onChange={v => setView({ order: v as SearchView['order'] })} />
              </div>
              <div className="dpop-row">
                <span className="dpop-row-label" aria-hidden="true">Include completed</span>
                <Toggle label="Include completed" checked={!!view.done} onChange={v => setView({ done: v })} />
              </div>
            </div>
          </div>
        </Popover>
      )}

      <p className="sr-only" role="status" aria-live="polite">{announced}</p>
      <div className="as-s-body" id={resultsId} role={expanded ? 'listbox' : undefined} tabIndex={expanded ? 0 : undefined} aria-label={expanded ? (typed ? 'Search results' : 'Recent searches') : undefined}>
        {!typed && !rows.length && (
          <EmptyState illustration="search" variant="compact" title="Search" text={'Find ' + types.slice(1).map(t => t.noun).join(', ').replace(/, ([^,]+)$/, ', and $1')} />
        )}
        {missed && (
          <EmptyState variant="inline" title={none}
            text={!missed.all && !missed.filters && !missed.done ? 'Check the spelling or try fewer words.' : undefined}
            action={missed.filters ? <Button size="sm" onClick={() => setFilters(() => [])}>Clear filters</Button>
              : missed.all ? <Button size="sm" onClick={() => { set(typed, 'all'); input.current?.focus() }}>{`Show ${missed.all} ${missed.all === 1 ? 'result' : 'results'} in All`}</Button>
                : missed.done ? <Button size="sm" onClick={() => setView({ done: true })}>Include completed</Button> : undefined} />
        )}
        {expanded && !typed && <h3 className="as-s-head" aria-hidden="true">Recent searches</h3>}
        {expanded && <VirtualList key={term} items={rows} itemKey={rowKey} activeKey={rows[active] && rowKey(rows[active])} uneven itemHeight={40} renderItem={(item, i, position) => {
          const sel = i === active
          const pick = { ...position, id: resultsId + '-' + i, role: 'option', 'aria-selected': sel, onMouseMove: () => active !== i && setChosen(rowKey(item)), onClick: () => open(item) }
          if (!typed) {
            return (
              <div key={rowKey(item)} {...pick} className={'as-s-recent' + (item.type === 'clear' ? ' clear' : '') + (sel ? ' active' : '')}>
                <Icon name={item.type === 'clear' ? 'close' : 'asSearch14'} /><span className="as-s-term">{item.title}</span>
              </div>
            )
          }
          const team = item.team ? teamsById.get(item.team) : undefined
          const { record } = item
          const context = record ? [record.key, record.words(), record.place].filter(Boolean).join(', ') : item.context || item.ref
          return (
            <div key={rowKey(item)} {...pick} className={'as-s-row' + (item.match ? ' has-match' : '') + (sel ? ' active' : '')}>
              <span className="as-s-kind">{record?.kind ?? typesById.get(item.type)!.kind}</span>
              <span className="as-s-icon" title={item.state}>{item.type === 'issues' ? <StatusIcon status={item.status} /> : <Icon name={record?.icon ?? ICON[item.type]!} />}</span>
              <span className="as-s-main">
                <span className="as-s-title">
                  <span className="as-s-name"><Hl text={item.title} q={term} /></span>
                  {context && <span className={'as-s-ctx' + (item.excerpt ? ' excerpt' : '')}>{!item.excerpt && <Icon name="chevronRight" />}<span className="as-s-ctx-text">{context}</span></span>}
                </span>
                {item.match && <span className="as-s-match"><Hl text={item.match} q={term} /></span>}
              </span>
              <span className="as-s-team">{team && <><Icon name={teamIcon(team)} /><span className="as-s-team-name">{team.name}</span></>}</span>
              <span className="as-s-time">{ageText(item.updated)}</span>
            </div>
          )
        }} />}
      </div>
    </Collection>
  )
}
