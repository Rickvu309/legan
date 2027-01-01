import { accessEnded, recordScope, requireFactory, workStillOpen, type Scope } from './access.ts'
import { z } from 'zod'
import { HttpError, newId, parseId, type AccountId, type RunId, type Tx } from '../../platform/index.ts'
import type { LineReason, SourcePick, WorkOrder, WorkOrderStage } from '../../../../shared/index.ts'
import { FACTORY_ACCESS_LOST } from '../runs/index.ts'
import { TRY_AGAIN, oneBuild, type BuildSession, type HeldBuilds, type Prepared, type Read } from './attempts.ts'
import { refuseAtOnce } from './attemptWords.ts'
import { recordId, requestId } from './content.ts'
import type { Factory, Lane } from './context.ts'
import { createJoined } from './joined.ts'
import { LOOK_TOPIC, reviewLimitOf, unmergedOf, waitOf, type LookAsked } from './line.ts'
import { isOnTheMove } from './moving.ts'
import { readTogether, startTogether, type Together } from './pressReads.ts'
import { idIn, notFound } from './store.ts'
import { createSwitch, onEverSince, requireOn, switchedOnAt } from './switch.ts'

const LOOK_EVERY_MS = 10_000
const LOOK_AGAIN_MS = 60_000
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
type OpenPress = { id: string; project: string; who: AccountId; waiting: Waiting[]; switchRev: number | null }
type Stopped = { stopped: string[]; removed: string[]; runs: RunId[] }

class NoLongerFree extends Error {}

const TURNED_OFF: LineReason & { kind: 'refused' } = { kind: 'refused', reason: 'factory_off', text: 'The Factory was turned off, so the rest of this press was not built. To build this, press Build again.' }

const CLOSED: LineReason & { kind: 'refused' } = { kind: 'refused', reason: 'build_not_open', text: 'Building was closed for your account, so the rest of this press was not built. When it is open again, press Build again.' }

const ACCESS: LineReason & { kind: 'refused' } = { kind: 'refused', reason: FACTORY_ACCESS_LOST.reason, text: FACTORY_ACCESS_LOST.error }

const ENDS: ReadonlyMap<string, LineReason> = new Map([TURNED_OFF, CLOSED, ACCESS].map(why => [why.reason, why]))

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

const lineKey = (pressId: string, order: string): string => `${pressId}:${order}`

export async function endPresses({ db, clock }: Pick<Factory['platform'], 'db' | 'clock'>, accountId: AccountId): Promise<void> {
  await db.query('update factory_presses set ended_at = $2 where account_id = $1 and ended_at is null', [accountId, clock.now()])
}

const keptPick = async (builds: HeldBuilds, session: BuildSession, projectId: string, repository: string, asked: SourcePick | null): Promise<SourcePick> => {
  const { chosen, refused } = await builds.resolve({ projectId, repository, pick: asked, ...session })
  refuseAtOnce(refused)
  if (chosen?.source) return { source: chosen.source, machine: chosen.machine, model: chosen.model, ...(!chosen.modelChosen && { usualModel: true }), ...(chosen.hubAccount && { account: chosen.hubAccount }), ...(chosen.pickedAccount && { pickedAccount: true }), ...(asked?.chosen && { chosen: true }) }
  if (asked) return asked
  throw new HttpError(409, refused?.reason ?? 'cannot_start', refused?.text ?? 'No computer can build this now.')
}

export function createOrderPresses(factory: Factory) {
  const { requireReader, platform, records, runs, store, orders, buildGate, starts, holds } = factory
  const { db, clock, log } = platform
  const joined = createJoined()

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

  const allow = async (tx: Tx, accountId: AccountId, input: z.output<typeof pressBody>): Promise<void> => {
    await store.requireProject(tx, accountId, input.project)
    const here = await records.list(accountId, 'workOrders', { tx, ids: input.orders, fields: ['project'] })
    if (here.length !== input.orders.length || here.some(({ data }) => data?.project !== input.project)) throw notFound()
    await requireOn(buildGate, tx, accountId)
    const { count, limit } = await inReview(tx, accountId, input.project)
    if (count >= limit && !input.anyway) throw new HttpError(409, 'reviews_waiting', reviewsText(count))
  }

  const prepareAll = async (accountId: AccountId, input: z.output<typeof pressBody>): Promise<ReadonlyMap<string, Prepared>> => {
    const prepared = new Map<string, Prepared>()
    const found = await db.tx(async tx => {
      await requireOn(createSwitch(records), tx, accountId)
      await allow(tx, accountId, input)
      const { starts: together } = await readTogether(factory, tx, accountId, input.orders)
      const reads = new Map<string, Read>()
      for (const id of input.orders) reads.set(id, await together.read(tx, accountId, id))
      return reads
    }).catch((error: unknown) => {
      if (error instanceof HttpError) return new Map<string, Read>()
      throw error
    })
    for (const [id, one] of found) prepared.set(id, await starts.write(accountId, one))
    return prepared
  }

  const press = async (tx: Tx, accountId: AccountId, person: AccountId, input: z.output<typeof pressBody>, pick: SourcePick | null, prepared: ReadonlyMap<string, Prepared>): Promise<Pressed> => {
    const switchRev = await switchedOnAt(records, accountId, { tx })
    await allow(tx, accountId, input)
    const sessions = await runs.buildSessions(tx, accountId, person, input.orders)
    const holdAll = (): Promise<HeldBuilds> => runs.holdBuilds(tx, accountId, person, [...sessions.values()], async () => {
      const found = await records.list(accountId, 'workOrders', { tx, ids: input.orders, fields: ['repository'] })
      return found.map(({ id, data }) => ({ ...sessions.get(id)!, repository: data?.repository ?? '', pick }))
    })
    const builds = { ...(input.orders.length > 1 ? await holdAll() : oneBuild(factory, tx, accountId, person)), sessions }
    const now = clock.now()
    const pressed: Pressed = { id: newId('prs', now.getTime()), started: [], waiting: [], refused: [] }
    const waiting: Waiting[] = []
    let together: Together | null = null
    for (const [i, id] of input.orders.entries()) {
      const parts = together ?? factory
      const kept = await savepoint(tx, async (): Promise<Waiting | null> => {
        const { order, repository } = await parts.orders.startAttempt(tx, accountId, id)
        const why = waitOf(await unmergedOf(parts, tx, accountId, order))
        if (!why) {
          await parts.starts.start(tx, accountId, person, id, asStart(pick), prepared.get(id), { builds, press: pressed.id })
          return null
        }
        const own = await keptPick(builds, sessions.get(id)!, input.project, repository, pick)
        await parts.orders.line(tx, accountId, id, { press: pressed.id, at: now.toISOString(), why })
        return { order: id, pick: own }
      })
      if (kept instanceof HttpError) pressed.refused.push({ order: id, reason: kept.code, text: kept.message })
      else if (kept) {
        waiting.push(kept)
        pressed.waiting.push(id)
      } else pressed.started.push(id)
      const rest = input.orders.slice(i + 1)
      if (kept instanceof HttpError) together?.undone()
      else if (together) together.released()
      else if (rest.length) together = await startTogether(factory, tx, accountId, rest)
    }
    await together?.end()
    await tx.query(
      'insert into factory_presses (account_id, id, project, who, pick, orders, waiting, created_at, ended_at, switch_rev) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)',
      [accountId, pressed.id, input.project, person, pick && JSON.stringify(pick), JSON.stringify(input.orders), JSON.stringify(waiting), now, waiting.length ? null : now, switchRev],
    )
    return pressed
  }

  const inLineOf = async (tx: Tx, accountId: AccountId, pressId: string, id: string): Promise<WorkOrder | null> => {
    const order = (await store.read(accountId, 'workOrders', id, tx))?.data as WorkOrder | undefined
    if (order?.line?.press !== pressId) return null
    const { rowCount } = await tx.query('select 1 from factory_presses where account_id = $1 and id = $2 and ended_at is null', [accountId, pressId])
    return rowCount ? order : null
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

  const end = async (tx: Tx, accountId: AccountId, { id, waiting }: OpenPress, why: LineReason): Promise<void> => {
    for (const { order } of waiting) {
      const own = await inLineOf(tx, accountId, id, order)
      if (!own) continue
      if (why === ACCESS) await orders.line(tx, accountId, own.id, null, why)
      else await say(tx, accountId, own, why)
    }
    await tx.query('update factory_presses set ended_at = $3 where account_id = $1 and id = $2 and ended_at is null', [accountId, id, clock.now()])
  }

  const take = async (accountId: AccountId, open: OpenPress, { order: id, pick }: Waiting): Promise<void> => {
    const { id: pressId, switchRev } = open
    const free = await db.tx(async tx => {
      await store.lock(tx, accountId)
      const order = await inLineOf(tx, accountId, pressId, id)
      const why = order && await heldBy(tx, accountId, order)
      if (why) await say(tx, accountId, order, why)
      if (!order || why) return false
      if (await workStillOpen(records, tx, accountId, open.who, open.project, open.id)) return true
      await end(tx, accountId, open, ACCESS)
      return false
    })
    if (!free) return
    const prepared = await starts.prepare(accountId, id)
    try {
      await store.once(accountId, `line:${pressId}:${id}`, async tx => {
        if (!await workStillOpen(records, tx, accountId, open.who, open.project, open.id)) throw accessEnded()
        const order = await inLineOf(tx, accountId, pressId, id)
        if (!order || await heldBy(tx, accountId, order)) throw new NoLongerFree()
        const attempt = await starts.start(tx, accountId, open.who, id, asStart(pick), prepared, { press: pressId, background: true })
        if (!await workStillOpen(records, tx, accountId, open.who, open.project, open.id, true)) throw accessEnded()
        if ((await onEverSince(records, tx, accountId, [switchRev]))(switchRev) === null) throw new NoLongerFree()
        return attempt.id
      })
    } catch (error) {
      if (error instanceof NoLongerFree) return
      if (!(error instanceof HttpError)) throw error
      if (TRY_AGAIN.has(error.code)) return
      await db.tx(async tx => {
        await store.lock(tx, accountId)
        const ends = ENDS.get(error.code)
        if (ends) return end(tx, accountId, open, ends)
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

  const stillOpen = (accountId: AccountId, presses: readonly OpenPress[]): Promise<OpenPress[]> => db.tx(async tx => {
    await store.lock(tx, accountId)
    const closed = (await buildGate(tx, accountId)) && CLOSED
    const onSince = await onEverSince(records, tx, accountId, presses.map(one => one.switchRev))
    const open: OpenPress[] = []
    for (const one of presses) {
      const switchRev = onSince(one.switchRev)
      const ends = switchRev === null ? TURNED_OFF : closed
      if (ends) await end(tx, accountId, one, ends)
      else open.push({ ...one, switchRev })
    }
    const checked = Math.min(...open.map(one => one.switchRev ?? Infinity))
    if (open.length) await tx.query('update factory_presses set switch_rev = $3 where account_id = $1 and id = any($2)', [accountId, open.map(one => one.id), checked])
    return open
  })

  const withAccess = (accountId: AccountId, presses: readonly OpenPress[]): Promise<OpenPress[]> => db.tx(async tx => {
    await store.lock(tx, accountId)
    const ended = await records.factoryWorkEnded.has(tx, accountId, presses.filter(one => one.who !== accountId).map(one => one.id))
    const checked = new Map<string, boolean>()
    const open: OpenPress[] = []
    for (const one of presses) {
      if (one.who === accountId) {
        open.push(one)
        continue
      }
      const key = JSON.stringify([one.who, one.project])
      if (!checked.has(key)) checked.set(key, await workStillOpen(records, tx, accountId, one.who, one.project))
      if (checked.get(key) && !ended.has(one.id)) open.push(one)
      else await end(tx, accountId, one, ACCESS)
    }
    return open
  })

  const lookedAt = new Map<string, number>()
  const rests = (key: string): boolean => clock.now().getTime() - (lookedAt.get(key) ?? -Infinity) < LOOK_AGAIN_MS

  const look = async (accountId: AccountId, timed = false): Promise<void> => {
    const { rows } = await db.query<OpenPress>('select id, project, who, waiting, switch_rev::float8 as "switchRev" from factory_presses where account_id = $1 and ended_at is null order by created_at, id', [accountId])
    if (!rows.length || platform.shutdown.aborted) return
    const on = await switchedOnAt(records, accountId)
    const known = on !== null && platform.config.factoryBuilders.has(accountId) && rows.every(row => row.switchRev === on)
    const published = known ? rows : await stillOpen(accountId, rows)
    const presses = published.some(one => one.who !== accountId) ? await withAccess(accountId, published) : published
    for (const open of presses) {
      const due = timed ? open.waiting.filter(one => !rests(lineKey(open.id, one.order))) : open.waiting
      for (const one of due) {
        if (platform.shutdown.aborted) return
        const key = lineKey(open.id, one.order)
        try {
          await take(accountId, open, one)
          lookedAt.set(key, clock.now().getTime())
        } catch (error) {
          lookedAt.delete(key)
          log.warn('factory.line_failed', { accountId, order: one.order, error })
        }
      }
      if (due.length) await endIfEmpty(accountId, open)
    }
  }

  const ACCESS_TOPIC = 'factory.press_access_lost'
  records.onFactoryAccessLost(async (tx, accountId, losses) => {
    const { rows } = await tx.query<{ id: string; project: string; who: AccountId }>(
      `select p.id, p.project, p.who from factory_presses p where account_id = $1 and who = any($2)
       and (ended_at is null or exists (select 1 from factory_holds h where h.account_id = $1 and h.press = p.id and h.ended_at is null))`,
      [accountId, losses.map(({ person }) => person)],
    )
    const presses = rows.filter(row => losses.some(loss => row.who === loss.person && (!loss.projects || loss.projects.includes(row.project)))).map(row => row.id)
    if (presses.length) {
      await records.factoryWorkEnded.mark(tx, accountId, presses)
      await platform.outbox.add(tx, ACCESS_TOPIC, newId('req'), { accountId, presses })
    }
  })
  platform.outbox.on<{ accountId: AccountId; presses: string[] }>(ACCESS_TOPIC, ({ payload: { accountId, presses } }) => db.tx(async tx => {
    await store.lock(tx, accountId)
    const { rows } = await tx.query<OpenPress>(
      'select id, project, who, waiting, switch_rev::float8 as "switchRev" from factory_presses where account_id = $1 and id = any($2) and ended_at is null',
      [accountId, presses],
    )
    for (const entry of rows) await end(tx, accountId, entry, ACCESS)
    await tx.query('update factory_holds set ended_at = $3, freed = null where account_id = $1 and press = any($2) and ended_at is null', [accountId, presses, clock.now()])
    await records.factoryWorkEnded.clear(tx, accountId, presses)
  }))

  platform.outbox.atMost('line', 1)
  platform.outbox.on<LookAsked>(LOOK_TOPIC, ({ payload }) => look(payload.accountId), () => ['converter', 'line'])

  let looking = false
  platform.every(LOOK_EVERY_MS, async () => {
    if (looking) return
    looking = true
    try {
      await holds.free().catch((error: unknown) => log.warn('factory.holds_not_looked_at', { error }))
      const { rows } = await db.query<{ account_id: AccountId; id: string }>('select account_id, id from factory_presses where ended_at is null order by account_id')
      const open = new Set(rows.map(one => one.id))
      for (const key of lookedAt.keys()) if (!open.has(key.slice(0, key.indexOf(':')))) lookedAt.delete(key)
      for (const accountId of new Set(rows.map(one => one.account_id))) await look(accountId, true).catch((error: unknown) => log.warn('factory.look_failed', { accountId, error }))
    } catch (error) {
      log.warn('factory.look_failed', { error })
    } finally {
      looking = false
    }
  }, { atOnce: true })

  const stopAll = async (tx: Tx, accountId: AccountId, project: string): Promise<Stopped> => {
    await store.requireProject(tx, accountId, project)
    const all = await ordersIn(tx, accountId, project)
    const inLine = all.filter(one => one.line)
    for (const { id } of inLine) await orders.line(tx, accountId, id, null)
    const ids = all.flatMap(one => one.latestAttempt ?? [])
    const last = (await records.list(accountId, 'workAttempts', { tx, ids, fields: ['order', 'state', 'run', 'moving'] })).flatMap(({ data }) => data ?? [])
    const live = last.filter(one => one.state === 'queued' || one.state === 'running' || one.state === 'waiting_input' || isOnTheMove(one))
    const mayReturn = last.filter(one => one.state === 'lost')
    return { stopped: live.map(one => one.order), removed: inLine.map(one => one.id), runs: [...live, ...mayReturn].flatMap(one => parseId('run', one.run) ?? []) }
  }

  return {
    press, prepareAll,
    routes(app: Parameters<Lane['routes']>[0]) {
      app.post('/factory/presses', async c => {
        const reader = await requireReader(c)
        const accountId = reader.workspace
        const input = pressBody.parse(await c.req.json())
        const scope: Scope = { projects: [input.project], records: input.orders.map(id => ['workOrders', id]) }
        await store.forAction(reader, scope, async () => undefined)
        const pick = runs.readPick(input.pick)
        const key = `order-press:${records.replayKey(reader, input.requestId)}`
        return c.json({
          press: await joined(accountId, key, async () => {
            const prepared = await prepareAll(accountId, input)
            return store.onceFor(reader, scope, key, tx => press(tx, accountId, reader.person, input, pick, prepared))
          }),
        })
      })

      app.post('/factory/projects/:id/stop-all', async c => {
        const reader = await requireReader(c)
        const accountId = reader.workspace
        const project = idIn(c)
        const { requestId: request } = actionBody.parse(await c.req.json())
        const { stopped, removed, runs: stopping } = await store.onceFor(reader, { projects: [project] }, `stop-all:${project}:${records.replayKey(reader, request)}`, tx => stopAll(tx, accountId, project), { whileOff: true })
        for (const run of stopping) await runs.stop(accountId, run, { still: tx => requireFactory(records, tx, reader, [project]) })
        return c.json({ stopped, removed })
      })

      app.post('/factory/work-orders/:id/leave-line', async c => {
        const reader = await requireReader(c)
        const accountId = reader.workspace
        const id = idIn(c)
        const { requestId: request } = actionBody.parse(await c.req.json())
        return c.json({ workOrder: await store.onceFor(reader, recordScope('workOrders', id), `leave-line:${id}:${records.replayKey(reader, request)}`, tx => orders.line(tx, accountId, id, null), { whileOff: true }) })
      })
    },
  }
}
