import { isDeepStrictEqual } from 'node:util'

type Data = Readonly<Record<string, unknown>>

const isClosed = (issue: Data): boolean => issue['status'] === 'done' || issue['status'] === 'canceled'
const fileIds = (files: unknown): unknown[] => (Array.isArray(files) ? files.map(file => (file as { fileId?: unknown } | null)?.fileId ?? null) : [])
const contentOf = (issue: Data): unknown[] => [
  issue['title'] ?? null, issue['description'] ?? '', issue['status'] ?? null, issue['priority'] ?? 'none', issue['assignee'] ?? null,
  issue['labels'] ?? [], issue['project'] ?? null, issue['parent'] ?? null, issue['dueDate'] ?? issue['due'] ?? null, fileIds(issue['files']),
]

export function withIssueTimes(before: Data | null, next: Data, now: string): Record<string, unknown> {
  const { finishedAt: _finishedAt, changedAt: _changedAt, ...issue } = next
  const finishedAt = !isClosed(issue) ? undefined : before && isClosed(before) ? before['finishedAt'] : now
  const changedAt = before && !isDeepStrictEqual(contentOf(before), contentOf(issue)) ? now : before?.['changedAt']
  return { ...issue, ...(finishedAt !== undefined && { finishedAt }), ...(changedAt !== undefined && { changedAt }) }
}
