import { useDisplayPeople } from '../../lib/presentation.js'
import { availableTeam } from '../../lib/teamState.js'
import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Button, IconButton, Icon, Collection, EmptyState, EmptyChord, Avatar, Collapse, openDialog, toast, Tooltip, useHotkey, Panel, Crumbs, GroupHead, SelectionBar, FilterBar, FilterMenu, StatusIcon, IssueRow, VirtualList, toDate, STATUSES, PRIORITIES } from '../../design-system'
import { getRoute, navigate } from '../../lib/router.js'
import { useStore, update, getState } from '../../lib/store.js'
import { available } from '../../lib/available.js'
import { actions } from '../../shell/actions.js'
import { AgentButton } from '../../shell/AgentButton.jsx'
import { stamped } from '../../lib/when.js'
import './icons.js'
import './issues-list.css'
import {
  useReviewIndex, groupDefaults, moveToGroup, defaultPrefs, setPrefs, setFilters, applyFilters, myIssuesFor, teamIssuesFor, visibleIssues, listedIssues, treeRows, groupIssues, valueLabel,
  lastActivity, activityGroups, filterSentences, FILTER_FIELDS, REVIEW_STATES, DUE_OPTIONS,
} from './model.js'
import { keptFilters, overrideOf, viewChanges, withOverride } from './viewChanges.js'
import { PROP_MENUS } from '../issue/menus.jsx'
import { detachIssue } from '../issue/lifecycle.js'
import { dueISO } from '../issue/lib.js'
import { todayISO } from '../../lib/issueFields.js'
import { openFromList } from '../issue/issueNav.js'
import { DisplayMenu } from './DisplayMenu.jsx'
import { Insights, Details } from './SidePanels.jsx'
import { Board } from './Board.jsx'
import { IssueListRow, RowMenu, SaveViewDialog, HiddenByDisplay, noAnchor, byIdIndex, childrenIndex } from './Parts.jsx'

const EMPTY = []
const rowKey = row => row.issue.id
const REVIEW_FIELDS = ['prepared', 'review']
const MY_TABS = [{ id: 'assigned', label: 'Assigned' }, { id: 'created', label: 'Created' }, { id: 'subscribed', label: available('members') ? 'Subscribed' : 'Following' }, { id: 'activity', label: 'Activity' }]
const TEAM_TABS = [{ id: 'active', label: 'Active' }, { id: 'backlog', label: 'Backlog' }, { id: 'all', label: 'All issues' }]
const FIRST_ISSUE = ['Create your first issue', 'An issue is a piece of work you track, like a memo to draft or a contract to review. Do it yourself or delegate it to Legan.']
const EMPTY_COPY = {
  assigned: ['Nothing assigned to you', 'Issues assigned to you show up here. Create one, or pick one up from a team.'],
  created: ['You haven’t created any issues', 'Issues you create show up here, whoever works on them.'],
  subscribed: ['No subscribed issues', 'Subscribe to an issue to follow its changes here. You’re subscribed to issues you create.'],
  activity: ['No activity yet', 'Changes and comments on issues you’re part of show up here.'],
  active: ['Active issues', 'Active issues are the work in flight or up next: Todo, In Progress and In Review.',
    'Move an issue out of Backlog when the team is ready to start it.', 'What counts as an active issue, and how do issues become active?'],
  backlog: ['Backlog issues', 'The backlog holds issues the team hasn’t planned yet.',
    'Keep ideas and requests here, then move them to Todo when the team plans to work on them.', 'How should our team use the backlog?'],
  all: ['No issues in this team yet', 'Issues track the work this team does for clients.'],
  newTeam: FIRST_ISSUE,
}
const PLURAL = { status: 'statuses', priority: 'priorities', owner: 'owners', prepared: 'people', creator: 'creators', review: 'states', labels: 'labels', project: 'projects', due: 'dates' }

function GroupGlyph({ g }) {
  if (g.person) return <Avatar id={g.person} size={16} />
  if (g.dot) return <span className="il-gdot" style={{ background: g.dot }} />
  if (g.icon) return <Icon name={g.icon} />
  return null
}

export function IssuesPage({ mode, params, query, savedView, viewActions }) {
  const teamId = mode === 'team' ? params.id : null
  const scope = savedView ? 'view:' + savedView.id : mode === 'my' ? 'my' : 'team:' + teamId
  const issues = useStore(s => s.issues)
  const index = useReviewIndex()
  const people = useDisplayPeople()
  const labels = useStore(s => s.labels)
  const projects = useStore(s => s.projects)
  const teams = useStore(s => s.teams)
  const activity = useStore(s => s.activity)
  const favorites = useStore(s => s.favorites)
  const list = useStore(s => s.issuesList)
  const team = teams.find(t => t.id === teamId && availableTeam(t))
  const ctx = useMemo(() => ({ people, labels, projects, teams }), [people, labels, projects, teams])

  const prefs = useMemo(() => ({ ...defaultPrefs(scope), ...savedView?.prefs, ...list?.prefs?.[scope] }), [list, scope, savedView])
  const filters = list?.filters?.[scope] || savedView?.spec || EMPTY
  const view = query.view === 'board' || query.view === 'list' ? query.view : prefs.view
  const tabIds = (mode === 'my' ? MY_TABS : TEAM_TABS).map(t => t.id)
  const requestedTab = savedView ? savedView.tab : query.tab
  const tab = tabIds.includes(requestedTab) ? requestedTab : mode === 'my' ? 'assigned' : 'all'
  const activityTab = tab === 'activity'
  const board = view === 'board' && !activityTab

  const go = useCallback((next, opts) => {
    const q = { ...(query.tab ? { tab: query.tab } : {}), ...(query.view ? { view: query.view } : {}), ...next }
    const qs = Object.entries(q).filter(([, v]) => v != null).map(([k, v]) => `${k}=${v}`).join('&')
    navigate((savedView ? '/view/' + savedView.id : mode === 'my' ? '/issues' : `/team/${teamId}/issues`) + (qs ? '?' + qs : ''), opts)
  }, [query.tab, query.view, mode, teamId, savedView])
  const setPrefsHere = useCallback(changes => {
    setPrefs(scope, changes)
    if (typeof changes !== 'function' && changes.view && query.view) go({ view: changes.view }, { replace: true })
  }, [scope, go, query.view])

  const base = useMemo(() => mode === 'my' ? myIssuesFor(tab, issues) : teamIssuesFor(tab, issues, teamId), [mode, tab, issues, teamId])
  const shown = useMemo(() => visibleIssues(base, { filters, prefs, tab, team: mode !== 'my', index }), [base, filters, prefs, tab, mode, index])
  const latest = useMemo(() => activityTab ? lastActivity(shown, activity, toDate(todayISO())) : null, [activityTab, shown, activity])
  const ordered = useMemo(() => latest ? latest.map(a => a.issue) : shown, [latest, shown])
  const notes = useMemo(() => latest && new Map(latest.map(a => [a.issue.id, a])), [latest])
  const listed = useMemo(() => listedIssues(ordered, prefs.subIssues), [ordered, prefs.subIssues])
  const matching = useMemo(() => applyFilters(base, filters, index), [base, filters, index])
  const hiddenCount = activityTab ? 0 : matching.length - listed.length
  const nested = prefs.nested ?? 'matching'
  const unlisted = useMemo(() => {
    if (nested !== 'all' || !prefs.subIssues) return EMPTY
    const ids = new Set(listed.map(i => i.id))
    return base.filter(i => i.parent && !ids.has(i.id))
  }, [nested, prefs.subIssues, listed, base])

  const grouping = activityTab ? 'activity' : board && prefs.grouping === 'none' ? 'status' : prefs.grouping
  const groups = useMemo(() => notes ? activityGroups(listed, notes, toDate(todayISO())) : groupIssues(listed, grouping, ctx, { board }),
    [notes, board, listed, grouping, ctx])
  const boardOrder = useMemo(() => {
    if (!board) return EMPTY
    const hide = prefs.boardHide || EMPTY, show = prefs.boardShow || EMPTY
    return groups.filter(g => { const k = grouping + ':' + g.key; return !hide.includes(k) && (g.count > 0 || show.includes(k)) }).flatMap(g => g.items)
  }, [board, groups, grouping, prefs.boardHide, prefs.boardShow])

  const [sel, setSel] = useState(() => new Set())
  const [focusId, setFocusId] = useState(null)
  const anchorRef = useRef(null)
  const hoverRef = useRef(null)
  const rowEls = useRef({})
  const viewKey = JSON.stringify([scope, tab, view])
  const [shownView, setShownView] = useState(viewKey)
  if (shownView !== viewKey) {
    setShownView(viewKey)
    setSel(new Set())
    setFocusId(null)
    anchorRef.current = null
  }

  const model = useMemo(() => {
    const visible = []
    function rowsFor(items, hidden) {
      const rows = treeRows(items, { all: issues, nested, extra: unlisted })
      if (!hidden) for (const row of rows) visible.push(row.issue)
      return rows
    }
    const sections = groups.map(g => {
      const key = grouping + ':' + g.key
      const closed = g.label != null && !!prefs.collapsed[key]
      const split = !activityTab && prefs.subGrouping !== 'none' && prefs.subGrouping !== grouping
      const subgroups = split && groupIssues(g.items, prefs.subGrouping, ctx).map(sub => {
        const subKey = key + '/' + sub.key
        const subClosed = !!prefs.collapsed[subKey]
        return { g: sub, key: subKey, closed: subClosed, rows: rowsFor(sub.items, closed || subClosed) }
      })
      return { g, key, closed, subgroups, rows: split ? [] : rowsFor(g.items, closed) }
    })
    return { sections, visible }
  }, [groups, grouping, activityTab, prefs.subGrouping, prefs.collapsed, issues, nested, unlisted, ctx])
  const flat = board ? boardOrder : model.visible
  const flatIds = useMemo(() => flat.map(i => i.id), [flat])
  const keyColumn = useMemo(() => IssueRow.keyColumn(flatIds), [flatIds])
  const selIds = useMemo(() => flatIds.filter(id => sel.has(id)), [flatIds, sel])

  useEffect(() => {
    const visible = new Set(flatIds)
    if (sel.size !== selIds.length) setSel(new Set(selIds))
    if (focusId && !visible.has(focusId)) setFocusId(null)
    if (!visible.has(anchorRef.current)) anchorRef.current = null
    if (!visible.has(hoverRef.current)) hoverRef.current = null
  }, [flatIds, selIds, sel.size, focusId])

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

  const [menu, setMenu] = useState(null)
  const targetsFor = id => (sel.has(id) && sel.size > 1 ? selIds : [id])
  const openProp = (kind, anchor, issue) => setMenu({ kind, anchor, issueId: issue?.id, ids: issue ? targetsFor(issue.id) : selIds })
  const onContext = (e, issue) => { e.preventDefault(); setMenu({ kind: 'row', anchor: noAnchor(e.clientX, e.clientY), ids: targetsFor(issue.id) }) }
  const closeMenu = () => {
    setMenu(null)
    if (menu?.issueId) requestAnimationFrame(() => {
      if (menu.anchor.isConnected || document.activeElement !== document.body) return
      const row = rowEls.current[menu.issueId]
      row?.querySelector(`[data-property="${menu.kind}"]`)?.focus()
    })
  }
  const isFav = id => favorites.some(f => f.kind === 'issue' && f.id === id)
  const toggleFav = ids => {
    const all = ids.every(isFav)
    update(s => ({ favorites: all ? s.favorites.filter(f => !(f.kind === 'issue' && ids.includes(f.id))) : [...s.favorites, ...ids.filter(id => !isFav(id)).map(id => ({ kind: 'issue', id }))] }))
    toast(all ? 'Removed from favorites' : 'Added to favorites')
  }

  const deleteIssues = ids => {
    const restores = []
    for (const id of ids) {
      const state = getState()
      const issue = state.issues.find(i => i.id === id)
      if (!issue) continue
      const { changes, restore } = detachIssue(state, issue)
      update(changes)
      restores.push(restore)
    }
    if (!restores.length) return
    setSel(new Set())
    toast(restores.length === 1 ? `${ids[0]} deleted` : `${restores.length} issues deleted`, {
      action: 'Undo', duration: 6000,
      onAction: () => [...restores].reverse().forEach(restore => { const back = restore(getState()); if (back) update(back) }),
    })
  }
  const copyIssue = id => {
    const i = issues.find(x => x.id === id)
    if (i) actions.newIssue?.({ team: i.team, title: i.title, description: i.description || '', status: i.status, priority: i.priority || 'none', assignee: i.assignee ?? null, labels: i.labels || [], project: i.project ?? null, due: dueISO(i), parent: i.parent ?? null })
  }

  const [pop, setPop] = useState(null)
  const showOptions = () => setPop('display')
  const [panel, setPanel] = useState(null)
  const filterBtn = useRef(null), displayBtn = useRef(null)
  useEffect(() => { setPanel(null) }, [scope])

  const toggleFilter = (field, value) => setFilters(scope, cur => {
    if (field === 'text') return [...cur.filter(f => f.field !== 'text'), { field: 'text', values: [value] }]
    const f = cur.find(x => x.field === field)
    if (!f) return [...cur, { field, values: [value] }]
    const values = f.values.includes(value) ? f.values.filter(v => v !== value) : [...f.values, value]
    return values.length ? cur.map(x => x === f ? { ...f, values } : x) : cur.filter(x => x !== f)
  })
  const clearFilters = () => setFilters(scope, [])
  const filterText = text => toggleFilter('text', text)
  const chooseFilter = (_, field, option) => toggleFilter(field.id, option.value)
  const advancedFilter = () => {
    setFilters(scope, cur => cur.some(f => f.field === 'text') ? cur : [...cur, { field: 'text', values: [''] }])
  }
  const barFilters = useMemo(() => filters.map(f => {
    if (f.field === 'text') return { id: 'text', field: 'Text', operator: 'contains', editable: true, value: f.values[0], autoFocus: !f.values[0] }
    const def = FILTER_FIELDS.find(x => x.id === f.field)
    const names = f.values.map(v => valueLabel(f.field, v, ctx))
    return { id: f.field, field: def?.label ?? f.field, fieldIcon: def?.icon, operator: f.not ? 'is not' : 'is', value: names.length > 2 ? `${names.length} ${PLURAL[f.field] || 'values'}` : names.join(', ') }
  }), [filters, ctx])
  const filtersShown = pop === 'filter' || filters.length > 0
  const availableFilters = useMemo(() => {
    if (!filtersShown) return EMPTY
    const person = (id, name) => ({ value: id, label: name, iconNode: <Avatar id={id} size={16} /> })
    const people = ctx.people.map(p => person(p.id, p.name))
    const dot = color => <span className="il-fdot" style={{ background: color }} />
    const reviewIcons = {
      waiting: <Avatar id="mv" size={18} />, ready: <StatusIcon status="in-review" />,
      drafting: <StatusIcon status="in-progress" />, input: dot('var(--warning-text)'), approved: <StatusIcon status="done" />,
    }
    const options = {
      status: STATUSES.map(x => ({ value: x.id, label: x.label, iconNode: <StatusIcon status={x.id} /> })),
      priority: PRIORITIES.map(x => ({ value: x.id, label: x.label, icon: x.icon })),
      owner: [...people, { value: 'none', label: 'Unassigned', icon: 'user' }],
      prepared: [person('legan', 'Legan'), ...people],
      creator: [...people, person('legan', 'Legan')],
      review: REVIEW_STATES.map(r => ({ value: r.id, label: r.label, iconNode: reviewIcons[r.id] })),
      labels: ctx.labels.map(l => ({ value: l.id, label: l.name, iconNode: dot(l.color) })),
      project: [...ctx.projects.map(p => ({ value: p.id, label: p.name, icon: 'project' })), { value: 'none', label: 'No project', icon: 'project' }],
      due: DUE_OPTIONS.map(d => ({ value: d.id, label: d.label, icon: 'calendar' })),
    }
    const counted = (field, value) => {
      const n = applyFilters(base, [{ field, values: [value] }], index).length
      return n ? `${n} ${n === 1 ? 'issue' : 'issues'}` : undefined
    }
    return FILTER_FIELDS.filter(field => available('reviews') || !REVIEW_FIELDS.includes(field.id)).map(field => {
      if (field.separator) return field
      const checked = filters.find(f => f.field === field.id)?.values || []
      return {
        ...field,
        options: options[field.id].map(option => ({ ...option, checked: checked.includes(option.value), trail: counted(field.id, option.value) })),
      }
    })
  }, [filtersShown, ctx, filters, base, index])

  const overTools = button => {
    const tools = button?.closest('.collection-tools')
    if (!tools) return button
    const row = tools.getBoundingClientRect(), top = button.getBoundingClientRect().top - 8
    return { left: row.left, right: row.right + 7, top, bottom: top, width: row.width + 7, height: 0, contains: node => tools.contains(node) }
  }
  const edited = useMemo(() => !!savedView && viewChanges(savedView, defaultPrefs(scope), list).any, [savedView, scope, list])
  const viewStore = savedView?.src ?? 'savedViews'
  const swapOverride = (next, record) => update(s => ({
    issuesList: withOverride(s.issuesList, scope, next),
    ...(record ? { [viewStore]: s[viewStore].map(v => v.id === savedView.id ? record(v) : v) } : {}),
  }))
  const saveToView = () => {
    const kept = overrideOf(getState().issuesList, scope)
    const before = getState()[viewStore].find(v => v.id === savedView.id)
    if (!before) return
    const spec = keptFilters(filters)
    swapOverride({}, v => ({ ...v, spec, team: savedView.team ?? null, filters: filterSentences(spec, ctx), prefs, count: listed.length, updated: stamped('Jan 13') }))
    toast('View saved', { action: 'Undo', onAction: () => swapOverride(kept, () => before) })
  }
  const resetView = () => {
    const kept = overrideOf(getState().issuesList, scope)
    swapOverride({})
    toast('View reset', { action: 'Undo', onAction: () => swapOverride(kept) })
  }
  const saveView = () => openDialog(close => (
    <SaveViewDialog close={close} teamId={teamId} teamName={team?.name} filters={filters} count={listed.length} state={ctx} prefs={{ ...prefs, view }} tab={tab} />
  ))

  const newIssue = extra => actions.newIssue?.(extra)
  const addInGroup = g => newIssue(groupDefaults(grouping, g))
  const collapse = key => setPrefs(scope, p => ({ collapsed: { ...p.collapsed, [key]: !p.collapsed[key] } }))
  const moveTo = (id, g) => moveToGroup(id, grouping, g.key)
  const open = id => openFromList(id, {
    ids: flatIds, to: getRoute().raw,
    crumbs: savedView ? [{ label: 'Views', to: '/views' }, { label: savedView.name }] : mode === 'my' ? [{ label: 'Issues' }] : [{ label: team.name, icon: team.icon || 'teamClient', to: '/team/' + teamId }, { label: 'Issues' }],
  })
  const onRowClick = (e, issue) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey) { e.preventDefault(); select(e, issue); return }
    open(issue.id)
  }
  const onCardClick = (id, e) => e ? onRowClick(e, { id }) : open(id)

  const move = dir => {
    if (!flatIds.length) return
    const at = flatIds.indexOf(focusId ?? hoverRef.current ?? '')
    const next = flatIds[Math.min(flatIds.length - 1, Math.max(0, at < 0 ? (dir > 0 ? 0 : flatIds.length - 1) : at + dir))]
    setFocusId(next)
    if (board) rowEls.current[next]?.scrollIntoView({ block: 'nearest' })
  }
  const targetId = () => focusId ?? hoverRef.current
  const extend = dir => {
    const at = flatIds.indexOf(targetId() ?? '')
    if (at < 0) return move(dir)
    const cur = flatIds[at]
    if (!sel.has(cur) || !flatIds.includes(anchorRef.current)) {
      anchorRef.current = cur
      setFocusId(cur)
      setSel(s => new Set([...s, cur]))
      return
    }
    const to = Math.min(flatIds.length - 1, Math.max(0, at + dir))
    const from = flatIds.indexOf(anchorRef.current)
    const span = (x, y) => flatIds.slice(Math.min(x, y), Math.max(x, y) + 1)
    setSel(s => {
      const next = new Set(s)
      for (const id of span(from, at)) next.delete(id)
      for (const id of span(from, to)) next.add(id)
      return next
    })
    setFocusId(flatIds[to])
    if (board) rowEls.current[flatIds[to]]?.scrollIntoView({ block: 'nearest' })
  }
  const keyMenu = kind => () => {
    const ids = selIds.length ? selIds : targetId() ? [targetId()] : []
    if (!ids.length) return
    const el = rowEls.current[ids[0]]
    if (el) setMenu({ kind, anchor: el.querySelector('.title') || el, ids })
  }
  const actionsBtn = useRef(null)
  const openActions = () => setMenu(m => m?.bar ? null : { kind: 'row', bar: true, anchor: actionsBtn.current, ids: selIds, side: 'top', align: 'center' })
  useHotkey('j|arrowdown', () => move(1))
  useHotkey('k|arrowup', () => move(-1))
  useHotkey('enter', () => { const id = focusId; if (id) open(id) }, { enabled: !!focusId })
  useHotkey('x', () => { const id = targetId(); if (id) { toggleSel(id); anchorRef.current = id; setFocusId(id) } })
  useHotkey('escape', () => { if (sel.size) setSel(new Set()); else setFocusId(null) })
  useHotkey('mod+a', () => setSel(new Set(flatIds)))
  useHotkey('s', keyMenu('status'))
  useHotkey('a', keyMenu('assignee'))
  useHotkey('l', keyMenu('labels'))
  useHotkey('shift+d', keyMenu('due'))
  useHotkey('p', keyMenu('priority'))
  useHotkey('shift+p', keyMenu('project'))
  useHotkey('alt+v', saveView)
  useHotkey('f', () => setPop('filter'))
  useHotkey('alt+f', () => { const id = targetId(); if (id) toggleFav(selIds.length ? selIds : [id]) })
  useHotkey('mod+k', openActions, { enabled: selIds.length > 0 })
  useHotkey('shift+j|shift+arrowdown', () => extend(1))
  useHotkey('shift+k|shift+arrowup', () => extend(-1))
  useHotkey('mod+backspace', () => { const id = targetId(); if (id || selIds.length) deleteIssues(selIds.length ? selIds : [id]) })
  useEffect(() => {
    if (focusId && !flatIds.includes(focusId)) setFocusId(null)
  }, [flatIds, focusId])

  const tabs = savedView ? undefined : mode === 'my' ? MY_TABS : TEAM_TABS
  const count = listed.length
  const teamIsNew = mode === 'team' && !issues.some(i => i.team === teamId)
  const emptyKey = teamIsNew ? 'newTeam' : EMPTY_COPY[tab] ? tab : 'all'
  const noMatch = filters.length > 0 && shown.length === 0
  const fav = teamId && favorites.some(f => f.kind === 'team-issues' && f.id === teamId)
  const toggleTeamFav = () => {
    update(s => ({ favorites: fav ? s.favorites.filter(f => !(f.kind === 'team-issues' && f.id === teamId)) : [...s.favorites, { kind: 'team-issues', id: teamId, label: team.name + ' issues' }] }))
    toast(fav ? 'Removed from favorites' : 'Added to favorites')
  }

  const labelById = byIdIndex(labels)
  const projectById = byIdIndex(projects)
  const childrenByParent = childrenIndex(issues)
  const kidsOf = id => {
    const kids = childrenByParent.get(id)
    return kids ? kids.filter(i => i.status === 'done').length + '/' + kids.length : ''
  }
  const rowHandlers = useRef(null)
  useLayoutEffect(() => { rowHandlers.current = { onRowClick, select, openProp, onContext } })
  const rowEvents = useMemo(() => ({
    click: (e, issue) => rowHandlers.current.onRowClick(e, issue),
    check: (e, issue) => rowHandlers.current.select(e, issue),
    prop: (kind, anchor, issue) => rowHandlers.current.openProp(kind, anchor, issue),
    context: (e, issue) => rowHandlers.current.onContext(e, issue),
    hover: id => { hoverRef.current = id },
  }), [])
  const rowRefs = useRef(new Map())
  const rowRefFor = id => {
    let fn = rowRefs.current.get(id)
    if (!fn) rowRefs.current.set(id, (fn = el => { if (el) rowEls.current[id] = el; else delete rowEls.current[id] }))
    return fn
  }

  const windowed = flat.length > VirtualList.threshold
  const menuRow = menu && menu.kind !== 'row' ? menu.issueId ?? menu.ids[0] : null
  const keepRows = useMemo(() => menuRow ? [menuRow] : EMPTY, [menuRow])
  const renderList = ({ rows, g }) => rows.length > 0 && (
    <VirtualList role="list" aria-label={g.label || 'Issues'} items={rows} itemKey={rowKey} windowed={windowed} activeKey={focusId} keep={keepRows}
      renderItem={({ issue, depth, last, parentTitle }, index, position) => (
        <IssueListRow key={issue.id} issue={issue} depth={depth} last={last} parentTitle={parentTitle} props={prefs.props}
          setSize={position['aria-setsize']} posInSet={position['aria-posinset']}
          note={notes?.get(issue.id)?.note}
          menuOpen={menu?.kind === 'row' && menu.ids.includes(issue.id)}
          selected={sel.has(issue.id)} focused={focusId === issue.id} selecting={sel.size > 0}
          labelById={labelById} project={projectById.get(issue.project)} kids={kidsOf(issue.id)}
          onClick={rowEvents.click} onCheck={rowEvents.check} onProp={rowEvents.prop} onContext={rowEvents.context}
          onHover={rowEvents.hover}
          rowRef={rowRefFor(issue.id)} />
      )} />
  )
  const renderSection = section => {
    const { g, key, closed, subgroups } = section
    const content = subgroups ? subgroups.map(sub => (
      <Fragment key={sub.key}>
        <button type="button" className="il-subhead" aria-expanded={!sub.closed} onClick={() => collapse(sub.key)}>
          <Icon name="caretDown" className="list-caret" style={{ transform: sub.closed ? 'rotate(-90deg)' : undefined }} />
          <GroupGlyph g={sub.g} /><span>{sub.g.label}</span><span className="count">{sub.g.count}</span>
        </button>
        <Collapse open={!sub.closed}>{renderList(sub)}</Collapse>
      </Fragment>
    )) : renderList(section)
    if (g.label == null) return <Fragment key={key}>{content}</Fragment>
    return (
      <Fragment key={key}>
        <GroupHead label={g.label} count={g.count} glyph={<GroupGlyph g={g} />} tint={g.tint} open={!closed}
          onToggle={() => collapse(key)} onAdd={activityTab ? undefined : () => addInGroup(g)} addLabel="Add issue…" />
        <Collapse open={!closed}>{content}</Collapse>
      </Fragment>
    )
  }

  const body = (() => {
    if (shown.length === 0) return noMatch ? noMatchEmpty() : emptyState()
    if (board) {
      return (
        <Board groups={groups} grouping={grouping} props={prefs.props}
          cols={{ show: prefs.boardShow || EMPTY, hide: prefs.boardHide || EMPTY }} onCols={cols => setPrefs(scope, { boardShow: cols.show, boardHide: cols.hide })}
          hiddenCount={hiddenCount} onShowOptions={showOptions} onOpen={onCardClick} onContext={onContext} onProp={openProp} onAdd={addInGroup} onMove={moveTo}
          focusId={focusId} sel={sel} onHover={id => { hoverRef.current = id }}
          cardRef={(id, el) => { if (el) rowEls.current[id] = el; else delete rowEls.current[id] }} />
      )
    }
    return (
      <div className={'il-list' + (mode === 'my' ? ' my' : '')} style={keyColumn}>
        {model.sections.map(renderSection)}
        <HiddenByDisplay count={hiddenCount} onShow={showOptions} />
      </div>
    )
  })()
  function emptyState() {
    const [title, text, second, question] = issues.length ? EMPTY_COPY[emptyKey] : FIRST_ISSUE
    return (
      <EmptyState illustration="issues" variant="feature" title={title} text={text} secondaryText={second}
        after={hiddenCount > 0 && <HiddenByDisplay boxed count={hiddenCount} onShow={showOptions} />}>
        <Button kind="primary" onClick={() => newIssue()}>Create new issue<EmptyChord keys={['C']} /></Button>
        {question && available('localRunner') && <Button onClick={() => actions.askLegan?.(question)}>Learn more</Button>}
      </EmptyState>
    )
  }
  function noMatchEmpty() {
    return (
      <EmptyState variant="compact" illustration="filter" title="No matching issues"
        after={hiddenCount > 0 && <HiddenByDisplay boxed count={hiddenCount} onShow={showOptions} />} />
    )
  }

  if (mode === 'team' && !team) {
    return <Panel title="Issues"><EmptyState title="Team not found" text="This team was moved or never existed."><Button kind="primary" onClick={() => navigate('/teams')}>All teams</Button></EmptyState></Panel>
  }

  const tools = (
    <>
      <IconButton ref={filterBtn} icon="filter" label="Filter" keys="F" kind="secondary" aria-haspopup="menu" aria-expanded={pop === 'filter'} onClick={() => setPop(p => p === 'filter' ? null : 'filter')} />
      <IconButton ref={displayBtn} icon="display" label="Display options" kind="secondary" aria-haspopup="dialog" aria-expanded={pop === 'display'} onClick={() => setPop(p => p === 'display' ? null : 'display')} />
      {!activityTab && <IconButton icon="insights" label="Insights" kind="secondary" pressed={panel === 'insights'} onClick={() => setPanel(p => p === 'insights' ? null : 'insights')} />}
      <IconButton icon="details" label="Details" kind="secondary" pressed={panel === 'details'} onClick={() => setPanel(p => p === 'details' ? null : 'details')} />
      <AgentButton className="il-agent" onOpen={() => actions.askLegan?.('', mode === 'team' ? { team: teamId } : { type: 'issues' })} />
    </>
  )

  const title = savedView ? <Crumbs items={[{ label: 'Views', to: '/views' }, { label: savedView.name }]} after={viewActions} /> : mode === 'my' ? 'Issues' : (
    <Crumbs items={[{ label: team.name, to: '/team/' + teamId }, { label: 'Issues' }]}
      after={<Tooltip label={fav ? 'Remove from favorites' : 'Add to favorites'}><button className={'il-star' + (fav ? ' on' : '')} aria-label={fav ? 'Remove favorite' : 'Add favorite'} aria-pressed={!!fav} onClick={toggleTeamFav}><Icon name="star" /></button></Tooltip>} />
  )

  const filterStrip = (filters.length > 0 || edited) && (
    <div className="il-strip">
      <FilterBar filters={barFilters} availableFilters={availableFilters} onClear={clearFilters}
        onAdd={chooseFilter} onText={filterText} onEdit={toggleFilter}
        onRemove={field => setFilters(scope, cur => cur.filter(f => f.field !== field))}
        onToggleOperator={(field, op) => setFilters(scope, cur => cur.map(f => f.field === field ? { ...f, not: op === 'is not' } : f))} />
      <span className="spacer" />
      {count > 0 && <span className="il-strip-count">{count} {count === 1 ? 'issue' : 'issues'}</span>}
      {!savedView && <Button onClick={saveView}>Save view</Button>}
      {edited && (
        <span className="il-strip-acts">
          <span className="il-strip-count">Unsaved changes</span>
          <Button kind="ghost" onClick={resetView}>Reset</Button>
          <Button onClick={saveView}>Save as new view</Button>
          <Button kind="primary" onClick={saveToView}>Save view</Button>
        </span>
      )}
    </div>
  )
  const selection = (
    <SelectionBar count={selIds.length} onClear={() => setSel(new Set())} onActions={openActions} actionsRef={actionsBtn}
      actionsOpen={menu?.kind === 'row' && menu.bar} />
  )
  const inspector = panel === 'insights' && !activityTab
    ? <Insights issues={shown} state={ctx} onClose={() => setPanel(null)} />
    : panel === 'details' && <Details issues={shown} state={ctx} filters={filters} onToggle={toggleFilter} />

  return (
    <Collection title={title} label="Issues" tabs={tabs} value={tab} onChange={t => go({ tab: t })} tools={tools}
      create={{ label: 'New issue', onClick: () => newIssue() }}
      filters={filterStrip} footer={selection} inspector={inspector} contained={board}
      onMouseLeave={() => { hoverRef.current = null }}>
      {body}
      {pop === 'filter' && <FilterMenu anchor={overTools(filterBtn.current)} onClose={() => setPop(null)} align="end" width={194}
        placeholder="Add filter…" searchShortcut="F" availableFilters={availableFilters} onAdd={chooseFilter}
        onText={filterText} actions={[
          ...(available('localRunner') ? [{ id: 'ask', label: 'Ask Legan to filter', icon: 'sparkle', onSelect: () => actions.askLegan?.('Filter these issues', { kind: 'filter' }) }] : []),
          { id: 'advanced', label: 'Advanced filter', icon: 'ilAdv', onSelect: advancedFilter },
        ]} />}
      {pop === 'display' && <DisplayMenu anchor={displayBtn.current} onClose={() => setPop(null)} prefs={{ ...prefs, view }} set={setPrefsHere} defaults={defaultPrefs(scope)} />}

      {menu && (menu.kind === 'row'
        ? <RowMenu anchor={menu.anchor} ids={menu.ids} align={menu.align} side={menu.side} favorite={menu.ids.every(isFav)} onFavorite={() => toggleFav(menu.ids)}
            onCopyIssue={copyIssue} onDelete={deleteIssues}
            openProp={kind => setMenu({ kind, anchor: menu.anchor, ids: menu.ids })} onClose={() => setMenu(m => m?.kind === 'row' ? null : m)} />
        : (() => { const M = PROP_MENUS[menu.kind]; return <M key={menu.kind} anchor={menu.anchor} ids={menu.ids} onClose={closeMenu} /> })())}
    </Collection>
  )
}
