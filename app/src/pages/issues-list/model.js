import { useMemo } from 'react'
import { reviewIndex, TODAY_DAY, WEEK_END } from '../issue/fields.js'
import { STATUSES, PRIORITIES, formatDate } from '../../design-system'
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
// Linear's order: the issue's own fields first, then what it belongs to
export const FILTER_FIELDS = [
  { id: 'status', label: 'Status', icon: 'issue' },
  { id: 'owner', label: 'Owner', icon: 'person' },
  { id: 'prepared', label: 'Prepared by', icon: 'bot' },
  { id: 'creator', label: 'Created by', icon: 'ilCreated' },
  { id: 'priority', label: 'Priority', icon: 'ilPriority' },
  { id: 'labels', label: 'Labels', icon: 'ilLabels' },
  { id: 'due', label: 'Due date', icon: 'calendar' },
  { separator: true },
  { id: 'project', label: 'Project', icon: 'project' },
  { id: 'review', label: 'Review state', icon: 'pencil' },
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
    case 'status': return v.includes(i.status)
    case 'priority': return v.includes(i.priority || 'none')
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
    case 'status': return STATUSES.find(x => x.id === v)?.label ?? v
    case 'priority': return PRIORITIES.find(x => x.id === v)?.label ?? v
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
// Linear's list order: work closest to done first, so In Review sits above In Progress
const LIST_STATUS_ORDER = ['triage', 'in-review', 'in-progress', 'todo', 'backlog', 'done', 'canceled']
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
      defs = [...state.labels.map(l => make(l.id, l.name, { labelId: l.id, dot: l.color })), make('none', 'No label')]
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

/* ---------- activity ---------- */

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
// Activity times are a clock time ("8:52 AM") today or a day ("Jan 12") before. A day after today was last year.
function activityMoment(time, today) {
  const day = /^([A-Z][a-z]{2}) (\d{1,2})$/.exec(time || '')
  if (day) {
    const month = MONTH_NAMES.indexOf(day[1])
    const date = new Date(today.getFullYear(), month, +day[2])
    return date > today ? new Date(today.getFullYear() - 1, month, +day[2]) : date
  }
  const clock = /^(\d{1,2}):(\d\d)\s?([AP])M$/.exec(time || '')
  const at = new Date(today)
  if (clock) at.setHours(+clock[1] % 12 + (clock[3] === 'P' ? 12 : 0), +clock[2])
  return at
}

// Linear names the last change in a few words: "Changed status", "Commented", "Created"
const VERBS = [
  [/^changed status|^marked .* as done|^accepted/, 'Changed status'],
  [/priority/, 'Changed priority'],
  [/^assigned|assignee/, 'Changed assignee'],
  [/ the label /, 'Changed labels'],
  [/due date/, 'Changed due date'],
  [/^moved |from its project/, 'Changed project'],
  [/^declined/, 'Declined'],
  [/^attached/, 'Attached a file'],
  [/^linked/, 'Added a link'],
  [/^prepared revision/, 'Prepared a revision'],
  [/^prepared/, 'Prepared a draft'],
]
const verbOf = entry => entry.kind === 'comment' ? 'Commented' : VERBS.find(([pattern]) => pattern.test(entry.text))?.[1] || 'Updated'

// The last thing that happened to each issue, newest first: { issue, at, note: 'Changed status on Jan 13' }
export function lastActivity(issues, activity, today) {
  return issues.map(issue => {
    let last = { verb: 'Created', at: activityMoment(issue.created, today) }
    for (const entry of activity?.[issue.id] || []) {
      for (const e of [entry, ...(entry.replies || []).map(r => ({ ...r, kind: 'comment' }))]) {
        const at = activityMoment(e.time, today)
        if (at >= last.at) last = { verb: verbOf(e), at }
      }
    }
    return { issue, at: last.at, note: `${last.verb} on ${formatDate(last.at, today)}` }
  }).sort((a, b) => b.at - a.at)
}

const DAY_MS = 86400000
export function daysAgoLabel(at, today) {
  const n = Math.round((new Date(today).setHours(0, 0, 0, 0) - new Date(at).setHours(0, 0, 0, 0)) / DAY_MS)
  if (n <= 0) return 'Today'
  if (n === 1) return 'Yesterday'
  if (n < 7) return n + ' days ago'
  if (n < 30) return n < 14 ? '1 week ago' : Math.floor(n / 7) + ' weeks ago'
  return n < 60 ? '1 month ago' : Math.floor(n / 30) + ' months ago'
}

// Linear's Activity tab groups issues by how long ago they last changed: "Today", "2 days ago", "2 weeks ago"
export function activityGroups(list, latest, today) {
  const groups = new Map()
  for (const issue of list) {
    const label = daysAgoLabel(latest.get(issue.id).at, today)
    if (!groups.has(label)) groups.set(label, { key: label, label, items: [] })
    groups.get(label).items.push(issue)
  }
  return [...groups.values()].map(g => ({ ...g, count: g.items.length }))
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

// The issues a list shows as rows of their own. With Show sub-issues off, a sub-issue whose parent is listed drops out.
export function listedIssues(list, showSub) {
  if (showSub) return list
  const ids = new Set(list.map(i => i.id))
  return list.filter(i => !(i.parent && ids.has(i.parent)))
}

// Linear's sub-issue tree inside one group. Every issue sits in its own group; a sub-issue nests under its parent
// when both are in the group. When an ancestor sits in another group, it shows above the sub-issue as a faded,
// inert context row, so the tree still reads. A sub-issue listed without its parent shows "› Parent" instead.
// nested: 'matching' (only listed sub-issues), 'all' (also the parent's other sub-issues from `extra`), 'hide' (flat rows).
// Returns [{ issue, depth, last, faded, parentTitle }].
export function treeRows(items, { listed, all, nested = 'matching', extra = [] }) {
  const byId = new Map(all.map(i => [i.id, i]))
  const parentTitle = i => (i.parent && byId.get(i.parent)?.title) || undefined
  if (nested === 'hide') return items.map(issue => ({ issue, depth: 0, last: false, parentTitle: parentTitle(issue) }))
  const own = new Set(items.map(i => i.id))
  const listedById = new Map(listed.map(i => [i.id, i]))
  // The group's issues, their listed ancestors, and with 'all' the parents' unlisted sub-issues
  const nodes = new Map()
  const order = new Map()
  items.forEach((issue, n) => {
    for (let at = issue, seen = 0; at && seen < 20; at = listedById.get(at.parent), seen++) {
      nodes.set(at.id, at)
      if (!order.has(at.id) || order.get(at.id) > n) order.set(at.id, n)
    }
  })
  if (nested === 'all') {
    for (const kid of extra) if (kid.parent && own.has(kid.parent) && !nodes.has(kid.id)) {
      nodes.set(kid.id, kid)
      order.set(kid.id, order.get(kid.parent) + 0.5)
    }
  }
  const kids = new Map()
  const roots = []
  for (const node of nodes.values()) {
    if (node.parent && nodes.has(node.parent)) { if (!kids.has(node.parent)) kids.set(node.parent, []); kids.get(node.parent).push(node) }
    else roots.push(node)
  }
  const byOrder = (a, b) => order.get(a.id) - order.get(b.id)
  const rows = []
  const add = (issue, depth, last) => {
    const faded = !own.has(issue.id) && listedById.has(issue.id)
    rows.push({ issue, depth, last, faded: faded || undefined, parentTitle: depth === 0 ? parentTitle(issue) : undefined })
    const list = (kids.get(issue.id) || []).sort(byOrder)
    list.forEach((kid, n) => add(kid, depth + 1, n === list.length - 1))
  }
  roots.sort(byOrder).forEach(issue => add(issue, 0, false))
  return rows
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
