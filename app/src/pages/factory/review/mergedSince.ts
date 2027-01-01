import type { WorkAttempt, WorkDelivery, WorkFits, WorkOrder } from '../../../../../shared/index.ts'

export type Facts = {
  orders: readonly (Pick<WorkOrder, 'id' | 'key' | 'stage'> & Partial<Pick<WorkOrder, 'project'>>)[]
  deliveries: readonly Pick<WorkDelivery, 'order' | 'attempt' | 'repository' | 'pullRequest'>[]
}

const LISTED = 3

export function mergedSince(attempt: Pick<WorkAttempt, 'id' | 'order' | 'repository'>, fits: WorkFits, { orders, deliveries }: Facts): string[] {
  const own = orders.find(one => one.id === attempt.order)
  if (fits.answer === 'unknown' || !own || own.stage === 'canceled' || own.stage === 'closed') return []
  const merged = deliveries.filter(one => one.pullRequest?.state === 'merged')
  if (merged.some(one => one.attempt === attempt.id)) return []
  const compared = Date.parse(fits.at)
  const since = merged
    .filter(one => one.order !== attempt.order && one.repository === attempt.repository && Date.parse(one.pullRequest?.seenAt ?? '') > compared)
    .toSorted((a, b) => (Date.parse(b.pullRequest?.seenAt ?? '') || 0) - (Date.parse(a.pullRequest?.seenAt ?? '') || 0))
  return [...new Set(since.map(one => one.order))].flatMap(id => orders.find(one => one.id === id && one.project === own.project)?.key ?? [])
}

export const mergedWords = (keys: readonly string[]): string => {
  const named = keys.length > LISTED ? [...keys.slice(0, LISTED - 1), `${(keys.length - LISTED + 1).toLocaleString('en-US')} more`] : keys
  return `Legan saw ${new Intl.ListFormat('en-US').format(named)} merged after this comparison, so it may be out of date.`
}
