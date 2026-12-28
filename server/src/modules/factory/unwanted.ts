import { parseId, type AccountId } from '../../platform/index.ts'
import type { WorkAttempt } from '../../../../shared/index.ts'
import type { Factory } from './context.ts'
import { attemptsOf } from './feedback.ts'

type Stops = Pick<Factory, 'platform' | 'records' | 'runs' | 'orders'>

const ENDED_EMPTY: ReadonlySet<WorkAttempt['state']> = new Set(['failed', 'stopped', 'lost'])

export const laterThan = (attempt: Pick<WorkAttempt, 'order' | 'n'>, attempts: readonly WorkAttempt[]): WorkAttempt[] => attempts.filter(one => one.order === attempt.order && one.n > attempt.n)

export const isLastFinished = (attempt: Pick<WorkAttempt, 'order' | 'n'>, attempts: readonly WorkAttempt[]): boolean => laterThan(attempt, attempts).every(one => ENDED_EMPTY.has(one.state))

const MAY_RETURN: ReadonlySet<WorkAttempt['state']> = new Set(['queued', 'running', 'waiting_input', 'lost'])

const stopRuns = async ({ runs }: Stops, accountId: AccountId, ids: readonly string[]): Promise<void> => {
  for (const run of ids.flatMap(id => parseId('run', id) ?? [])) await runs.stop(accountId, run)
}

export const stopDelivery = async (factory: Stops, accountId: AccountId, orderId: string): Promise<void> => stopRuns(factory, accountId, await factory.platform.db.tx(async tx => {
  const order = await factory.orders.lock(tx, accountId, orderId)
  const delivery = order.latestDelivery ? (await factory.records.get(accountId, 'workDeliveries', order.latestDelivery, { tx }))?.data : null
  const unwanted = delivery?.state === 'failed' && (order.canceledAt || order.acceptedAttempt !== delivery.attempt)
  return unwanted ? [delivery.run] : []
}))

export const stopPresses = async (factory: Stops, accountId: AccountId, orderId: string): Promise<void> => stopRuns(factory, accountId, await factory.platform.db.tx(async tx => {
  const order = await factory.orders.lock(tx, accountId, orderId)
  const all = await attemptsOf(factory.records, tx, accountId, order, ['order', 'press', 'review'])
  return all.flatMap(one => (one.order === orderId && one.press?.state === 'running' && (one.review || order.canceledAt) ? [one.press.run] : []))
}))

export const stopLater = async (factory: Stops, accountId: AccountId, attempt: Pick<WorkAttempt, 'id' | 'order'>): Promise<void> => stopRuns(factory, accountId, await factory.platform.db.tx(async tx => {
  const order = await factory.orders.lock(tx, accountId, attempt.order)
  if (order.acceptedAttempt !== attempt.id) return []
  const all = await attemptsOf(factory.records, tx, accountId, order, ['order', 'n', 'state', 'run'])
  const accepted = all.find(one => one.id === attempt.id)
  return accepted ? laterThan(accepted, all).filter(one => MAY_RETURN.has(one.state)).map(one => one.run) : []
}))
