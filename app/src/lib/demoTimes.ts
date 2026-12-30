import type { Issue } from '../../../shared/index.ts'

const CONTENT = ['title', 'description', 'status', 'priority', 'assignee', 'labels', 'project', 'parent', 'dueDate', 'due', 'files'] as const satisfies readonly (keyof Issue)[]
const isClosed = (issue: Issue): boolean => issue.status === 'done' || issue.status === 'canceled'

export function withDemoTimes(before: Issue, next: Issue, now: string): Issue {
  const { finishedAt: sent, changedAt, ...issue } = next
  const finishedAt = !isClosed(next) ? undefined : isClosed(before) ? before.finishedAt : sent && sent !== before.finishedAt ? sent : now
  const lastChange = CONTENT.some(field => before[field] !== next[field]) ? now : changedAt
  return { ...issue, ...(finishedAt && { finishedAt }), ...(lastChange && { changedAt: lastChange }) }
}
