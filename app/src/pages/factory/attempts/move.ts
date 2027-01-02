import type { RunMove, WorkAttempt } from '../../../../../shared/index.ts'
import { isLive } from './times.ts'

type Moved = Pick<WorkAttempt, 'moving'>

export const isOnTheMove = ({ moving }: Moved): boolean => moving?.state === 'stopping' || moving?.state === 'starting'

export function moveWords(attempt: Moved | null | undefined): string | null {
  const { moving } = attempt ?? {}
  if (!moving || !isOnTheMove({ moving })) return null
  return `${moving.waits ? 'Waiting to move' : 'Moving'} to ${moving.computer}`
}

const ONLY_FRESH = (computer: string) => `It doesn’t start fresh by itself. To leave that code out, start fresh on ${computer}.`

export function moveNote({ moving, n, target: { machineName: from } }: Pick<WorkAttempt, 'moving' | 'n' | 'target'>): string {
  const { state, waits, computer } = moving as RunMove
  if (state === 'stopping') return `Moving to ${computer}. ${from} stops first.`
  if (!waits) return `${from} is saving the unfinished code. Then attempt ${n + 1} starts on ${computer}.`
  if (waits.why === 'not_kept') return `${waits.text} ${ONLY_FRESH(computer)}`
  if (waits.why === 'not_yet') return waits.text
  return `${waits.text} Attempt ${n + 1} starts on ${computer} when the code can come.`
}

export const moveSubject = ({ id, moving }: Pick<WorkAttempt, 'id' | 'moving'>, { machine, account, model }: { machine: string; account: string; model: string | null }): string =>
  `move:${id}:${moving?.id ?? moving?.state ?? ''}:${machine}:${account}:${model ?? ''}`

export const canCancel = ({ moving }: Moved): boolean => moving?.state === 'stopping' && !moving.sent

const isWithout = ({ builtOn }: Pick<WorkAttempt, 'builtOn'>): boolean => !!builtOn?.unfinished && !!builtOn.why

function movedLine(attempts: readonly WorkAttempt[], { order, n }: Pick<WorkAttempt, 'order' | 'n'>, computer: string): string {
  const later = attempts.filter(one => one.order === order && one.n > n)
  const next = later.find(one => one.n === n + 1)
  if (!next || !isWithout(next)) return `This build moved to ${computer}.`
  const missed = `The move to ${computer} didn’t work, because the unfinished code didn’t arrive there.`
  return later.length > 1 || next.builtOn!.why === 'commit_gone' ? missed : `${missed} To go on from it, select Go on from the unfinished code.`
}

export function moveEnd(attempts: readonly WorkAttempt[], attempt: Pick<WorkAttempt, 'moving' | 'target' | 'order' | 'n'>): string | null {
  const { moving, target: { machineName: from } } = attempt
  if (moving?.state === 'moved') return movedLine(attempts, attempt, moving.computer)
  if (moving?.state === 'finished') return `${from} was done before this could move to ${moving.computer}, so the result stays.`
  return null
}

export function movedHere(attempts: readonly WorkAttempt[], { order, n, builtOn, state }: Pick<WorkAttempt, 'order' | 'n' | 'builtOn' | 'state'>): string | null {
  const before = attempts.find(one => one.order === order && one.n === n - 1)
  if (before?.moving?.state !== 'moved') return null
  const from = `Moved here from ${before.target.machineName}`
  if (builtOn?.unfinished && builtOn.how === 'commit') return `${from}, with the unfinished code of attempt ${builtOn.attempt}.`
  return builtOn?.unfinished && builtOn.coming && isLive(state) ? `${from}. The unfinished code of attempt ${builtOn.attempt} comes along.` : `${from}.`
}
