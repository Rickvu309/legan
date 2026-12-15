import { STATUSES, PRIORITIES } from '../../design-system'
import { getState, update } from '../../lib/store.js'

export const ME = 'mv'
export const TODAY_DAY = 13
export const WEEK_END = 17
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
    subIssues: true,
    completed: false,
    props: { id: true, status: true, owner: true, reviewer: false, priority: true, due: true, labels: true, project: false },
    collapsed: {},
  }
}

export const usePrefsOf = (state, scope) => ({ ...defaultPrefs(scope), ...(state.issuesList?.prefs?.[scope] || {}) })
export const filtersOf = (state, scope) => state.issuesList?.filters?.[scope] || []

export function setPrefs(scope, changes) {
  update(s => {
    const cur = { ...defaultPrefs(scope), ...(s.issuesList?.prefs?.[scope] || {}) }
    const next = { ...cur, ...(typeof changes === 'function' ? changes(cur) : changes) }
    return { issuesList: { ...s.issuesList, prefs: { ...s.issuesList?.prefs, [scope]: next } } }
  })
}
export function setFilters(scope, fn) {
  update(s => {
    const cur = s.issuesList?.filters?.[scope] || []
    const next = typeof fn === 'function' ? fn(cur) : fn
    return { issuesList: { ...s.issuesList, filters: { ...s.issuesList?.filters, [scope]: next } } }
  })
}

/* ---------- classification ---------- */

export const isClosed = i => CLOSED.includes(i.status)

export function reviewStates(i) {
  const out = []
  if (!isClosed(i) && i.assignee === ME && (i.status === 'todo' || i.status === 'in-review')) out.push('waiting')
  if (i.status === 'in-review') out.push('ready')
  if (i.status === 'in-progress') out.push('drafting')
  if (i.status === 'todo') out.push('input')
  if (i.status === 'done') out.push('approved')
  return out
}

export function dueBucket(i) {
  if (i.dueSort == null) return 'none'
  if (i.dueSort < TODAY_DAY) return isClosed(i) ? 'earlier' : 'overdue'
  if (i.dueSort <= WEEK_END) return 'week'
  return 'later'
}

export function preparedBy(i) { return i.draft ? 'legan' : i.assignee }

function valuesMatch(f, i) {
  const v = f.values
  switch (f.field) {
    case 'owner': return v.includes(i.assignee ?? 'none')
    case 'prepared': return v.includes(preparedBy(i))
    case 'creator': return v.includes(i.creator)
    case 'review': return reviewStates(i).some(r => v.includes(r))
    case 'labels': return (i.labels || []).some(l => v.includes(l))
    case 'project': return v.includes(i.project ?? 'none')
    case 'due': { const b = dueBucket(i); return v.includes(b === 'earlier' ? 'overdue' : b) }
    case 'text': return v.every(t => (i.id + ' ' + i.title).toLowerCase().includes(String(t).toLowerCase()))
    default: return true
  }
}
// f.not flips a filter to Linear's "is not"
export const applyFilters = (issues, filters) => filters.length ? issues.filter(i => filters.every(f => valuesMatch(f, i) !== !!f.not)) : issues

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
const LIST_STATUS_ORDER = ['in-progress', 'in-review', 'todo', 'backlog', 'done', 'canceled']
export function groupIssues(list, grouping, state, { columns, board } = {}) {
  const make = (key, label, extra = {}) => ({ key, label, items: [], ...extra })
  let defs = []
  let pick
  switch (grouping) {
    case 'status':
      defs = (board ? STATUSES.map(s => s.id) : LIST_STATUS_ORDER).map(id => { const s = STATUSES.find(x => x.id === id); return make(s.id, s.label, { status: s.id, icon: s.icon }) })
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
  const map = Object.fromEntries(defs.map(d => [d.key, d]))
  for (const i of list) (map[pick(i)] || (map[pick(i)] = make(pick(i), pick(i)))).items.push(i)
  return defs.filter(d => board || d.items.length || columns?.includes(d.key)).map(d => ({ ...d, count: d.items.length }))
}

/* ---------- tabs ---------- */

export function myIssuesFor(tab, issues) {
  switch (tab) {
    case 'created': return issues.filter(i => i.creator === ME)
    case 'subscribed': return issues.filter(i => i.subscribed === true || (i.subscribed == null && (i.assignee === ME || i.creator === ME)))
    case 'activity': return issues.filter(i => i.assignee === ME || i.creator === ME || i.subscribed === true)
    default: return issues.filter(i => i.assignee === ME)
  }
}
export function teamIssuesFor(tab, issues, teamId) {
  const t = issues.filter(i => i.team === teamId)
  if (tab === 'backlog') return t.filter(i => i.status === 'backlog')
  if (tab === 'active') return t.filter(i => ['todo', 'in-progress', 'in-review'].includes(i.status))
  return t
}

// Everything the list shows: filters, completed and sub-issue rules, ordering.
export function visibleIssues(base, { filters, prefs, tab, team }) {
  let list = applyFilters(base, filters)
  const keepClosed = prefs.completed || (team && tab === 'all')
  if (!keepClosed) list = list.filter(i => !isClosed(i))
  return sortIssues(list, prefs.ordering)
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

export function applyToIssues(ids, changes) {
  const set = new Set(ids)
  update(s => ({ issues: s.issues.map(i => set.has(i.id) ? { ...i, ...(typeof changes === 'function' ? changes(i) : changes) } : i) }))
}

export function dueChanges(day) {
  if (day == null) return { due: null, dueSort: null, dueFull: null }
  return { due: 'Jan ' + day, dueSort: day, dueFull: null }
}

export const getIssue = id => getState().issues.find(i => i.id === id)
