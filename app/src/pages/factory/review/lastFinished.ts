import type { WorkAttempt, WorkOrder } from '../../../../../shared/index.ts'

type Attempt = Pick<WorkAttempt, 'n' | 'state'>

const ENDED_EMPTY: ReadonlySet<WorkAttempt['state']> = new Set(['failed', 'stopped', 'lost'])

export function lastFinished<A extends Attempt>(attempt: A, attempts: readonly A[]): { newer: A | null; mayReturn: A[] } {
  const later = attempts.filter(one => one.n > attempt.n)
  return { newer: later.findLast(one => !ENDED_EMPTY.has(one.state)) ?? null, mayReturn: later.filter(one => one.state === 'lost') }
}

export const builtAgainSince = (order: Pick<WorkOrder, 'acceptedAttempt'>, attempt: Pick<WorkAttempt, 'id' | 'n'>, attempts: readonly Pick<WorkAttempt, 'n'>[]): boolean =>
  order.acceptedAttempt !== attempt.id && attempts.some(one => one.n > attempt.n)
