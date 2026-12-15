import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Button, IconButton, Icon, Tabs, EmptyState, EmptyChord, Avatar, Collapse, openDialog, toast, Tooltip, useHotkey, Panel, Crumbs, GroupHead, SelectionBar, FilterBar } from '../../design-system'
import { navigate } from '../../lib/router.js'
import { useStore, update } from '../../lib/store.js'
import { actions } from '../../shell/actions.js'
import './icons.js'
import './issues-list.css'
import {
  defaultPrefs, setPrefs, setFilters, applyFilters, myIssuesFor, teamIssuesFor, visibleIssues, nest, groupIssues, valueLabel,
  FILTER_FIELDS, REVIEW_STATES, DUE_OPTIONS,
} from './model.js'
import { PROP_MENUS } from './PropMenus.jsx'
import { FilterMenu } from './FilterMenu.jsx'
import { DisplayMenu } from './DisplayMenu.jsx'
import { Insights, Details } from './SidePanels.jsx'
import { Board } from './Board.jsx'
import { Row, RowMenu, ActivityFeed, SaveViewDialog, noAnchor } from './Parts.jsx'
import { applyToIssues } from './model.js'

const EMPTY = []
const MY_TABS = [{ id: 'assigned', label: 'Assigned' }, { id: 'created', label: 'Created' }, { id: 'subscribed', label: 'Subscribed' }, { id: 'activity', label: 'Activity' }]
const TEAM_TABS = [{ id: 'active', label: 'Active' }, { id: 'backlog', label: 'Backlog' }, { id: 'all', label: 'All issues' }]
const BOARD_TABS = [{ id: 'all', label: 'All issues' }, { id: 'active', label: 'Active board' }]
// Linear's empty states: the issue status discs, a title, then what the view holds and when issues show up in it
const EMPTY_COPY = {
  assigned: ['Assigned issues', 'Issues assigned to you show up here. Add a task or client request and Legan drafts the first step.'],
  created: ['Created issues', 'Issues you create show up here, whoever works on them.'],
  subscribed: ['Subscribed issues', 'Issues you follow show up here. Subscribe to an issue to keep up with its changes.'],
  activity: ['Activity', 'Changes and comments on your issues show up here.'],
  active: ['Active issues', 'Active issues represent work that is currently in flight or should be worked on next. There are currently no active issues in this team. Once an issue moves to the Todo or In Progress state, it will show up here.'],
  backlog: ['Backlog', 'The backlog holds issues that are not planned yet. There are currently no backlog issues in this team.'],
  all: ['Issues', 'Issues track the work your team does for clients. There are no issues in this team yet.'],
}
const BULK = [['status', 'Status', 'issue', 'S'], ['assignee', 'Assign', 'person', 'A'], ['priority', 'Priority', 'ilPriority', 'P'], ['labels', 'Labels', 'ilLabels', 'L'], ['due', 'Due date', 'calendar', 'D'], ['project', 'Project', 'project', '⇧ P']]
const PLURAL = { owner: 'owners', prepared: 'people', creator: 'creators', review: 'states', labels: 'labels', project: 'projects', due: 'dates' }

function GroupGlyph({ g }) {
  if (g.person) return <Avatar id={g.person} size={16} />
  if (g.dot) return <span className="il-gdot" style={{ background: g.dot }} />
  if (g.icon) return <Icon name={g.icon} />
  return null
}

export function IssuesPage({ mode, params, query }) {
  const teamId = mode === 'team' ? params.id : null
  const scope = mode === 'my' ? 'my' : 'team:' + teamId
  const issues = useStore(s => s.issues)
  const people = useStore(s => s.people)
  const labels = useStore(s => s.labels)
  const projects = useStore(s => s.projects)
  const teams = useStore(s => s.teams)
  const activity = useStore(s => s.activity)
  const favorites = useStore(s => s.favorites)
  const list = useStore(s => s.issuesList)
  const team = teams.find(t => t.id === teamId)
  const ctx = useMemo(() => ({ people, labels, projects, teams }), [people, labels, projects, teams])

  const prefs = useMemo(() => ({ ...defaultPrefs(scope), ...(list?.prefs?.[scope] || {}) }), [list, scope])
  const filters = list?.filters?.[scope] || EMPTY
  const view = query.view === 'board' || query.view === 'list' ? query.view : prefs.view
  const board = view === 'board'
  const tabIds = (mode === 'my' ? MY_TABS : board ? BOARD_TABS : TEAM_TABS).map(t => t.id)
  const tab = tabIds.includes(query.tab) ? query.tab : mode === 'my' ? 'assigned' : board ? 'active' : 'all'

  const go = useCallback((next, opts) => {
    const q = { ...(query.tab ? { tab: query.tab } : {}), ...(query.view ? { view: query.view } : {}), ...next }
    const qs = Object.entries(q).filter(([, v]) => v != null).map(([k, v]) => `${k}=${v}`).join('&')
    navigate((mode === 'my' ? '/issues' : `/team/${teamId}/issues`) + (qs ? '?' + qs : ''), opts)
  }, [query.tab, query.view, mode, teamId])
  const setPrefsHere = useCallback(changes => {
    setPrefs(scope, changes)
    if (typeof changes !== 'function' && changes.view && query.view) go({ view: changes.view }, { replace: true })
  }, [scope, go, query.view])

  const base = useMemo(() => mode === 'my' ? myIssuesFor(tab, issues) : teamIssuesFor(tab, issues, teamId), [mode, tab, issues, teamId])
  const shown = useMemo(() => visibleIssues(base, { filters, prefs, tab, team: mode === 'team' }), [base, filters, prefs, tab, mode])
  const { top, children } = useMemo(() => nest(shown, prefs.subIssues && !board), [shown, prefs.subIssues, board])
  const boardTop = prefs.subIssues ? shown : top
  const hiddenCount = board ? applyFilters(base, filters).length - boardTop.length : 0

  const groups = useMemo(() => {
    if (tab === 'activity') return []
    if (board) {
      return groupIssues(boardTop, prefs.grouping === 'none' ? 'status' : prefs.grouping, ctx, { board: true })
    }
    return groupIssues(top, prefs.grouping, ctx)
  }, [tab, board, boardTop, top, prefs.grouping, ctx])

  // ----- selection, focus, expansion -----
  const [sel, setSel] = useState(() => new Set())
  const [focusId, setFocusId] = useState(null)
  const anchorRef = useRef(null)
  const hoverRef = useRef(null)
  const rowEls = useRef({})
  useEffect(() => { setSel(new Set()); setFocusId(null); anchorRef.current = null }, [scope, tab, view])

  // render model: heads, sub-heads and rows
  const model = useMemo(() => {
    const out = []
    // rows under a collapsed group stay in the model (hidden) so the group can animate closed
    const pushIssue = (i, depth, last, hidden) => {
      out.push({ type: 'row', issue: i, depth, last, hidden })
      const kids = children[i.id] || []
      kids.forEach((c, k) => pushIssue(c, depth + 1, k === kids.length - 1, hidden))
    }
    for (const g of groups) {
      const key = prefs.grouping + ':' + g.key
      if (g.label != null) out.push({ type: 'head', g, key })
      const shut = g.label != null && !!prefs.collapsed[key]
      if (prefs.subGrouping !== 'none' && prefs.subGrouping !== prefs.grouping) {
        for (const sg of groupIssues(g.items, prefs.subGrouping, ctx)) {
          out.push({ type: 'sub', g: sg, key: key + '/' + sg.key, hidden: shut })
          sg.items.forEach(i => pushIssue(i, 0, false, shut || !!prefs.collapsed[key + '/' + sg.key]))
        }
      } else g.items.forEach(i => pushIssue(i, 0, false, shut))
    }
    return out
  }, [groups, prefs.grouping, prefs.subGrouping, prefs.collapsed, children, ctx])
  const flat = useMemo(() => board ? boardTop : model.filter(m => m.type === 'row' && !m.hidden).map(m => m.issue), [model, board, boardTop])
  const flatIds = useMemo(() => flat.map(i => i.id), [flat])
  const selIds = useMemo(() => flatIds.filter(id => sel.has(id)), [flatIds, sel])

  const toggleSel = id => setSel(s => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n })
  const rangeTo = id => {
    const a = flatIds.indexOf(anchorRef.current ?? focusId ?? id), b = flatIds.indexOf(id)
    if (a < 0 || b < 0) return toggleSel(id)
    const [lo, hi] = a < b ? [a, b] : [b, a]
    setSel(s => new Set([...s, ...flatIds.slice(lo, hi + 1)]))
  }
  const select = (e, issue) => {
    if (e.shiftKey) rangeTo(issue.id)
    else { toggleSel(issue.id); anchorRef.current = issue.id }
    setFocusId(issue.id)
  }

  // ----- menus -----
  const [menu, setMenu] = useState(null)
  const targetsFor = id => (sel.has(id) && sel.size > 1 ? selIds : [id])
  const openProp = (kind, anchor, issue) => setMenu({ kind, anchor, ids: issue ? targetsFor(issue.id) : selIds })
  const onContext = (e, issue) => { e.preventDefault(); setMenu({ kind: 'row', anchor: noAnchor(e.clientX, e.clientY), ids: targetsFor(issue.id) }) }
  const closeMenu = () => setMenu(null)
  const isFav = id => favorites.some(f => f.kind === 'issue' && f.id === id)
  const toggleFav = ids => {
    const all = ids.every(isFav)
    update(s => ({ favorites: all ? s.favorites.filter(f => !(f.kind === 'issue' && ids.includes(f.id))) : [...s.favorites, ...ids.filter(id => !isFav(id)).map(id => ({ kind: 'issue', id }))] }))
    toast(all ? 'Removed from favorites' : 'Added to favorites')
  }

  const [pop, setPop] = useState(null) // 'filter' | 'display'
  const [panel, setPanel] = useState(null)
  const filterBtn = useRef(null), displayBtn = useRef(null)
  useEffect(() => { setPanel(null) }, [scope])

  // ----- filters -----
  const toggleFilter = (field, value) => setFilters(scope, cur => {
    if (field === 'text') return [...cur.filter(f => f.field !== 'text'), { field: 'text', values: [value] }]
    const f = cur.find(x => x.field === field)
    if (!f) return [...cur, { field, values: [value] }]
    const values = f.values.includes(value) ? f.values.filter(v => v !== value) : [...f.values, value]
    return values.length ? cur.map(x => x === f ? { ...f, values } : x) : cur.filter(x => x !== f)
  })
  const clearFilters = () => setFilters(scope, [])
  const [textFocus, setTextFocus] = useState(false)
  const textFilter = filters.find(f => f.field === 'text')
  const addFilter = (field, value) => setFilters(scope, cur => {
    const f = cur.find(x => x.field === field)
    if (!f) return [...cur, { field, values: [value] }]
    return f.values.includes(value) ? cur : cur.map(x => x === f ? { ...f, values: [...f.values, value] } : x)
  })
  // FilterBar pills: one per field, Linear's "Field is value" with a flip to "is not"
  const barFilters = useMemo(() => filters.filter(f => f.field !== 'text').map(f => {
    const def = FILTER_FIELDS.find(x => x.id === f.field)
    const names = f.values.map(v => valueLabel(f.field, v, ctx))
    return { id: f.field, field: def?.label ?? f.field, fieldIcon: def?.icon, operator: f.not ? 'is not' : 'is', value: names.length > 2 ? `${names.length} ${PLURAL[f.field] || 'values'}` : names.join(', ') }
  }), [filters, ctx])
  const availableFilters = useMemo(() => {
    const person = (id, name) => ({ value: id, label: name, iconNode: <Avatar id={id} size={16} /> })
    const people = ctx.people.map(p => person(p.id, p.name))
    const dot = color => <span className="il-fdot" style={{ background: color }} />
    const options = {
      owner: [...people, { value: 'none', label: 'Unassigned', icon: 'user' }],
      prepared: [person('legan', 'Legan'), ...people],
      creator: [...people, person('legan', 'Legan')],
      review: REVIEW_STATES.map(r => ({ value: r.id, label: r.label, icon: 'pencil' })),
      labels: ctx.labels.map(l => ({ value: l.id, label: l.name, iconNode: dot(l.color) })),
      project: [...ctx.projects.map(p => ({ value: p.id, label: p.name, icon: 'project' })), { value: 'none', label: 'No project', icon: 'project' }],
      due: DUE_OPTIONS.map(d => ({ value: d.id, label: d.label, icon: 'calendar' })),
    }
    return FILTER_FIELDS.map(f => ({ id: f.id, label: f.label, icon: f.icon, options: options[f.id] }))
  }, [ctx])

  const saveView = () => openDialog(close => (
    <SaveViewDialog close={close} teamId={teamId} teamName={team?.name} filters={filters} count={shown.length ? top.length : 0} state={ctx} prefs={{ ...prefs, view }} tab={tab} />
  ))

  // ----- list actions -----
  const newIssue = extra => actions.newIssue?.({ ...(teamId ? { team: teamId } : {}), ...extra })
  const groupOpts = g => {
    const o = {}
    if (prefs.grouping === 'status') o.status = g.status
    if (prefs.grouping === 'priority') o.priority = g.priority
    if (prefs.grouping === 'assignee' && g.assignee) o.assignee = g.assignee
    if (prefs.grouping === 'project' && g.project) o.project = g.project
    return o
  }
  const addInGroup = g => newIssue(groupOpts(g))
  const collapse = key => setPrefs(scope, p => ({ collapsed: { ...p.collapsed, [key]: !p.collapsed[key] } }))
  const moveTo = (id, g) => {
    const by = { status: { status: g.key }, priority: { priority: g.key }, assignee: { assignee: g.key === 'none' ? null : g.key }, project: { project: g.key === 'none' ? null : g.key } }[prefs.grouping]
    if (by) applyToIssues([id], by)
  }
  const open = id => navigate('/issue/' + id)
  const onRowClick = (e, issue) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey) { e.preventDefault(); select(e, issue); return }
    open(issue.id)
  }

  // ----- keyboard -----
  const move = dir => {
    if (!flatIds.length) return
    const at = flatIds.indexOf(focusId ?? hoverRef.current ?? '')
    const next = flatIds[Math.min(flatIds.length - 1, Math.max(0, at < 0 ? (dir > 0 ? 0 : flatIds.length - 1) : at + dir))]
    setFocusId(next)
    rowEls.current[next]?.scrollIntoView({ block: 'nearest' })
  }
  const targetId = () => focusId ?? hoverRef.current
  const keyMenu = kind => () => {
    const ids = selIds.length ? selIds : targetId() ? [targetId()] : []
    if (!ids.length) return
    const el = rowEls.current[ids[0]]
    if (el) setMenu({ kind, anchor: el.querySelector('.title') || el, ids })
  }
  const live = tab !== 'activity'
  useHotkey('c', () => newIssue(), { enabled: true })
  useHotkey('j|arrowdown', () => move(1), { enabled: live })
  useHotkey('k|arrowup', () => move(-1), { enabled: live })
  useHotkey('enter', () => { const id = focusId; if (id) open(id) }, { enabled: live && !!focusId })
  useHotkey('x', () => { const id = targetId(); if (id) { toggleSel(id); anchorRef.current = id; setFocusId(id) } }, { enabled: live })
  useHotkey('escape', () => { if (sel.size) setSel(new Set()); else setFocusId(null) }, { enabled: live })
  useHotkey('mod+a', () => setSel(new Set(flatIds)), { enabled: live })
  useHotkey('s', keyMenu('status'), { enabled: live })
  useHotkey('a', keyMenu('assignee'), { enabled: live })
  useHotkey('l', keyMenu('labels'), { enabled: live })
  useHotkey('d', keyMenu('due'), { enabled: live })
  useHotkey('p', keyMenu('priority'), { enabled: live })
  useHotkey('shift+p', keyMenu('project'), { enabled: live })
  useHotkey('f', () => setPop('filter'))
  useHotkey('alt+f', () => { const id = targetId(); if (id && live) toggleFav(selIds.length ? selIds : [id]) })
  useEffect(() => {
    if (focusId && !flatIds.includes(focusId)) setFocusId(null)
  }, [flatIds, focusId])

  // ----- activity -----
  const entries = useMemo(() => {
    if (tab !== 'activity') return EMPTY
    const out = []
    for (const issue of shown) {
      for (const a of activity?.[issue.id] || []) {
        const who = a.who, name = who === 'legan' ? 'Legan' : people.find(p => p.id === who)?.name || who
        out.push({ key: issue.id + a.id, who, name, kind: a.kind, text: a.text, time: a.time, issue })
        for (const r of a.replies || []) out.push({ key: issue.id + r.id, who: r.who, name: r.who === 'legan' ? 'Legan' : people.find(p => p.id === r.who)?.name || r.who, kind: 'comment', text: r.text, time: r.time, issue })
      }
    }
    return out.reverse()
  }, [tab, shown, activity, people])

  // ----- render pieces -----
  const tabs = mode === 'my' ? MY_TABS : board ? BOARD_TABS : TEAM_TABS
  const count = tab === 'activity' ? entries.length : top.length
  const emptyKey = EMPTY_COPY[tab] ? tab : 'all'
  const noMatch = filters.length > 0 && shown.length === 0
  const fav = teamId && favorites.some(f => f.kind === 'team-issues' && f.id === teamId)
  const toggleTeamFav = () => {
    update(s => ({ favorites: fav ? s.favorites.filter(f => !(f.kind === 'team-issues' && f.id === teamId)) : [...s.favorites, { kind: 'team-issues', id: teamId, label: team.name + ' issues' }] }))
    toast(fav ? 'Removed from favorites' : 'Added to favorites')
  }

  const renderItem = m => {
    if (m.type === 'head') {
      const { g, key } = m
      const closed = prefs.collapsed[key]
      return (
        <GroupHead key={'h' + key} label={g.label} count={g.count} glyph={<GroupGlyph g={g} />} open={!closed}
          onToggle={() => collapse(key)} onAdd={() => addInGroup(g)} addLabel="Add issue…" />
      )
    }
    if (m.type === 'sub') {
      const closed = prefs.collapsed[m.key]
      return (
        <div key={'s' + m.key} className="il-subhead" role="button" onClick={() => collapse(m.key)}>
          <Icon name="caretDown" className="list-caret" style={{ transform: closed ? 'rotate(-90deg)' : undefined }} />
          <GroupGlyph g={m.g} /><span>{m.g.label}</span><span className="count">{m.g.count}</span>
        </div>
      )
    }
    const i = m.issue
    return (
      <Row key={i.id + ':' + m.depth} issue={i} depth={m.depth} props={prefs.props}
        selected={sel.has(i.id)} focused={focusId === i.id} selecting={sel.size > 0}
        last={m.last}
        onClick={onRowClick} onCheck={select} onProp={openProp} onContext={onContext}
        onHover={id => { hoverRef.current = id }}
        rowRef={el => { if (el) rowEls.current[i.id] = el; else delete rowEls.current[i.id] }} />
    )
  }
  // each group's rows (and each sub-group's) sit in a Collapse under their heading
  const renderRows = () => {
    const out = []
    let n = 0
    const rowsUntil = stop => { const r = []; while (n < model.length && !stop(model[n])) r.push(model[n++]); return r }
    while (n < model.length) {
      const m = model[n++]
      if (m.type !== 'head') { out.push(renderItem(m)); continue }
      const body = rowsUntil(y => y.type === 'head')
      const parts = []
      for (let k = 0; k < body.length; k++) {
        const x = body[k]
        if (x.type !== 'sub') { parts.push(renderItem(x)); continue }
        const rows = []
        while (k + 1 < body.length && body[k + 1].type === 'row') rows.push(body[++k])
        parts.push(renderItem(x), <Collapse key={'cs' + x.key} open={!prefs.collapsed[x.key]}>{rows.map(renderItem)}</Collapse>)
      }
      out.push(renderItem(m), <Collapse key={'c' + m.key} open={!prefs.collapsed[m.key]}>{parts}</Collapse>)
    }
    return out
  }

  const body = (() => {
    if (tab === 'activity') {
      return entries.length ? <ActivityFeed entries={entries} /> : noMatch ? noMatchEmpty() : emptyState()
    }
    if (shown.length === 0) return noMatch ? noMatchEmpty() : emptyState()
    if (board) {
      return (
        <Board groups={groups} grouping={prefs.grouping === 'none' ? 'status' : prefs.grouping} props={prefs.props}
          cols={{ show: prefs.boardShow || EMPTY, hide: prefs.boardHide || EMPTY }} onCols={cols => setPrefs(scope, { boardShow: cols.show, boardHide: cols.hide })}
          hiddenCount={hiddenCount} onShowOptions={() => setPop('display')} onOpen={open} onContext={onContext} onProp={openProp} onAdd={addInGroup} onMove={moveTo}
          focusId={focusId} sel={sel} onHover={id => { hoverRef.current = id }}
          cardRef={(id, el) => { if (el) rowEls.current[id] = el; else delete rowEls.current[id] }} />
      )
    }
    // like Linear, the ID column is as wide as the longest ID in the list
    const idChars = Math.max(...flat.map(i => i.id.length), 5)
    return <div className={'il-list' + (mode === 'my' ? ' my' : '')} role="list" style={{ '--idw': idChars * 8.3 + 'px' }}>{renderRows()}</div>
  })()
  function emptyState() {
    const [title, text] = EMPTY_COPY[emptyKey]
    return (
      <EmptyState illustration="issues" variant="feature" title={title} text={text}>
        <Button kind="primary" onClick={() => newIssue()}>Create new issue<EmptyChord keys={['C']} /></Button>
        <Button kind="secondary" onClick={() => actions.askLegan?.('How do issues work in Legan?')}>Documentation</Button>
      </EmptyState>
    )
  }
  function noMatchEmpty() {
    return (
      <EmptyState icon="filter" title="No matching issues" text="Nothing fits these filters.">
        <Button onClick={clearFilters}>Clear filters</Button>
      </EmptyState>
    )
  }

  if (mode === 'team' && !team) {
    return <Panel title="Issues"><EmptyState title="Team not found" text="This team was moved or never existed."><Button kind="primary" onClick={() => navigate('/teams')}>All teams</Button></EmptyState></Panel>
  }

  const toolbar = (
    <>
      <Tabs tabs={tabs} value={tab} onChange={t => go({ tab: t })} />
      <div className="spacer" />
      <IconButton ref={filterBtn} icon="filter" label="Filter" keys="F" kind="secondary" pressed={pop === 'filter'} onClick={() => setPop(p => p === 'filter' ? null : 'filter')} />
      <IconButton ref={displayBtn} icon="display" label="Display options" kind="secondary" pressed={pop === 'display'} onClick={() => setPop(p => p === 'display' ? null : 'display')} />
      <IconButton icon="insights" label="Insights" kind="secondary" pressed={panel === 'insights'} onClick={() => setPanel(p => p === 'insights' ? null : 'insights')} />
      <IconButton icon="details" label="Details" kind="secondary" pressed={panel === 'details'} onClick={() => setPanel(p => p === 'details' ? null : 'details')} />
      {mode === 'team' && <Button icon="agent" className="il-agent" onClick={() => actions.askLegan?.('', { team: teamId })}>Agent</Button>}
    </>
  )

  const title = mode === 'my' ? 'Issues' : (
    <Crumbs items={[{ label: team.name, to: '/team/' + teamId }, { label: 'Issues' }]}
      after={<Tooltip label={fav ? 'Remove from favorites' : 'Add to favorites'}><button className={'il-star' + (fav ? ' on' : '')} aria-label={fav ? 'Remove favorite' : 'Add favorite'} aria-pressed={!!fav} onClick={toggleTeamFav}><Icon name="star" /></button></Tooltip>} />
  )

  return (
    <Panel title={title} toolbar={toolbar} bodyClassName="il-panel-body"
      actions={<Button kind="ghost" icon="plus" onClick={() => newIssue()}>New issue</Button>}>
      <div className="il-main">
        {filters.length > 0 && (
          <div className="il-strip">
            <FilterBar filters={barFilters} availableFilters={availableFilters} onClear={clearFilters}
              onAdd={(_, def, option) => addFilter(def.id, option.value)}
              onRemove={field => setFilters(scope, cur => cur.filter(f => f.field !== field))}
              onToggleOperator={(field, op) => setFilters(scope, cur => cur.map(f => f.field === field ? { ...f, not: op === 'is not' } : f))} />
            {textFilter && (
              <span className="chip il-fchip il-ftext">
                <input autoFocus={textFocus} value={textFilter.values[0]} placeholder="Contains…" aria-label="Title contains" size={Math.max(8, textFilter.values[0].length + 1)}
                  onChange={e => setFilters(scope, cur => cur.map(f => f.field === 'text' ? { ...f, values: [e.target.value] } : f))}
                  onBlur={() => { if (!textFilter.values[0]) setFilters(scope, cur => cur.filter(f => f.field !== 'text')) }} />
              </span>
            )}
            <span className="spacer" />
            <span className="il-strip-count">{count} {count === 1 ? 'issue' : 'issues'}</span>
            <Button onClick={saveView}>Save view</Button>
          </div>
        )}
        <div className={'il-scroll' + (board ? ' board' : '')} onMouseLeave={() => { hoverRef.current = null }}>{body}</div>
        <SelectionBar count={selIds.length} onClear={() => setSel(new Set())} actions={BULK.map(([id, label, icon, shortcut]) => ({
          id, label, icon, shortcut, onClick: e => setMenu({ kind: id, anchor: e.currentTarget, ids: selIds }),
        }))} />
      </div>
      {panel === 'insights' && <Insights issues={shown} state={ctx} onClose={() => setPanel(null)} />}
      {panel === 'details' && <Details issues={shown} state={ctx} filters={filters} onToggle={toggleFilter} />}

      {pop === 'filter' && <FilterMenu anchor={filterBtn.current} onClose={() => setPop(null)} filters={filters} onToggle={toggleFilter}
        onAdvanced={() => { setTextFocus(true); setFilters(scope, cur => cur.some(f => f.field === 'text') ? cur : [...cur, { field: 'text', values: [''] }]) }} />}
      {pop === 'display' && <DisplayMenu anchor={displayBtn.current} onClose={() => setPop(null)} prefs={{ ...prefs, view }} set={setPrefsHere} defaults={defaultPrefs(scope)} />}

      {menu && (menu.kind === 'row'
        ? <RowMenu anchor={menu.anchor} ids={menu.ids} align={menu.align} favorite={menu.ids.every(isFav)} onFavorite={() => toggleFav(menu.ids)}
            openProp={kind => setMenu({ kind, anchor: menu.anchor, ids: menu.ids })} onClose={() => setMenu(m => m?.kind === 'row' ? null : m)} />
        : (() => { const M = PROP_MENUS[menu.kind]; return <M key={menu.kind} anchor={menu.anchor} ids={menu.ids} onClose={closeMenu} /> })())}
    </Panel>
  )
}
