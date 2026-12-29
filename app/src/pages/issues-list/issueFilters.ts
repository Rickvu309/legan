import type { Issue, IssueFilter } from '../../../../shared/index.ts'
import { findsIn } from '../../design-system/index.ts'
import { todayDay, todayISO, weekEnd, type reviewIndex } from '../../lib/issueFields.ts'

export type ReviewIndex = ReturnType<typeof reviewIndex>
type ReviewEntry = ReviewIndex extends Map<string, infer E> ? E : never
type Bounds = ReturnType<typeof dueBounds>

const CLOSED = ['done', 'canceled']
export const isClosed = (i: Pick<Issue, 'status'>): boolean => CLOSED.includes(i.status)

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

export function byDueDate(a: Pick<Issue, 'dueSort'>, b: Pick<Issue, 'dueSort'>): number {
  if (a.dueSort == null || b.dueSort == null) return Number(a.dueSort == null) - Number(b.dueSort == null)
  return a.dueSort - b.dueSort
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
    case 'text': return v.every(t => t === '' || findsIn(String(t))(i.id + ' ' + i.title))
    default: return true
  }
}
export function applyFilters(issues: Issue[], filters: readonly IssueFilter[], index?: ReviewIndex): Issue[] {
  if (!filters.length) return issues
  const bounds = dueBounds()
  return issues.filter(i => filters.every(f => valuesMatch(f, i, index?.get(i.id), bounds) !== !!f.not))
}

export function filterCounts(issues: readonly Issue[], fields: readonly string[], index?: ReviewIndex) {
  const bounds = dueBounds()
  const counts = new Map(fields.map(field => [field, new Map<string | number, number>()]))
  const add = (field: string, value: string | null) => {
    const options = counts.get(field)
    if (options && value != null) options.set(value, (options.get(value) ?? 0) + 1)
  }
  const showReviews = counts.has('prepared') || counts.has('review')
  for (const issue of issues) {
    add('team', issue.team)
    add('status', issue.status)
    add('priority', issue.priority || 'none')
    add('owner', issue.assignee ?? 'none')
    add('creator', issue.creator)
    add('project', issue.project ?? 'none')
    const labels = issue.labels || []
    for (const label of labels.length > 1 ? new Set(labels) : labels) add('labels', label)
    const due = dueBucket(issue, bounds)
    add('due', due === 'earlier' ? 'overdue' : due)
    if (issue.dueSort != null && issue.dueSort >= bounds.monthStart && issue.dueSort <= bounds.monthEnd) add('due', 'month')
    if (showReviews) {
      const review = index?.get(issue.id)
      add('prepared', review?.by ?? (issue.draft ? 'legan' : issue.assignee))
      if (review) for (const state of review.states) add('review', state)
    }
  }
  return counts
}
