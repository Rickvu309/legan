import type { WorkAttempt, WorkSpec, WorkUnfinished } from '../../../../shared/index.ts'
import { HttpError } from '../../platform/index.ts'

type Build = Extract<WorkSpec, { action: 'build' }>
type Initial = Pick<Build, 'code' | 'from'>
export type MoveCode = { attempt: number; commit: string; unfinished?: true; saved?: Extract<WorkUnfinished, { commit: string }> }

export function initialCode({ code, from }: Initial, { builtOn }: Pick<WorkAttempt, 'builtOn'>): MoveCode | null {
  if (code) return { attempt: code.attempt, commit: code.commit, ...(code.unfinished && { unfinished: true }) }
  if (!from) return null
  if (!builtOn) throw new HttpError(409, 'commit_missing', 'The starting attempt is no longer available.')
  return { attempt: builtOn.attempt, commit: from }
}

export function checkCode(expected: MoveCode | null, work: WorkSpec | null): void {
  if (work?.action === 'build') {
    const { code, from } = work
    if (!code && !expected?.unfinished && (from ?? null) === (expected?.commit ?? null)) return
    if (expected && code && expected.attempt === code.attempt && expected.commit === code.commit && expected.unfinished === code.unfinished && (!from || from === expected.commit)) return
  }
  throw new HttpError(409, 'commit_missing', 'The starting code of this build is no longer available.')
}
