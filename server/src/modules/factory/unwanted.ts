import { HttpError, newId, parseId, type AccountId, type Platform, type RunId, type Tx } from '../../platform/index.ts'
import type { WorkAttempt, WorkOrder } from '../../../../shared/index.ts'
import type { Actor } from './actor.ts'
import type { Factory } from './context.ts'
import { attemptsOf } from './feedback.ts'
import { isOnTheMove } from './moving.ts'

type Check = (tx: Tx) => Promise<void>

type Stops = Pick<Factory, 'platform' | 'records' | 'runs' | 'orders'>

export const UNWANTED_TOPIC = 'factory.unwanted'

export type UnwantedAsked = { accountId: AccountId; workOrder: string }

export const askToStop = ({ outbox, clock }: Pick<Platform, 'outbox' | 'clock'>, tx: Tx, accountId: AccountId, workOrder: string): Promise<void> =>
  outbox.add(tx, UNWANTED_TOPIC, newId('unw', clock.now().getTime()), { accountId, workOrder } satisfies UnwantedAsked)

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

export async function stopLatest({ records, runs }: Pick<Factory, 'records' | 'runs'>, tx: Tx, accountId: AccountId, { latestAttempt }: Pick<WorkOrder, 'latestAttempt'>): Promise<Built | null> {
  const latest = latestAttempt ? (await records.get(accountId, 'workAttempts', latestAttempt, { tx }))?.data : null
  return latest && (MAY_RETURN.has(latest.state) || isOnTheMove(latest)) ? (await stopBuilds({ runs }, tx, accountId, [latest]))[0] ?? null : null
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

export async function stopUnwanted(factory: Stops, accountId: AccountId, orderId: string): Promise<void> {
  try {
    const { acceptedAttempt } = await factory.platform.db.tx(tx => factory.orders.lock(tx, accountId, orderId))
    if (acceptedAttempt) await stopLater(factory, accountId, { id: acceptedAttempt, order: orderId })
    await stopDelivery(factory, accountId, orderId)
    await stopPresses(factory, accountId, orderId)
  } catch (error) {
    if (!(error instanceof HttpError && error.status === 404)) throw error
  }
}

export const stopAtOnce = async (factory: Stops, { workspace, agent }: Actor, orderId: string): Promise<void> => {
  if (!agent) await stopUnwanted(factory, workspace, orderId)
}
