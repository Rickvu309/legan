import type { CheckStatus, WorkAttempt, WorkCheck, WorkEvidence } from '../../../../../shared/index.ts'
import { span } from './times.ts'

export type CheckRow = { name: string; command: string; status: CheckStatus; words: string; reason: string | null; log: string | null }

export type Checked = Pick<WorkAttempt, 'evidence' | 'target' | 'checks'>

const WORDS: Record<CheckStatus, string> = { passed: 'Passed', failed: 'Failed', timed_out: 'Timed out', not_run: 'Not run' }

const TIMED: ReadonlySet<CheckStatus> = new Set(['passed', 'failed'])

function unreported({ evidence, target, checks: listed }: Checked): WorkCheck[] {
  const told = (evidence?.checks ?? []).map(({ name, command }) => JSON.stringify([name, command]))
  return listed.filter(({ name, command }) => !told.includes(JSON.stringify([name, command])))
    .map(({ name, command }) => ({ name, command, status: 'not_run', exitCode: null, durationMs: null, log: null, reason: `${target.machineName} sent no result for it.` }))
}

const UNPROVED = 'It was reported as passed, but without an exit code of 0.'

const honest = (check: WorkCheck): WorkCheck => check.status !== 'passed' || check.exitCode === 0 ? check : { ...check, status: check.exitCode === null ? 'not_run' : 'failed', reason: check.reason ?? UNPROVED }

export const checkRows = (attempt: Checked): CheckRow[] => attempt.evidence ? [...attempt.evidence.checks.map(honest), ...unreported(attempt)].map(({ name, command, status, durationMs, reason, log }) => ({
  name, command, status, log, reason: reason?.trim() || null,
  words: TIMED.has(status) && durationMs !== null ? `${WORDS[status]}, ${span(durationMs)}` : WORDS[status],
})) : []

export type Files = { words: string; added: number; removed: number }

export function filesOf({ files }: Pick<WorkEvidence, 'files'>): Files | null {
  if (!files.length) return null
  const sum = (side: 'added' | 'removed') => files.reduce((all, file) => all + (file[side] ?? 0), 0)
  return { words: `${files.length.toLocaleString('en-US')} ${files.length === 1 ? 'file' : 'files'} changed`, added: sum('added'), removed: sum('removed') }
}

export function untested(attempt: Checked): string | null {
  if (!attempt.evidence) return 'Legan didn’t get the result of this build.'
  return checkRows(attempt).length ? null : `This repository has no checks on ${attempt.target.machineName}, so nothing was tested.`
}

export function originLines({ builtOn, evidence }: Pick<WorkAttempt, 'builtOn' | 'evidence'>, accepted: boolean): string[] {
  const from = builtOn && (builtOn.how === 'commit' ? `Built on what attempt ${builtOn.attempt} changed.` : `Started again from the default branch, with attempt ${builtOn.attempt}’s report.`)
  const same = evidence?.unchanged && (builtOn ? `The agent found nothing more to change, so this is the same as attempt ${builtOn.attempt}.` : 'The agent found nothing more to change.')
  const hidden = evidence?.redacted && `These changes contain what looks like a key. Legan hides it here, but it is still in the commit.${accepted ? '' : ' Read the review before you accept.'}`
  return [from, same, hidden].filter(line => !!line) as string[]
}
