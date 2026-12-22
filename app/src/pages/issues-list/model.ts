import { useMemo } from 'react'
import type { ActivityItem, Issue, IssueFilter, IssueListPrefs, Team } from '../../../../shared/index.ts'
import { reviewIndex, todayDay, todayISO, weekEnd } from '../../lib/issueFields.ts'
import { STATUSES, PRIORITIES, formatDate } from '../../design-system/index.ts'
import { update, useStore, type AppState } from '../../lib/store.ts'
import { isSubscribed, setStatus, setPriority, setAssignee, setProject } from '../issue/lib.ts'

type Prefs = Omit<IssueListPrefs, 'completed'> & { completed: IssueListPrefs['completed'] | boolean }
type PrefsChange = Partial<Prefs> | ((cur: Prefs) => Partial<Prefs>)
type ReviewIndex = ReturnType<typeof reviewIndex>
type ReviewEntry = ReviewIndex extends Map<string, infer E> ? E : never
type Named = { id: string; name: string }
type Ctx = { people: readonly Named[]; labels: readonly (Named & { color: string })[]; projects: readonly Named[]; teams?: readonly Team[] | undefined }
type ViewRecord = { kind: string; spec?: IssueFilter[] | undefined; rules?: string[] | undefined; team?: string | null | undefined; prefs?: Partial<Prefs> | undefined }
type Bounds = ReturnType<typeof dueBounds>
type Group = {
  key: string
  label: string | null
  items: Issue[]
  status?: string
  icon?: string
  tint?: string
  priority?: string
  assignee?: string | null
  person?: string
  project?: string | null
  labelId?: string
  dot?: string
}
type FilterField = { id: string; label: string; icon: string; separator?: false } | { separator: true; id?: undefined; label?: undefined; icon?: undefined }
type Compare = (a: Issue, b: Issue) => number
type TreeRow = { issue: Issue; depth: number; last: boolean; parentTitle: string | undefined }
type Setter = (ids: readonly string[], value: string | null) => void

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
  { id: 'created', label: 'Created', board: true },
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
  { id: 'month', label: 'Due this month' },
  { id: 'later', label: 'Later' },
  { id: 'none', label: 'No due date' },
]
export const FILTER_FIELDS: FilterField[] = [
  { id: 'team', label: 'Team', icon: 'teams' },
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

export function defaultPrefs(scope: string): IssueListPrefs {
  const my = scope === 'my'
  return {
    view: 'list',
    grouping: my ? 'due' : 'status',
    subGrouping: 'none',
    ordering: 'due',
    orderDirection: 'asc',
    completedByRecency: false,
    subIssues: true,
    completed: my ? 'none' : 'all',
    nested: 'matching',
    props: { id: true, status: true, owner: true, reviewer: false, priority: true, due: true, labels: true, project: false, created: false },
    collapsed: {},
  }
}

type ListedView<V> = V & { spec: IssueFilter[]; team?: string | null | undefined; prefs?: Partial<Prefs> | undefined; tab?: string | undefined }
export function listedView<V extends ViewRecord>(view: V | null | undefined, me: string): ListedView<V> | null {
  if (!view || view.kind === 'projects') return null
  if (view.spec) return view as ListedView<V>
  const { spec, team, prefs } = rulesView(view.rules || [], me)
  return { ...view, spec, team, prefs: { ...prefs, ...view.prefs } }
}
function saved(state: AppState, scope: string) {
  if (!scope.startsWith('view:')) return null
  const id = scope.slice(5)
  const view = state.savedViews.find(v => v.id === id) || state.orgViews?.find(v => v.id === id)
  return listedView(view, state.session?.me)
}
export const prefsOf = (state: AppState, scope: string): Prefs => ({ ...defaultPrefs(scope), ...saved(state, scope)?.prefs, ...state.issuesList?.prefs?.[scope] })
export const filtersOf = (state: AppState, scope: string): IssueFilter[] => state.issuesList?.filters?.[scope] || saved(state, scope)?.spec || []

export function setPrefs(scope: string, changes: PrefsChange): void {
  update(s => {
    const cur = prefsOf(s, scope)
    const next = { ...cur, ...(typeof changes === 'function' ? changes(cur) : changes) }
    return { issuesList: { ...s.issuesList, prefs: { ...s.issuesList?.prefs, [scope]: next as IssueListPrefs } } }
  })
}
export function setFilters(scope: string, fn: IssueFilter[] | ((cur: IssueFilter[]) => IssueFilter[])): void {
  update(s => {
    const cur = filtersOf(s, scope)
    const next = typeof fn === 'function' ? fn(cur) : fn
    return { issuesList: { ...s.issuesList, filters: { ...s.issuesList?.filters, [scope]: next } } }
  })
}

export const isClosed = (i: Pick<Issue, 'status'>): boolean => CLOSED.includes(i.status)

export const COMPLETED_WINDOWS = [
  { id: 'all', label: 'All' },
  { id: 'day', label: 'Past day', days: 1 },
  { id: 'week', label: 'Past week', days: 7 },
  { id: 'month', label: 'Past month', days: 30 },
  { id: 'none', label: 'None' },
]
export function completedWindow(value: string | boolean | undefined, team: unknown): string {
  const known = COMPLETED_WINDOWS.find(w => w.id === value)
  if (known) return known.id
  return value === true || team ? 'all' : 'none'
}
export const completedDay = (i: Pick<Issue, 'completedSort' | 'dueSort'>, day: number = todayDay()): number => i.completedSort ?? Math.min(i.dueSort ?? day, day)
function keepClosed(window: string): (i: Issue) => boolean {
  if (window === 'all') return () => true
  const days = COMPLETED_WINDOWS.find(w => w.id === window)?.days
  if (days == null) return () => false
  const day = todayDay()
  return (i: Issue) => day - completedDay(i, day) <= days
}

export function useReviewIndex() {
  const reviews = useStore(s => s.reviews)
  const sessions = useStore(s => s.agentSessions)
  const me = useStore(s => s.session.me)
  return useMemo(() => reviewIndex(reviews, sessions, me), [reviews, sessions, me])
}

export function dueBounds() {
  const today = todayDay()
  const monthStart = today - Number(todayISO().slice(8, 10)) + 1
  return { today, weekEnd: weekEnd(), monthStart, monthEnd: monthStart + 30 }
}
export function dueBucket(i: Pick<Issue, 'dueSort' | 'status'>, bounds: Bounds = dueBounds()): string {
  if (i.dueSort == null) return 'none'
  if (i.dueSort < bounds.today) return isClosed(i) ? 'earlier' : 'overdue'
  if (i.dueSort <= bounds.weekEnd) return 'week'
  return 'later'
}

function valuesMatch(f: IssueFilter, i: Issue, review: ReviewEntry | undefined, bounds: Bounds): boolean {
  const v: readonly unknown[] = f.values
  const states: ReadonlySet<string> | undefined = review?.states
  switch (f.field) {
    case 'team': return v.includes(i.team)
    case 'status': return v.includes(i.status)
    case 'priority': return v.includes(i.priority || 'none')
    case 'owner': return v.includes(i.assignee ?? 'none')
    case 'prepared': return v.includes(review?.by ?? (i.draft ? 'legan' : i.assignee))
    case 'creator': return v.includes(i.creator)
    case 'review': return f.values.some(r => states?.has(r))
    case 'labels': return (i.labels || []).some(l => v.includes(l))
    case 'project': return v.includes(i.project ?? 'none')
    case 'due': { const b = dueBucket(i, bounds); return v.includes(b === 'earlier' ? 'overdue' : b) || (v.includes('month') && i.dueSort != null && i.dueSort >= bounds.monthStart && i.dueSort <= bounds.monthEnd) }
    case 'text': return v.every(t => (i.id + ' ' + i.title).toLowerCase().includes(String(t).toLowerCase()))
    default: return true
  }
}
export function applyFilters(issues: Issue[], filters: readonly IssueFilter[], index?: ReviewIndex): Issue[] {
  if (!filters.length) return issues
  const bounds = dueBounds()
  return issues.filter(i => filters.every(f => valuesMatch(f, i, index?.get(i.id), bounds) !== !!f.not))
}

export function filterLabel(f: IssueFilter, state: Ctx): string {
  const names = f.values.map(v => valueLabel(f.field, v, state))
  const field = f.field === 'text' ? 'Text' : FILTER_FIELDS.find(x => x.id === f.field)?.label
  return `${field}${f.not ? ' is not' : ''}: ${names.length > 2 ? names.length + ' selected' : names.join(', ')}`
}
export function filterSentences(filters: readonly IssueFilter[], state: Ctx): string[] {
  return filters.map(f => {
    const field = f.field === 'text' ? 'Text' : FILTER_FIELDS.find(x => x.id === f.field)?.label
    return `${field} ${f.not ? 'is not' : 'is'} ${f.values.map(v => valueLabel(f.field, v, state)).join(' or ')}`
  })
}
export function valueLabel(field: string, v: string, state: Ctx): string {
  switch (field) {
    case 'owner': case 'prepared': case 'creator':
      if (v === 'none') return 'Unassigned'
      return v === 'legan' ? 'Legan' : state.people.find(p => p.id === v)?.name ?? v
    case 'team': return state.teams?.find(t => t.id === v)?.name ?? v
    case 'status': return STATUSES.find(x => x.id === v)?.label ?? v
    case 'priority': return PRIORITIES.find(x => x.id === v)?.label ?? v
    case 'review': return REVIEW_STATES.find(r => r.id === v)?.label ?? v
    case 'labels': return state.labels.find(l => l.id === v)?.name ?? v
    case 'project': return v === 'none' ? 'No project' : state.projects.find(p => p.id === v)?.name ?? v
    case 'due': return DUE_OPTIONS.find(d => d.id === v)?.label ?? v
    default: return String(v)
  }
}

const PRIO_RANK: Record<string, number> = { urgent: 0, high: 1, medium: 2, low: 3, none: 4 }
const STATUS_RANK: Record<string, number> = Object.fromEntries(STATUSES.map((s, i) => [s.id, i]))
const idNum = (i: Issue) => Number(String(i.id).split('-').pop())

export function sortIssues(list: readonly Issue[], ordering: string): Issue[] {
  const compare: Partial<Record<string, Compare>> = {
    due: (a, b) => (a.dueSort ?? 999) - (b.dueSort ?? 999),
    priority: (a, b) => PRIO_RANK[a.priority || 'none']! - PRIO_RANK[b.priority || 'none']!,
    status: (a, b) => STATUS_RANK[a.status]! - STATUS_RANK[b.status]!,
    id: (a, b) => a.id.split('-')[0]!.localeCompare(b.id.split('-')[0]!) || idNum(a) - idNum(b),
    title: (a, b) => a.title.localeCompare(b.title),
  }
  const by = compare[ordering] || (() => 0)
  return [...list].sort(by)
}

const LIST_STATUS_ORDER = ['triage', 'in-review', 'in-progress', 'todo', 'backlog', 'done', 'canceled']
export function groupIssues(list: Issue[], grouping: string, state: Ctx, { columns, board }: { columns?: readonly string[]; board?: boolean } = {}): (Group & { count: number })[] {
  const make = (key: string, label: string | null, extra: Partial<Group> = {}): Group => ({ key, label, items: [], ...extra })
  let defs: Group[] = []
  let pick: (i: Issue) => string
  switch (grouping) {
    case 'status':
      defs = (board ? STATUSES.map(s => s.id).filter(id => id !== 'triage') : LIST_STATUS_ORDER).map(id => { const s = STATUSES.find(x => x.id === id)!; return make(s.id, s.label, { status: s.id, icon: s.icon, tint: s.color }) })
      pick = i => i.status
      break
    case 'priority':
      defs = [...PRIORITIES].sort((a, b) => PRIO_RANK[a.id]! - PRIO_RANK[b.id]!).map(p => make(p.id, p.label, { priority: p.id, icon: p.icon }))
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
    case 'due': {
      defs = [make('overdue', 'Overdue'), make('week', 'Due this week'), make('later', 'Later'), make('none', 'No due date'), make('earlier', 'Earlier')]
      const bounds = dueBounds()
      pick = i => dueBucket(i, bounds)
      break
    }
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
    map.get(key)!.items.push(issue)
  }
  return defs.filter(d => board || d.items.length || columns?.includes(d.key)).map(d => ({ ...d, count: d.items.length }))
}

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
function activityMoment(time: string | undefined, today: Date): Date {
  const day = /^([A-Z][a-z]{2}) (\d{1,2})$/.exec(time || '')
  if (day) {
    const month = MONTH_NAMES.indexOf(day[1]!)
    const date = new Date(today.getFullYear(), month, +day[2]!)
    return date > today ? new Date(today.getFullYear() - 1, month, +day[2]!) : date
  }
  const clock = /^(\d{1,2}):(\d\d)\s?([AP])M$/.exec(time || '')
  const at = new Date(today)
  if (clock) at.setHours(+clock[1]! % 12 + (clock[3] === 'P' ? 12 : 0), +clock[2]!)
  return at
}

const VERBS: [RegExp, string][] = [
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
const verbOf = (entry: { kind: string; text?: string | undefined }) => entry.kind === 'comment' ? 'Commented' : VERBS.find(([pattern]) => pattern.test(entry.text as string))?.[1] || 'Updated'

export function lastActivity(issues: readonly Issue[], activity: Record<string, ActivityItem[]> | undefined, today: Date) {
  return issues.map(issue => {
    let last = { verb: 'Created', at: activityMoment(issue.created, today) }
    for (const entry of activity?.[issue.id] || []) {
      for (const e of [entry, ...(entry.replies || []).map(r => ({ ...r, kind: 'comment' }))]) {
        const at = activityMoment(e.time, today)
        if (at >= last.at) last = { verb: verbOf(e), at }
      }
    }
    return { issue, at: last.at, note: `${last.verb} on ${formatDate(last.at, today)}` }
  }).sort((a, b) => b.at.getTime() - a.at.getTime())
}

const DAY_MS = 86400000
export function daysAgoLabel(at: Date, today: Date): string {
  const n = Math.round((new Date(today).setHours(0, 0, 0, 0) - new Date(at).setHours(0, 0, 0, 0)) / DAY_MS)
  if (n <= 0) return 'Today'
  if (n === 1) return 'Yesterday'
  if (n < 7) return n + ' days ago'
  if (n < 30) return n < 14 ? '1 week ago' : Math.floor(n / 7) + ' weeks ago'
  return n < 60 ? '1 month ago' : Math.floor(n / 30) + ' months ago'
}

export function activityGroups(list: readonly Issue[], latest: ReadonlyMap<string, { at: Date }>, today: Date): (Group & { count: number })[] {
  const groups = new Map<string, Group>()
  for (const issue of list) {
    const label = daysAgoLabel(latest.get(issue.id)!.at, today)
    if (!groups.has(label)) groups.set(label, { key: label, label, items: [] })
    groups.get(label)!.items.push(issue)
  }
  return [...groups.values()].map(g => ({ ...g, count: g.items.length }))
}

export function myIssuesFor(tab: string, issues: Issue[]): Issue[] {
  switch (tab) {
    case 'created': return issues.filter(i => i.creator === ME)
    case 'subscribed': return issues.filter(i => isSubscribed(i, ME))
    case 'activity': return issues.filter(i => i.assignee === ME || i.creator === ME || isSubscribed(i, ME))
    default: return issues.filter(i => i.assignee === ME)
  }
}
export function teamIssuesFor(tab: string, issues: Issue[], teamId: string | null | undefined): Issue[] {
  const t = issues.filter(i => (teamId == null || i.team === teamId) && i.status !== 'triage')
  if (tab === 'backlog') return t.filter(i => i.status === 'backlog')
  if (tab === 'active') return t.filter(i => ['todo', 'in-progress', 'in-review'].includes(i.status))
  return t
}

export function visibleIssues(base: Issue[], { filters, prefs, team, index }: { filters: readonly IssueFilter[]; prefs: Pick<Prefs, 'completed' | 'orderDirection' | 'ordering' | 'completedByRecency'>; tab?: string; team: boolean; index?: ReviewIndex }): Issue[] {
  let list = applyFilters(base, filters, index)
  const keep = keepClosed(completedWindow(prefs.completed, team))
  list = list.filter(i => !isClosed(i) || keep(i))
  let sorted = prefs.orderDirection === 'desc' ? sortIssues([...list].reverse(), prefs.ordering).reverse() : sortIssues(list, prefs.ordering)
  if (prefs.completedByRecency) {
    const day = todayDay()
    const recent = sorted.filter(isClosed).sort((a, b) => completedDay(b, day) - completedDay(a, day))
    sorted = sorted.map(i => isClosed(i) ? recent.shift()! : i)
  }
  return sorted
}

export function nest(list: readonly Issue[], showSub: boolean): { top: Issue[]; children: Record<string, Issue[]> } {
  const ids = new Set(list.map(i => i.id))
  const children: Record<string, Issue[]> = {}
  const top: Issue[] = []
  for (const i of list) {
    if (i.parent && ids.has(i.parent)) { if (showSub) (children[i.parent] ||= []).push(i) }
    else top.push(i)
  }
  return { top, children }
}

export function listedIssues(list: Issue[], showSub: boolean): Issue[] {
  if (showSub) return list
  const ids = new Set(list.map(i => i.id))
  return list.filter(i => !(i.parent && ids.has(i.parent)))
}

const idMaps = new WeakMap<readonly Issue[], Map<string, Issue>>()
function idMap(list: readonly Issue[]): Map<string, Issue> {
  let map = idMaps.get(list)
  if (!map) idMaps.set(list, map = new Map(list.map(i => [i.id, i])))
  return map
}

export function treeRows(items: readonly Issue[], { all, nested = 'matching', extra = [] }: { all: readonly Issue[]; nested?: string; extra?: readonly Issue[] }): TreeRow[] {
  const byId = idMap(all)
  const parentTitle = (i: Issue) => (i.parent && byId.get(i.parent)?.title) || undefined
  if (nested === 'hide') return items.map(issue => ({ issue, depth: 0, last: false, parentTitle: parentTitle(issue) }))
  const nodes = new Map<string, Issue>()
  const order = new Map<string, number>()
  items.forEach((issue, n) => { nodes.set(issue.id, issue); order.set(issue.id, n) })
  if (nested === 'all') {
    for (const kid of extra) if (kid.parent && nodes.has(kid.parent) && !nodes.has(kid.id)) {
      nodes.set(kid.id, kid)
      order.set(kid.id, order.get(kid.parent)! + 0.5)
    }
  }
  const kids = new Map<string, Issue[]>()
  const roots: Issue[] = []
  for (const node of nodes.values()) {
    if (node.parent && nodes.has(node.parent)) { if (!kids.has(node.parent)) kids.set(node.parent, []); kids.get(node.parent)!.push(node) }
    else roots.push(node)
  }
  const byOrder = (a: Issue, b: Issue) => order.get(a.id)! - order.get(b.id)!
  const rows: TreeRow[] = []
  const add = (issue: Issue, depth: number, last: boolean) => {
    rows.push({ issue, depth, last, parentTitle: depth === 0 ? parentTitle(issue) : undefined })
    const list = (kids.get(issue.id) || []).sort(byOrder)
    list.forEach((kid, n) => add(kid, depth + 1, n === list.length - 1))
  }
  roots.sort(byOrder).forEach(issue => add(issue, 0, false))
  return rows
}

export function groupDefaults(grouping: string, g: { key: string }): { status?: string; priority?: string; assignee?: string | null; project?: string | null; labels?: string[] } {
  switch (grouping) {
    case 'status': return { status: g.key }
    case 'priority': return { priority: g.key }
    case 'assignee': return { assignee: g.key === 'none' ? null : g.key }
    case 'project': return { project: g.key === 'none' ? null : g.key }
    case 'label': return g.key === 'none' ? {} : { labels: [g.key] }
    default: return {}
  }
}

export function moveToGroup(id: string, grouping: string, key: string): void {
  const setters = { status: setStatus, priority: setPriority, assignee: setAssignee, project: setProject } as Partial<Record<string, Setter>>
  const set = setters[grouping]
  if (!set) return
  set([id], ['assignee', 'project'].includes(grouping) && key === 'none' ? null : key)
}

const DUE_RULES: Record<string, string> = { week: 'week', overdue: 'overdue', month: 'month', january: 'month', before: 'month' }

function rulesView(rules: readonly string[], me: string) {
  const spec: IssueFilter[] = []
  const prefs: Partial<Prefs> = {}
  let team: string | null = null
  const add = (field: string, value: string, not = false) => {
    const kept = spec.find(f => f.field === field && !!f.not === not)
    if (kept) kept.values.push(value)
    else spec.push(not ? { field, values: [value], not } : { field, values: [value] })
  }
  for (const rule of rules) {
    const at = rule.indexOf(':')
    const field = rule.slice(0, at), value = rule.slice(at + 1)
    if (field === 'group') prefs.grouping = 'assignee'
    else if (field === 'team') team ??= value
    else if (field === 'assignee') add('owner', value === 'me' ? me : value)
    else if (field === 'status' && value === 'open') { add('status', 'done', true); add('status', 'canceled', true) }
    else if (field === 'status') add('status', value)
    else if (field === 'due') add('due', DUE_RULES[value] ?? value)
    else if (field === 'review' || field === 'project') add(field, value)
  }
  return { spec, team, prefs }
}
