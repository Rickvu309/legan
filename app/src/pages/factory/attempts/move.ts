import type { RunMove, WorkAttempt } from '../../../../../shared/index.ts'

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
  return `${waits.text} Attempt ${n + 1} starts on ${computer} when the code can come.`
}

export function moveEnd({ moving, target: { machineName: from } }: Pick<WorkAttempt, 'moving' | 'target'>): string | null {
  if (moving?.state === 'moved') return `This build moved to ${moving.computer}.`
  if (moving?.state === 'finished') return `${from} was done before this could move to ${moving.computer}, so the result stays.`
  return null
}

export function movedHere(attempts: readonly WorkAttempt[], { order, n, builtOn }: Pick<WorkAttempt, 'order' | 'n' | 'builtOn'>): string | null {
  const before = attempts.find(one => one.order === order && one.n === n - 1)
  if (before?.moving?.state !== 'moved') return null
  return `Moved here from ${before.target.machineName}${builtOn?.unfinished ? `, with the unfinished code of attempt ${builtOn.attempt}` : ''}.`
}
