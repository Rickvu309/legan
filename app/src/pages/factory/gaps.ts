import type { CriterionVerdict, ReviewGap, WorkAttempt } from '../../../../shared/index.ts'

export function gapsOf({ criteria, evidence }: Pick<WorkAttempt, 'criteria' | 'evidence'>, verdicts: readonly CriterionVerdict[]): ReviewGap[] {
  const gaps: ReviewGap[] = []
  if (!evidence) gaps.push({ kind: 'evidence' })
  else {
    if (evidence.redacted) gaps.push({ kind: 'redacted' })
    if (!evidence.checks.length) gaps.push({ kind: 'checks' })
    for (const { name, status, reason } of evidence.checks) if (status !== 'passed') gaps.push({ kind: 'check', name, status, ...(reason && { reason }) })
    if (!evidence.patch || evidence.patchTruncated) gaps.push({ kind: 'changes' })
  }
  const judged = new Map(verdicts.map(item => [item.id, item.verdict]))
  for (const { id, text } of criteria) {
    const verdict = judged.get(id) ?? null
    if (verdict !== 'met') gaps.push({ kind: 'criterion', id, text, verdict })
  }
  return gaps
}
