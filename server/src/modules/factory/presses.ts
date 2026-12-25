import { z } from 'zod'
import { HttpError, newId, parseId, type AccountId, type RunId, type Tx } from '../../platform/index.ts'
import type { LineReason, SourcePick, WorkOrder, WorkOrderStage } from '../../../../shared/index.ts'
import { recordId, requestId } from './content.ts'
import type { Factory, Lane } from './context.ts'
import { LOOK_TOPIC, reviewLimitOf, unmergedOf, waitOf, type LookAsked } from './line.ts'
import { idIn, notFound } from './store.ts'
import { requireOn } from './switch.ts'

const LOOK_EVERY_MS = 10_000
const REFUSED_AGAIN_MS = 60_000
const MOST_ORDERS = 50

const COMING: ReadonlySet<WorkOrderStage> = new Set(['queued', 'running', 'needs_input'])

const pressBody = z.object({
  requestId,
  project: recordId,
  orders: z.array(recordId).min(1).max(MOST_ORDERS).transform(list => [...new Set(list)]),
  pick: z.unknown().optional(),
  anyway: z.literal(true).optional(),
})
const actionBody = z.object({ requestId })

type Refused = { order: string; reason: string; text: string }
type Pressed = { id: string; started: string[]; waiting: string[]; refused: Refused[] }
type Waiting = { order: string; pick: SourcePick }
type OpenPress = { id: string; waiting: Waiting[] }
type Stopped = { stopped: string[]; removed: string[]; runs: RunId[] }

class NoLongerFree extends Error {}

const reviewsText = (count: number): string => `${count === 1 ? '1 result waits' : `${count} results wait`} for your review. Review ${count === 1 ? 'it' : 'them'} first, or build anyway.`

const asStart = (pick: SourcePick | null) => ({ pick, model: pick?.model ?? null })

async function savepoint<T>(tx: Tx, run: () => Promise<T>): Promise<T | HttpError> {
  await tx.query('savepoint factory_press')
  try {
    const result = await run()
    await tx.query('release savepoint factory_press')
    return result
  } catch (error) {
    if (!(error instanceof HttpError)) throw error
    await tx.query('rollback to savepoint factory_press')
    return error
  }
}

const refusalKey = (pressId: string, order: string): string => `${pressId}:${order}`

export async function endPresses({ db, clock }: Pick<Factory['platform'], 'db' | 'clock'>, accountId: AccountId): Promise<void> {
  await db.query('update factory_presses set ended_at = $2 where account_id = $1 and ended_at is null', [accountId, clock.now()])
}

export function createOrderPresses({ requireAccount, platform, records, runs, store, orders, buildGate, starts }: Factory): Lane {
  const { db, clock, log } = platform

  const ordersIn = async (tx: Tx, accountId: AccountId, project: string) =>
    (await records.list(accountId, 'workOrders', { tx, fields: ['project', 'stage', 'archivedAt', 'latestAttempt', 'line'] })).flatMap(({ id, data }) => (data?.project === project ? [{ ...data, id }] : []))

  const inReview = async (tx: Tx, accountId: AccountId, project: string): Promise<{ count: number; coming: number; limit: number }> => {
    const all = await ordersIn(tx, accountId, project)
    return {
      count: all.filter(one => one.stage === 'review' && !one.archivedAt).length,
      coming: all.filter(one => COMING.has(one.stage)).length,
      limit: reviewLimitOf((await records.get(accountId, 'projects', project, { tx }))?.data),
    }
  }

  const keptPick = async (tx: Tx, accountId: AccountId, order: WorkOrder, repository: string, asked: SourcePick | null): Promise<SourcePick> => {
    const { chosen, refused } = await runs.resolve(accountId, { kind: 'build', repository, pick: asked, sessionId: `wo-${order.id}` }, { tx })
    if (chosen?.source) return { source: chosen.source, machine: chosen.machine, model: chosen.model }
    if (asked) return asked
    throw new HttpError(409, refused?.reason ?? 'cannot_start', refused?.text ?? 'No computer can build this now.')
  }

  const press = async (tx: Tx, accountId: AccountId, input: z.output<typeof pressBody>, pick: SourcePick | null, logs: ReadonlyMap<string, ReadonlyMap<string, string>>): Promise<Pressed> => {
    await store.requireProject(tx, accountId, input.project)
    for (const id of input.orders) if ((await store.require(accountId, 'workOrders', id, tx)).data.project !== input.project) throw notFound()
    await requireOn(buildGate, tx, accountId)
    const { count, limit } = await inReview(tx, accountId, input.project)
    if (count >= limit && !input.anyway) throw new HttpError(409, 'reviews_waiting', reviewsText(count))
    const now = clock.now()
    const pressed: Pressed = { id: newId('prs', now.getTime()), started: [], waiting: [], refused: [] }
    const waiting: Waiting[] = []
    for (const id of input.orders) {
      const kept = await savepoint(tx, async (): Promise<Waiting | null> => {
        const { order, repository } = await orders.startAttempt(tx, accountId, id)
        const why = waitOf(await unmergedOf({ records, store }, tx, accountId, order))
        if (!why) {
          await starts.start(tx, accountId, id, asStart(pick), logs.get(id) ?? new Map())
          return null
        }
        const own = await keptPick(tx, accountId, order, repository, pick)
        await orders.line(tx, accountId, id, { press: pressed.id, at: now.toISOString(), why })
        return { order: id, pick: own }
      })
      if (kept instanceof HttpError) pressed.refused.push({ order: id, reason: kept.code, text: kept.message })
      else if (kept) {
        waiting.push(kept)
        pressed.waiting.push(id)
      } else pressed.started.push(id)
    }
    await tx.query(
      'insert into factory_presses (account_id, id, project, who, pick, orders, waiting, created_at, ended_at) values ($1, $2, $3, $4, $5, $6, $7, $8, $9)',
      [accountId, pressed.id, input.project, accountId, pick && JSON.stringify(pick), JSON.stringify(input.orders), JSON.stringify(waiting), now, waiting.length ? null : now],
    )
    return pressed
  }

  const inLineOf = async (tx: Tx, accountId: AccountId, pressId: string, id: string): Promise<WorkOrder | null> => {
    const order = (await store.read(accountId, 'workOrders', id, tx))?.data as WorkOrder | undefined
    return order?.line?.press === pressId ? order : null
  }

  const heldBy = async (tx: Tx, accountId: AccountId, order: WorkOrder): Promise<LineReason | null> => {
    const wait = waitOf(await unmergedOf({ records, store }, tx, accountId, order))
    if (wait) return wait
    const { count, coming, limit } = await inReview(tx, accountId, order.project)
    return count + coming >= limit ? { kind: 'reviews', count } : null
  }

  const say = async (tx: Tx, accountId: AccountId, order: WorkOrder, why: LineReason): Promise<void> => {
    if (order.line) await orders.line(tx, accountId, order.id, { ...order.line, why })
  }

  const refusedAt = new Map<string, number>()
  const restsUntilLater = (key: string): boolean => clock.now().getTime() - (refusedAt.get(key) ?? -Infinity) < REFUSED_AGAIN_MS

  const take = async (accountId: AccountId, pressId: string, { order: id, pick }: Waiting): Promise<void> => {
    const key = refusalKey(pressId, id)
    refusedAt.delete(key)
    const free = await db.tx(async tx => {
      await store.lock(tx, accountId)
      const order = await inLineOf(tx, accountId, pressId, id)
      const why = order && await heldBy(tx, accountId, order)
      if (why) await say(tx, accountId, order, why)
      return !!order && !why
    })
    if (!free) return
    const logs = await starts.earlierLogs(accountId, id)
    try {
      await store.once(accountId, `line:${pressId}:${id}`, async tx => {
        const order = await inLineOf(tx, accountId, pressId, id)
        if (!order || await heldBy(tx, accountId, order)) throw new NoLongerFree()
        return (await starts.start(tx, accountId, id, asStart(pick), logs)).id
      })
    } catch (error) {
      if (error instanceof NoLongerFree) return
      if (!(error instanceof HttpError)) throw error
      refusedAt.set(key, clock.now().getTime())
      await db.tx(async tx => {
        await store.lock(tx, accountId)
        const order = await inLineOf(tx, accountId, pressId, id)
        if (order) await say(tx, accountId, order, { kind: 'refused', reason: error.code, text: error.message })
      })
    }
  }

  const endIfEmpty = (accountId: AccountId, { id, waiting }: OpenPress): Promise<void> => db.tx(async tx => {
    await store.lock(tx, accountId)
    for (const { order } of waiting) if (await inLineOf(tx, accountId, id, order)) return
    await tx.query('update factory_presses set ended_at = $3 where account_id = $1 and id = $2 and ended_at is null', [accountId, id, clock.now()])
  })

  const look = async (accountId: AccountId, timed = false): Promise<void> => {
    const { rows } = await db.query<OpenPress>('select id, waiting from factory_presses where account_id = $1 and ended_at is null order by created_at, id', [accountId])
    for (const open of rows) {
      const due = timed ? open.waiting.filter(one => !restsUntilLater(refusalKey(open.id, one.order))) : open.waiting
      for (const one of due) {
        if (platform.shutdown.aborted) return
        await take(accountId, open.id, one).catch((error: unknown) => log.warn('factory.line_failed', { accountId, order: one.order, error }))
      }
      if (due.length === open.waiting.length) await endIfEmpty(accountId, open)
    }
  }

  platform.outbox.on<LookAsked>(LOOK_TOPIC, ({ payload }) => look(payload.accountId))

  let looking = false
  platform.every(LOOK_EVERY_MS, async () => {
    if (looking) return
    looking = true
    try {
      const { rows } = await db.query<{ account_id: AccountId; id: string }>('select account_id, id from factory_presses where ended_at is null order by account_id')
      const open = new Set(rows.map(one => one.id))
      for (const key of refusedAt.keys()) if (!open.has(key.slice(0, key.indexOf(':')))) refusedAt.delete(key)
      for (const accountId of new Set(rows.map(one => one.account_id))) await look(accountId, true)
    } catch (error) {
      log.warn('factory.look_failed', { error })
    } finally {
      looking = false
    }
  })

  const stopAll = async (tx: Tx, accountId: AccountId, project: string): Promise<Stopped> => {
    await store.requireProject(tx, accountId, project)
    const all = await ordersIn(tx, accountId, project)
    const inLine = all.filter(one => one.line)
    for (const { id } of inLine) await orders.line(tx, accountId, id, null)
    const ids = all.flatMap(one => one.latestAttempt ?? [])
    const last = (await records.list(accountId, 'workAttempts', { tx, ids, fields: ['order', 'state', 'run'] })).flatMap(({ data }) => data ?? [])
    const live = last.filter(one => one.state === 'queued' || one.state === 'running' || one.state === 'waiting_input')
    const mayReturn = last.filter(one => one.state === 'lost')
    return { stopped: live.map(one => one.order), removed: inLine.map(one => one.id), runs: [...live, ...mayReturn].flatMap(one => parseId('run', one.run) ?? []) }
  }

  return {
    routes(app) {
      app.post('/factory/presses', async c => {
        const accountId = await requireAccount(c)
        const input = pressBody.parse(await c.req.json())
        const pick = runs.readPick(input.pick)
        const logs = new Map<string, ReadonlyMap<string, string>>()
        for (const id of input.orders) logs.set(id, await starts.earlierLogs(accountId, id))
        return c.json({ press: await store.once(accountId, `order-press:${input.requestId}`, tx => press(tx, accountId, input, pick, logs)) })
      })

      app.post('/factory/projects/:id/stop-all', async c => {
        const accountId = await requireAccount(c)
        const project = idIn(c)
        const { requestId: request } = actionBody.parse(await c.req.json())
        const { stopped, removed, runs: stopping } = await store.once(accountId, `stop-all:${project}:${request}`, tx => stopAll(tx, accountId, project))
        for (const run of stopping) await runs.stop(accountId, run)
        return c.json({ stopped, removed })
      })

      app.post('/factory/work-orders/:id/leave-line', async c => {
        const accountId = await requireAccount(c)
        const id = idIn(c)
        const { requestId: request } = actionBody.parse(await c.req.json())
        return c.json({ workOrder: await store.once(accountId, `leave-line:${id}:${request}`, tx => orders.line(tx, accountId, id, null)) })
      })
    },
  }
}
