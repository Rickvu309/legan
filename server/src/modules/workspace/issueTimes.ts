import { isDeepStrictEqual } from 'node:util'

type Data = Readonly<Record<string, unknown>>

const isClosed = (issue: Data): boolean => issue['status'] === 'done' || issue['status'] === 'canceled'
const fileIds = (files: unknown): unknown[] => (Array.isArray(files) ? files.map(file => (file as { fileId?: unknown } | null)?.fileId ?? null) : [])
const contentOf = (issue: Data): unknown[] => [
  issue['title'] ?? null, issue['description'] ?? '', issue['status'] ?? null, issue['priority'] ?? 'none', issue['assignee'] ?? null,
  issue['labels'] ?? [], issue['project'] ?? null, issue['parent'] ?? null, issue['dueDate'] ?? issue['due'] ?? null, fileIds(issue['files']),
]

type Known = { lastFinished: () => Promise<unknown>; isDeleted: (collection: string, id: string) => Promise<boolean> }

const labelsOf = (issue: Data): unknown[] => (Array.isArray(issue['labels']) ? issue['labels'] : [])

async function lostOnlyDeleted(before: Data, next: Data, isDeleted: Known['isDeleted']): Promise<boolean> {
  const labels = labelsOf(before).filter(label => !labelsOf(next).includes(label))
  const cleared = ['project', 'parent'].filter(field => before[field] && !next[field])
  const kept = { ...next, ...Object.fromEntries(cleared.map(field => [field, before[field]])), labels: [...labelsOf(next), ...labels] }
  const was = { ...before, labels: [...labelsOf(before).filter(label => !labels.includes(label)), ...labels] }
  if (!isDeepStrictEqual(contentOf(was), contentOf(kept))) return false
  const lost = [...labels.map(label => ['labels', label]), ...cleared.map(field => [field === 'project' ? 'projects' : 'issues', before[field]])]
  for (const [collection, id] of lost) if (!await isDeleted(String(collection), String(id))) return false
  return true
}

export async function withIssueTimes(before: Data | null, next: Data, now: string, { lastFinished, isDeleted }: Known): Promise<Record<string, unknown>> {
  const { finishedAt: sent, changedAt: _changedAt, ...issue } = next
  const finished = async () => (before && typeof sent === 'string' && await lastFinished() === sent ? sent : now)
  const finishedAt = !isClosed(issue) ? undefined : before && isClosed(before) ? before['finishedAt'] : await finished()
  const changed = before && !isDeepStrictEqual(contentOf(before), contentOf(issue)) && !await lostOnlyDeleted(before, issue, isDeleted)
  const changedAt = changed ? now : before?.['changedAt']
  return { ...issue, ...(finishedAt !== undefined && { finishedAt }), ...(changedAt !== undefined && { changedAt }) }
}
