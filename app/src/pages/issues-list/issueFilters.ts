import type { Issue, IssueFilter } from '../../../../shared/index.ts'
import { todayDay, todayISO, weekEnd, type reviewIndex } from '../../lib/issueFields.ts'

export type ReviewIndex = ReturnType<typeof reviewIndex>
type ReviewEntry = ReturnType<ReviewIndex['get']>
type Bounds = ReturnType<typeof dueBounds>

export const isClosed = (i: Pick<Issue, 'status'>): boolean => i.status === 'done' || i.status === 'canceled'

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

function filterValues(field: string, i: Issue, review: ReviewEntry, bounds: Bounds): string | string[] | null | undefined {
  switch (field) {
    case 'team': return i.team ?? null
    case 'status': return i.status ?? null
    case 'priority': return i.priority || 'none'
    case 'owner': return i.assignee ?? 'none'
    case 'prepared': return review?.by ?? (i.draft ? 'legan' : i.assignee) ?? null
    case 'creator': return i.creator ?? null
    case 'review': return review ? [...review.states] : []
    case 'labels': return i.labels || []
    case 'project': return i.project ?? 'none'
    case 'due': {
      const bucket = dueBucket(i, bounds)
      const value = bucket === 'earlier' ? 'overdue' : bucket
      return i.dueSort != null && i.dueSort >= bounds.monthStart && i.dueSort <= bounds.monthEnd ? [value, 'month'] : value
    }
    default: return undefined
  }
}

function valuesMatch(f: IssueFilter, i: Issue, review: ReviewEntry, bounds: Bounds): boolean {
  if (f.field === 'text') return f.values.every(t => (i.id + ' ' + i.title).toLowerCase().includes(String(t).toLowerCase()))
  const values = filterValues(f.field, i, review, bounds)
  if (Array.isArray(values)) return values.some(value => f.values.includes(value))
  return values === undefined || (values !== null && f.values.includes(values))
}

export function applyFilters(issues: Issue[], filters: readonly IssueFilter[], index?: ReviewIndex): Issue[] {
  if (!filters.length) return issues
  const bounds = dueBounds()
  return issues.filter(i => filters.every(f => valuesMatch(f, i, index?.get(i.id), bounds) !== !!f.not))
}

export function filterCounts(issues: readonly Issue[], fields: readonly string[], index?: ReviewIndex) {
  const bounds = dueBounds()
  const counts = new Map(fields.map(field => [field, new Map<string | number, number>()]))
  for (const issue of issues) {
    const review = index?.get(issue.id)
    for (const [field, options] of counts) {
      const values = filterValues(field, issue, review, bounds)
      if (values == null) continue
      if (Array.isArray(values)) {
        const distinct = field === 'labels' && values.length > 1 ? new Set(values) : values
        for (const value of distinct) options.set(value, (options.get(value) ?? 0) + 1)
      } else options.set(values, (options.get(values) ?? 0) + 1)
    }
  }
  return counts
}
