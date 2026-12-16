import { useMemo } from 'react'
import { reviewIndex, TODAY_DAY, WEEK_END } from '../issue/fields.js'
import { STATUSES, PRIORITIES } from '../../design-system'
import { update, useStore } from '../../lib/store.js'
import { isSubscribed, setStatus, setPriority, setAssignee, setProject } from '../issue/lib.js'

export const ME = 'mv'
const CLOSED = ['done', 'canceled']

export const GROUPINGS = [
  { id: 'none', label: 'No grouping' },
  { id: 'status', label: 'Status' },
  { id: 'priority', label: 'Priority' },
  { id: 'assignee', label: 'Assignee' },
  { id: 'project', label: 'Project' },
  { id: 'label', label: 'Labels' },
  { id: 'due', label: 'Due date' },
]
export const ORDERINGS = [
  { id: 'due', label: 'Due date' },
  { id: 'priority', label: 'Priority' },
  { id: 'status', label: 'Status' },
  { id: 'id', label: 'ID' },
  { id: 'title', label: 'Title' },
]
export const PROPS = [
  { id: 'id', label: 'ID' },
  { id: 'status', label: 'Status' },
  { id: 'owner', label: 'Owner' },
  { id: 'reviewer', label: 'Reviewer' },
  { id: 'priority', label: 'Priority' },
  { id: 'due', label: 'Due date' },
  { id: 'labels', label: 'Labels' },
  { id: 'project', label: 'Project' },
]

export const REVIEW_STATES = [
  { id: 'waiting', label: 'Waiting on me' },
  { id: 'ready', label: 'Ready for review' },
  { id: 'drafting', label: 'Legan is drafting' },
  { id: 'input', label: 'Needs your input' },
  { id: 'approved', label: 'Approved' },
]
export const DUE_OPTIONS = [
  { id: 'overdue', label: 'Overdue' },
  { id: 'week', label: 'Due this week' },
  { id: 'later', label: 'Later' },
  { id: 'none', label: 'No due date' },
]
export const FILTER_FIELDS = [
  { id: 'owner', label: 'Owner', icon: 'person' },
  { id: 'prepared', label: 'Prepared by', icon: 'bot' },
  { id: 'creator', label: 'Created by', icon: 'ilCreated' },
  { id: 'review', label: 'Review state', icon: 'pencil' },
  { id: 'labels', label: 'Labels', icon: 'ilLabels' },
  { id: 'project', label: 'Project', icon: 'project' },
  { id: 'due', label: 'Due date', icon: 'calendar' },
]

export function defaultPrefs(scope) {
  const my = scope === 'my'
  return {
    view: 'list',
    grouping: my ? 'due' : 'status',
    subGrouping: 'none',
    ordering: 'due',
    orderDirection: 'asc',
    completedByRecency: false,
    subIssues: true,
    // Linear's Completed issues: 'all' | 'day' | 'week' | 'month' | 'none'. A team's Active and Backlog tabs
    // hold no closed issues, so 'all' only shows on its All issues tab; My issues hides them.
    completed: my ? 'none' : 'all',
    // Linear's Nested sub-issues: 'all' | 'matching' | 'hide'
    nested: 'matching',
    props: { id: true, status: true, owner: true, reviewer: false, priority: true, due: true, labels: true, project: false },
    collapsed: {},
  }
}

const saved = (state, scope) => scope.startsWith('view:') && state.savedViews.find(v => v.id === scope.slice(5))
export const prefsOf = (state, scope) => ({ ...defaultPrefs(scope), ...saved(state, scope)?.prefs, ...state.issuesList?.prefs?.[scope] })
export const filtersOf = (state, scope) => state.issuesList?.filters?.[scope] || saved(state, scope)?.spec || []

export function setPrefs(scope, changes) {
  update(s => {
    const cur = prefsOf(s, scope)
    const next = { ...cur, ...(typeof changes === 'function' ? changes(cur) : changes) }
    return { issuesList: { ...s.issuesList, prefs: { ...s.issuesList?.prefs, [scope]: next } } }
  })
}
export function setFilters(scope, fn) {
  update(s => {
    const cur = filtersOf(s, scope)
    const next = typeof fn === 'function' ? fn(cur) : fn
    return { issuesList: { ...s.issuesList, filters: { ...s.issuesList?.filters, [scope]: next } } }
  })
}

/* ---------- classification ---------- */

export const isClosed = i => CLOSED.includes(i.status)

export const COMPLETED_WINDOWS = [
  { id: 'all', label: 'All' },
  { id: 'day', label: 'Past day', days: 1 },
  { id: 'week', label: 'Past week', days: 7 },
  { id: 'month', label: 'Past month', days: 30 },
  { id: 'none', label: 'None' },
]
// The window for closed issues. Older prefs stored a boolean: true showed every closed issue,
// false left it to the view (team lists show them, My issues hides them).
export function completedWindow(value, team) {
  if (COMPLETED_WINDOWS.some(w => w.id === value)) return value
  return value === true || team ? 'all' : 'none'
}
// The day an issue was closed, on the dueSort scale. Issues do not record it yet: a closed issue
// was finished by its due date at the latest, and one without a due date was closed today.
export const completedDay = i => i.completedSort ?? Math.min(i.dueSort ?? TODAY_DAY, TODAY_DAY)
function keepClosed(i, window) {
  if (window === 'all') return true
  const days = COMPLETED_WINDOWS.find(w => w.id === window)?.days
  return days != null && TODAY_DAY - completedDay(i) <= days
}

export function useReviewIndex() {
  const reviews = useStore(s => s.reviews)
  const sessions = useStore(s => s.agentSessions)
  const me = useStore(s => s.session.me)
  return useMemo(() => reviewIndex(reviews, sessions, me), [reviews, sessions, me])
}

export function dueBucket(i) {
  if (i.dueSort == null) return 'none'
  if (i.dueSort < TODAY_DAY) return isClosed(i) ? 'earlier' : 'overdue'
  if (i.dueSort <= WEEK_END) return 'week'
  return 'later'
}

function valuesMatch(f, i, review) {
  const v = f.values
  switch (f.field) {
    case 'owner': return v.includes(i.assignee ?? 'none')
    case 'prepared': return v.includes(review?.by ?? (i.draft ? 'legan' : i.assignee))
    case 'creator': return v.includes(i.creator)
    case 'review': return v.some(r => review?.states.has(r))
    case 'labels': return (i.labels || []).some(l => v.includes(l))
    case 'project': return v.includes(i.project ?? 'none')
    case 'due': { const b = dueBucket(i); return v.includes(b === 'earlier' ? 'overdue' : b) }
    case 'text': return v.every(t => (i.id + ' ' + i.title).toLowerCase().includes(String(t).toLowerCase()))
    default: return true
  }
}
// f.not flips a filter to Linear's "is not"
export const applyFilters = (issues, filters, index) => filters.length ? issues.filter(i => filters.every(f => valuesMatch(f, i, index?.get(i.id)) !== !!f.not)) : issues

export function filterLabel(f, state) {
  const names = f.values.map(v => valueLabel(f.field, v, state))
  const field = f.field === 'text' ? 'Text' : FILTER_FIELDS.find(x => x.id === f.field)?.label
  return `${field}${f.not ? ' is not' : ''}: ${names.length > 2 ? names.length + ' selected' : names.join(', ')}`
}
export function valueLabel(field, v, state) {
  switch (field) {
    case 'owner': case 'prepared': case 'creator':
      if (v === 'none') return 'Unassigned'
      return v === 'legan' ? 'Legan' : state.people.find(p => p.id === v)?.name ?? v
    case 'review': return REVIEW_STATES.find(r => r.id === v)?.label ?? v
    case 'labels': return state.labels.find(l => l.id === v)?.name ?? v
    case 'project': return v === 'none' ? 'No project' : state.projects.find(p => p.id === v)?.name ?? v
    case 'due': return DUE_OPTIONS.find(d => d.id === v)?.label ?? v
    default: return String(v)
  }
}

/* ---------- ordering and grouping ---------- */

const PRIO_RANK = { urgent: 0, high: 1, medium: 2, low: 3, none: 4 }
const STATUS_RANK = Object.fromEntries(STATUSES.map((s, i) => [s.id, i]))
const idNum = i => Number(String(i.id).split('-').pop())

export function sortIssues(list, ordering) {
  const by = {
    due: (a, b) => (a.dueSort ?? 999) - (b.dueSort ?? 999),
    priority: (a, b) => PRIO_RANK[a.priority || 'none'] - PRIO_RANK[b.priority || 'none'],
    status: (a, b) => STATUS_RANK[a.status] - STATUS_RANK[b.status],
    id: (a, b) => a.id.split('-')[0].localeCompare(b.id.split('-')[0]) || idNum(a) - idNum(b),
    title: (a, b) => a.title.localeCompare(b.title),
  }[ordering] || (() => 0)
  return [...list].sort(by)
}

// Returns [{ key, label, icon, count, items, opts }] for a grouping.
// `columns` forces empty groups to exist (board columns).
const LIST_STATUS_ORDER = ['triage', 'in-progress', 'in-review', 'todo', 'backlog', 'done', 'canceled']
export function groupIssues(list, grouping, state, { columns, board } = {}) {
  const make = (key, label, extra = {}) => ({ key, label, items: [], ...extra })
  let defs = []
  let pick
  switch (grouping) {
    case 'status':
      defs = (board ? STATUSES.map(s => s.id).filter(id => id !== 'triage') : LIST_STATUS_ORDER).map(id => { const s = STATUSES.find(x => x.id === id); return make(s.id, s.label, { status: s.id, icon: s.icon, tint: s.color }) })
      pick = i => i.status
      break
    case 'priority':
      defs = [...PRIORITIES].sort((a, b) => PRIO_RANK[a.id] - PRIO_RANK[b.id]).map(p => make(p.id, p.label, { priority: p.id, icon: p.icon }))
      pick = i => i.priority || 'none'
      break
    case 'assignee':
      defs = [...state.people.map(p => make(p.id, p.name, { assignee: p.id, person: p.id })), make('none', 'Unassigned', { assignee: null })]
      pick = i => i.assignee ?? 'none'
      break
    case 'project':
      defs = [...state.projects.map(p => make(p.id, p.name, { project: p.id, icon: 'project' })), make('none', 'No project', { project: null })]
      pick = i => i.project ?? 'none'
      break
    case 'label':
      defs = [...state.labels.map(l => make(l.id, l.name, { label: l.id, dot: l.color })), make('none', 'No label')]
      pick = i => (i.labels && i.labels[0]) || 'none'
      break
    case 'due':
      defs = [make('overdue', 'Overdue'), make('week', 'Due this week'), make('later', 'Later'), make('none', 'No due date'), make('earlier', 'Earlier')]
      pick = dueBucket
      break
    default:
      return [make('all', null, { items: list })].map(g => ({ ...g, count: g.items.length }))
  }
  const map = new Map(defs.map(d => [d.key, d]))
  for (const issue of list) {
    const key = pick(issue)
    if (!map.has(key)) {
      const group = make(key, key)
      map.set(key, group)
      defs.push(group)
    }
    map.get(key).items.push(issue)
  }
  return defs.filter(d => board || d.items.length || columns?.includes(d.key)).map(d => ({ ...d, count: d.items.length }))
}

/* ---------- tabs ---------- */

export function myIssuesFor(tab, issues) {
  switch (tab) {
    case 'created': return issues.filter(i => i.creator === ME)
    case 'subscribed': return issues.filter(i => isSubscribed(i, ME))
    case 'activity': return issues.filter(i => i.assignee === ME || i.creator === ME || isSubscribed(i, ME))
    default: return issues.filter(i => i.assignee === ME)
  }
}
// Like Linear, issues waiting in Triage stay out of the team's issue views until someone accepts them.
export function teamIssuesFor(tab, issues, teamId) {
  const t = issues.filter(i => i.team === teamId && i.status !== 'triage')
  if (tab === 'backlog') return t.filter(i => i.status === 'backlog')
  if (tab === 'active') return t.filter(i => ['todo', 'in-progress', 'in-review'].includes(i.status))
  return t
}

// Everything the list shows: filters, completed and sub-issue rules, ordering.
export function visibleIssues(base, { filters, prefs, team, index }) {
  let list = applyFilters(base, filters, index)
  const window = completedWindow(prefs.completed, team)
  list = list.filter(i => !isClosed(i) || keepClosed(i, window))
  // Descending keeps ties in their ascending order: sort the reversed list, then reverse it back.
  let sorted = prefs.orderDirection === 'desc' ? sortIssues([...list].reverse(), prefs.ordering).reverse() : sortIssues(list, prefs.ordering)
  // Order completed by recency: closed issues keep their places but fill them most recent first.
  if (prefs.completedByRecency) {
    const recent = sorted.filter(isClosed).sort((a, b) => completedDay(b) - completedDay(a))
    sorted = sorted.map(i => isClosed(i) ? recent.shift() : i)
  }
  return sorted
}

// Splits into top-level rows and a map of children by parent id (only parents that are visible).
export function nest(list, showSub) {
  const ids = new Set(list.map(i => i.id))
  const children = {}
  const top = []
  for (const i of list) {
    if (i.parent && ids.has(i.parent)) { if (showSub) (children[i.parent] ||= []).push(i) }
    else top.push(i)
  }
  return { top, children }
}

/* ---------- mutations ---------- */

// What a new issue starts with when it is added from a group or board column.
export function groupDefaults(grouping, g) {
  switch (grouping) {
    case 'status': return { status: g.key }
    case 'priority': return { priority: g.key }
    case 'assignee': return { assignee: g.key === 'none' ? null : g.key }
    case 'project': return { project: g.key === 'none' ? null : g.key }
    case 'label': return g.key === 'none' ? {} : { labels: [g.key] }
    default: return {}
  }
}

// Dropping a card on a column sets that property through the same setters as the menus,
// so the change is logged and Done completes open sub-issues.
export function moveToGroup(id, grouping, key) {
  const set = { status: setStatus, priority: setPriority, assignee: setAssignee, project: setProject }[grouping]
  if (!set) return
  set([id], ['assignee', 'project'].includes(grouping) && key === 'none' ? null : key)
}
