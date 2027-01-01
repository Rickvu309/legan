import { FACTORY_ACCESS_WORDS } from '../../../lib/presentation.ts'
import type { Computer, FitsWait, OrderFits, WorkAttempt, WorkFits, WorkOrder } from '../../../../../shared/index.ts'
import { howItUpdates } from '../../../lib/updates/updates.ts'
import { mergedSince, mergedWords, type Facts } from './mergedSince.ts'

type Place = Pick<Computer, 'status' | 'pausedAt'> & Partial<Pick<Computer, 'notTaken' | 'updateCommand'>> | undefined

type Wait = FitsWait | 'not_by_itself'

const WAIT: Record<Wait, (machine: string, computer: Place) => string> = {
  factory_access_lost: () => FACTORY_ACCESS_WORDS,
  runner_outdated: (machine, computer) => `Legan on ${machine} is too old to compare again. ${howItUpdates('compares', computer ?? null)}`,
  machine_revoked: machine => `Legan can’t compare again, because ${machine} was removed.`,
  too_many: () => 'Legan compares only the 20 newest open results again.',
  branch_moved: () => 'Its pull request has newer commits, so Legan can’t compare it again.',
  not_fetched: machine => `${machine} couldn’t get the newest commits of that branch. Legan will try again.`,
  not_by_itself: () => 'Legan can’t compare this build again. It will compare a new build.',
  failed: () => 'Legan couldn’t compare it again.',
}

const waitWords = (why: string, machine: string, computer: Place): string => WAIT[Object.hasOwn(WAIT, why) ? why as Wait : 'failed'](machine, computer)

const soonWords = (computer: Place, machine: string): string => {
  if (computer?.pausedAt) return `Legan compares again when you resume ${machine}.`
  return computer?.status === 'offline' ? `${machine} is offline. Legan compares again when it’s back.` : 'Legan will compare again.'
}

type Attempt = Pick<WorkAttempt, 'id' | 'order' | 'repository' | 'evidence' | 'target'>

export type FitsNow = { fits: WorkFits; note: string | null }

const ownFits = (attempt: Attempt, fits: OrderFits | null | undefined): OrderFits | null =>
  fits?.attempt === attempt.id && fits.head === attempt.evidence?.head ? fits : null

export function fitsNow(attempt: Attempt, order: (Pick<WorkOrder, 'fits'> & Partial<Pick<WorkOrder, 'project'>>) | undefined, facts: Facts, computer: Place): FitsNow | null {
  const own = ownFits(attempt, order?.fits)
  const fits = own?.main ?? attempt.evidence?.fits
  if (!fits) return null
  if (own?.old && (!order?.project || facts.orders.some(one => one.id === own.old?.merged && one.project === order.project))) {
    const { merged, why } = own.old
    const key = facts.orders.find(one => one.id === merged)?.key ?? 'Another result'
    const next = why ? waitWords(why, attempt.target.machineName, computer) : soonWords(computer, attempt.target.machineName)
    return { fits, note: fits.answer === 'unknown' ? next : `${key} was merged after this comparison. ${next}` }
  }
  const since = mergedSince(attempt, fits, facts)
  return { fits, note: since.length ? mergedWords(since) : null }
}
