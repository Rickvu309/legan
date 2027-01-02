import { parseId, type AccountId, type RunId, type Tx } from '../../platform/index.ts'
import type { WorkAttempt } from '../../../../shared/index.ts'
import type { Factory } from './context.ts'
import { attemptsOf } from './feedback.ts'

type Check = (tx: Tx) => Promise<void>

type Stops = Pick<Factory, 'platform' | 'records' | 'runs' | 'orders'>

const ENDED_EMPTY: ReadonlySet<WorkAttempt['state']> = new Set(['failed', 'stopped', 'lost'])

export const laterThan = (attempt: Pick<WorkAttempt, 'order' | 'n'>, attempts: readonly WorkAttempt[]): WorkAttempt[] => attempts.filter(one => one.order === attempt.order && one.n > attempt.n)

export const isLastFinished = (attempt: Pick<WorkAttempt, 'order' | 'n'>, attempts: readonly WorkAttempt[]): boolean => laterThan(attempt, attempts).every(one => ENDED_EMPTY.has(one.state))

const MAY_RETURN: ReadonlySet<WorkAttempt['state']> = new Set(['queued', 'running', 'waiting_input', 'lost'])

const stopRuns = async ({ runs }: Stops, accountId: AccountId, ids: readonly string[], still?: Check): Promise<void> => {
  for (const run of ids.flatMap(id => parseId('run', id) ?? [])) await runs.stop(accountId, run, still ? { still } : {})
}

type Built = Pick<WorkAttempt, 'order' | 'n'>

export async function stopBuilds<One extends Built>({ runs }: Pick<Factory, 'runs'>, tx: Tx, accountId: AccountId, attempts: readonly One[]): Promise<One[]> {
  const held: { attempt: One; run: RunId }[] = []
  for (const attempt of attempts) {
    const run = await runs.buildOf(tx, accountId, { order: attempt.order, attempt: attempt.n })
    if (run) held.push({ attempt, run: run.id })
  }
  const stopped = new Set((await runs.stopTogether(tx, accountId, held.map(one => one.run), () => true)).map(one => one.asked))
  return held.flatMap(one => (stopped.has(one.run) ? [one.attempt] : []))
}

export const stopDelivery = async (factory: Stops, accountId: AccountId, orderId: string, still?: Check): Promise<void> => stopRuns(factory, accountId, await factory.platform.db.tx(async tx => {
  await still?.(tx)
  const order = await factory.orders.lock(tx, accountId, orderId)
  const delivery = order.latestDelivery ? (await factory.records.get(accountId, 'workDeliveries', order.latestDelivery, { tx }))?.data : null
  const unwanted = delivery?.state === 'failed' && (order.canceledAt || order.acceptedAttempt !== delivery.attempt)
  return unwanted ? [delivery.run] : []
}), still)

export const stopPresses = async (factory: Stops, accountId: AccountId, orderId: string, still?: Check): Promise<void> => stopRuns(factory, accountId, await factory.platform.db.tx(async tx => {
  await still?.(tx)
  const order = await factory.orders.lock(tx, accountId, orderId)
  const all = await attemptsOf(factory.records, tx, accountId, order, ['order', 'press', 'review'])
  return all.flatMap(one => (one.order === orderId && one.press?.state === 'running' && (one.review || order.canceledAt) ? [one.press.run] : []))
}), still)

export const stopLater = async (factory: Stops, accountId: AccountId, attempt: Pick<WorkAttempt, 'id' | 'order'>, still?: Check): Promise<void> => stopRuns(factory, accountId, await factory.platform.db.tx(async tx => {
  await still?.(tx)
  const order = await factory.orders.lock(tx, accountId, attempt.order)
  if (order.acceptedAttempt !== attempt.id) return []
  const all = await attemptsOf(factory.records, tx, accountId, order, ['order', 'n', 'state', 'run'])
  const accepted = all.find(one => one.id === attempt.id)
  return accepted ? laterThan(accepted, all).filter(one => MAY_RETURN.has(one.state)).map(one => one.run) : []
}), still)
