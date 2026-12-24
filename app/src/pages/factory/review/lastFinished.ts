import type { WorkAttempt, WorkOrder } from '../../../../../shared/index.ts'

type Attempt = Pick<WorkAttempt, 'n' | 'state'>

const ENDED_EMPTY: ReadonlySet<WorkAttempt['state']> = new Set(['failed', 'stopped', 'lost'])

export function lastFinished<A extends Attempt>(attempt: A, attempts: readonly A[]): { newer: A | null; mayReturn: A[] } {
  const later = attempts.filter(one => one.n > attempt.n)
  return { newer: later.findLast(one => !ENDED_EMPTY.has(one.state)) ?? null, mayReturn: later.filter(one => one.state === 'lost') }
}

const HOW: Partial<Record<WorkAttempt['state'], (n: number, computer: string) => string>> = {
  lost: (n, computer) => `Legan lost contact with ${computer} during attempt ${n}.`,
  stopped: n => `Attempt ${n} was stopped.`,
}

export const laterWords = (attempt: Pick<WorkAttempt, 'n'>, { n, state, target }: Pick<WorkAttempt, 'n' | 'state' | 'target'>): string =>
  `${HOW[state]?.(n, target.machineName) ?? `Attempt ${n} failed.`} You can still accept attempt ${attempt.n}.`

const listed = new Intl.ListFormat('en', { type: 'conjunction' })

export const stopWords = (attempt: Pick<WorkAttempt, 'n'>, mayReturn: readonly Pick<WorkAttempt, 'n'>[]): string | null => mayReturn.length
  ? `Accepting attempt ${attempt.n} stops ${mayReturn.length === 1 ? 'attempt' : 'attempts'} ${listed.format(mayReturn.map(one => String(one.n)))}, even if ${mayReturn.length === 1 ? 'the computer reconnects' : 'their computers reconnect'}.`
  : null

export const builtAgainSince = (order: Pick<WorkOrder, 'acceptedAttempt'>, attempt: Pick<WorkAttempt, 'id' | 'n'>, attempts: readonly Pick<WorkAttempt, 'n'>[]): boolean =>
  order.acceptedAttempt !== attempt.id && attempts.some(one => one.n > attempt.n)
