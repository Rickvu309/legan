import type { CriterionVerdict, ReviewGap, WorkAttempt, WorkCheck } from '../../../../shared/index.ts'

type Evident = Pick<WorkAttempt, 'checks' | 'evidence'>

const UNREPORTED = 'The computer lists this check but sent no result for it.'
const UNPROVED_PASS = 'It was reported as passed, but without an exit code of 0.'

const honest = (check: WorkCheck): WorkCheck => {
  if (check.status !== 'passed' || check.exitCode === 0) return check
  return { ...check, status: check.exitCode === null ? 'not_run' : 'failed', reason: check.reason ?? UNPROVED_PASS }
}

export function checksOf({ checks: listed, evidence }: Evident): WorkCheck[] {
  if (!evidence) return []
  const missing = listed.filter(({ name, command }) => !evidence.checks.some(item => item.name === name && item.command === command))
  return [
    ...evidence.checks.map(honest),
    ...missing.map(({ name, command }): WorkCheck => ({ name, command, status: 'not_run', exitCode: null, durationMs: null, log: null, reason: UNREPORTED })),
  ]
}

export function gapsOf(attempt: Evident & Pick<WorkAttempt, 'criteria'>, verdicts: readonly CriterionVerdict[], changesShown: boolean): ReviewGap[] {
  const { criteria, evidence } = attempt
  const gaps: ReviewGap[] = []
  if (!evidence) gaps.push({ kind: 'evidence' })
  else {
    if (evidence.redacted) gaps.push({ kind: 'redacted' })
    const checks = checksOf(attempt)
    if (!checks.length) gaps.push({ kind: 'checks' })
    for (const { name, status, reason } of checks) {
      if (status !== 'passed') gaps.push({ kind: 'check', name, status, ...(reason && { reason }) })
      else if (reason) gaps.push({ kind: 'check_doubt', name, reason })
    }
    if (evidence.without?.result === 'pass' && checks.length && checks.every(({ status }) => status === 'passed')) gaps.push({ kind: 'weak_tests' })
    const paths = evidence.files.map(file => file.path)
    const unseen = new Set(evidence.files.flatMap(({ path, added, removed }) => (added === null || removed === null ? [path] : [])))
    const more = evidence.left?.unseen
    if (unseen.size || more) gaps.push({ kind: 'unseen', files: [...unseen], ...(more && { more }) })
    if (evidence.unread) gaps.push({ kind: 'unread_tests', ...evidence.unread })
    const noCommit = !evidence.head || evidence.head === evidence.base
    if (!changesShown || noCommit || !evidence.patch || (evidence.patchTruncated && !evidence.patchWhole) || new Set(paths).size !== paths.length) gaps.push({ kind: 'changes' })
  }
  const judged = new Map(verdicts.map(item => [item.id, item.verdict]))
  for (const { id, text } of criteria) {
    const verdict = judged.get(id) ?? null
    if (verdict !== 'met') gaps.push({ kind: 'criterion', id, text, verdict })
  }
  return gaps
}
