import type { WorkAttempt, WorkCheck, WorkEvidence } from '../../../../../shared/index.ts'
import { checksOf } from '../gaps.ts'
import { CHECK, plural } from '../review/words.ts'
import { span } from './times.ts'

export type CheckRow = WorkCheck & { words: string }

export type Checked = Pick<WorkAttempt, 'evidence' | 'target' | 'checks'>

export const checkRows = (attempt: Checked): CheckRow[] => checksOf(attempt).map(check => {
  const { status, durationMs } = check
  const { word } = CHECK[status]
  return { ...check, words: (status === 'passed' || status === 'failed') && durationMs !== null ? `${word}, ${span(durationMs)}` : word }
})

export type Files = { words: string; added: number; removed: number; part?: true }

export function filesOf({ files, left }: Pick<WorkEvidence, 'files' | 'left'>): Files | null {
  const more = left?.files ?? 0
  const all = files.length + more
  if (!all) return null
  const sum = (side: 'added' | 'removed') => files.reduce((all, file) => all + (file[side] ?? 0), 0)
  return { words: `${all.toLocaleString('en-US')} ${all === 1 ? 'file' : 'files'} changed`, added: sum('added'), removed: sum('removed'), ...(more > 0 && { part: true as const }) }
}

export const linesOf = (added: number, removed: number): string => `${plural(added, 'line', 'lines')} added, ${removed.toLocaleString('en-US')} removed`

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
