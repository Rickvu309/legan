import type { AuditEntry, Issue } from '../../../../shared/index.ts'

export function auditTitles(log: readonly Pick<AuditEntry, 'issue'>[], issues: readonly Pick<Issue, 'id' | 'title'>[]) {
  const pending = new Set<string>()
  for (const e of log) if (e.issue != null) pending.add(e.issue)
  const titles = new Map<string, string>()
  if (!pending.size) return titles
  for (const issue of issues) {
    if (!pending.delete(issue.id)) continue
    titles.set(issue.id, issue.title)
    if (!pending.size) break
  }
  return titles
}
