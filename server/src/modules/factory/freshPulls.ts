import { mayUseComputer } from '../machines/index.ts'
import { isDeepStrictEqual } from 'node:util'
import { HttpError, newId, type AccountId, type RunId, type Tx } from '../../platform/index.ts'
import type { PullRequest, WorkDelivery, WorkOrder } from '../../../../shared/index.ts'
import type { Computer } from '../machines/index.ts'
import { FACTORY_ACCESS_LOST, type RunView } from '../runs/index.ts'
import { notFound, workStillOpen } from './access.ts'
import type { Reader } from '../workspace/index.ts'
import type { Factory } from './context.ts'
import { finish, FIRST_MS, follow, freshFor, keepSeen, LATER_MS, letGo, LOOKS_A_MINUTE, othersAsked, plan, postpone, pullOf, SOON_MS, type Pull } from './pulls.ts'
import { buildersOrAll, createSwitch, requireOn } from './switch.ts'

const LOOK_EVERY_MS = 60_000
const AT_ONCE = 3
const TELL_AFTER = 3

export const DUE = `select account_id, order_id, delivery, machine, asked_at, next_at, soon_until, until, run, misses from (
  select *, row_number() over (partition by account_id, machine order by run is null, next_at, order_id) as place from factory_pulls
  where next_at <= $1 and ($2::text[] is null or account_id = any($2) or run is not null)
) due where place <= ${AT_ONCE} order by next_at, order_id`

type Due = Pull & { account_id: AccountId }

type Check = (tx: Tx, accountId: AccountId, person: AccountId, deliveryId: string, request: string) => Promise<RunView>

const NOT_GITHUB: ReadonlySet<string> = new Set(['machine_paused', 'factory_off'])

const NEEDS_A_PERSON: ReadonlySet<string> = new Set(['gh_signed_out', 'gh_missing', 'repo_missing'])

const LIMIT_USED_UP = 'GitHub’s hourly limit was used up at the last check.'
const SAYS_LIMIT = /^GitHub's hourly limit is used up\.|\bAPI rate limit (?:already )?exceeded\b/i

const isOpen = (order: Pick<WorkOrder, 'stage'>, delivery: WorkDelivery): boolean => order.stage !== 'canceled' && delivery.pullRequest?.state === 'open'

const saysNothingNew = ({ seenAt: _seen, ...now }: PullRequest, { unseen, pullRequest }: WorkDelivery): boolean => {
  if (unseen || !pullRequest) return false
  const { seenAt: _known, ...known } = pullRequest
  return isDeepStrictEqual(now, known)
}

const withKnownFacts = (now: PullRequest, known: PullRequest | null): PullRequest => {
  if (known?.unasked) now = { ...now, unasked: known.unasked }
  if (known?.unconfirmed) now = { ...now, unconfirmed: known.unconfirmed }
  if (known?.targetChanged) now = { ...now, targetChanged: true }
  if (known?.commentsRead) now = { ...now, commentsRead: known.commentsRead }
  const base = now.pushed ? now : { ...now, ...(known?.pushed && { pushed: known.pushed }) }
  if (!known || now.state !== 'open' || now.merge || now.review || now.checks || now.comments || known.head !== now.head || known.target !== now.target) return base
  const { draft, merge, review, checks, comments } = known
  return { ...base, ...(draft && { draft }), ...(merge && { merge }), ...(review && { review }), ...(checks && { checks }), ...(comments && { comments }) }
}

const mayHaveMoved = ({ stage }: Pick<WorkOrder, 'stage'>, delivery: WorkDelivery): boolean =>
  isOpen({ stage }, delivery) || (stage === 'delivered' && delivery.pullRequest?.state === 'closed')

export type Looked = { checkedAt: string | null; looking: boolean }

export type Answers = {
  look(tx: Tx, reader: Reader, deliveryId: string): Promise<Looked>
  lastSeen(tx: Tx, accountId: AccountId, delivery: WorkDelivery): Promise<string | null>
  delivered(tx: Tx, accountId: AccountId, order: WorkOrder, delivery: WorkDelivery, machine: string): Promise<void>
  seen(tx: Tx, accountId: AccountId, order: WorkOrder, delivery: WorkDelivery, run: RunView, seen: PullRequest): Promise<RunId | null>
  missed(tx: Tx, accountId: AccountId, delivery: WorkDelivery, run: RunView): Promise<void>
}

const lastSeen: Answers['lastSeen'] = async (tx, accountId, { id, order, pullRequest }) => {
  const pull = await pullOf(tx, accountId, order)
  const kept = pull?.delivery === id ? pull.seen_at?.toISOString() : undefined
  return pullRequest && kept && kept > pullRequest.seenAt ? kept : pullRequest?.seenAt ?? null
}

export function createFreshPulls({ platform, records, machines, runs, orders, store, buildGate }: Factory, check: Check): Answers {
  const { db, clock, config, log } = platform
  const off = createSwitch(records)

  const removed = { reason: 'machine_revoked', error: machines.removed.text } as const

  const isWaitedFor = async (tx: Tx, accountId: AccountId, order: string): Promise<boolean> =>
    (await records.list(accountId, 'workOrders', { tx, fields: ['blockedBy'] })).some(one => one.data?.blockedBy?.includes(order))

  const deliveryOf = async (tx: Tx, accountId: AccountId, id: string): Promise<WorkDelivery | null> => {
    const found = await records.get(accountId, 'workDeliveries', id, { tx })
    return found?.data && !found.deleted ? { ...found.data, id: found.id } : null
  }

  const starterOf = async (tx: Tx, accountId: AccountId, { attempt }: WorkDelivery) =>
    (await runs.buildStarters(tx, accountId, [attempt])).get(attempt) ?? accountId

  const endForAccess = async (tx: Tx, accountId: AccountId, pull: Pull, delivery: WorkDelivery) => {
    const last = pull.seen_at?.toISOString()
    const seen = delivery.pullRequest
    await orders.record(tx, accountId, { delivery: {
      ...delivery,
      pullRequest: seen && last && last > seen.seenAt ? { ...seen, seenAt: last } : seen,
      unseen: { ...FACTORY_ACCESS_LOST, at: clock.now().toISOString() },
    } })
    await finish(tx, accountId, pull.order_id)
  }

  const ACCESS_TOPIC = 'factory.pull_access_lost'
  type Revoked = { accountId: AccountId; pulls: { order: string; delivery: string }[] }
  records.onFactoryAccessLost(async (tx, accountId, losses) => {
    const { rows } = await tx.query<{ order: string; delivery: string }>(
      `select order_id as "order", delivery from factory_pulls where account_id = $1 and (next_at is not null or run is not null)`, [accountId],
    )
    if (!rows.length) return
    const projects = new Map((await records.list(accountId, 'workOrders', { tx, ids: rows.map(row => row.order), fields: ['project'] })).map(row => [row.id, row.data?.project]))
    const attempts = new Map((await records.list(accountId, 'workDeliveries', { tx, ids: rows.map(row => row.delivery), fields: ['attempt'] })).flatMap(row => row.data ? [[row.id, row.data.attempt]] : []))
    const starters = await runs.buildStarters(tx, accountId, [...attempts.values()])
    const pulls = rows.filter(row => {
      const attempt = attempts.get(row.delivery)
      const project = projects.get(row.order)
      return !!attempt && !!project && losses.some(loss => starters.get(attempt) === loss.person && (!loss.projects || loss.projects.includes(project)))
    })
    if (pulls.length) {
      await records.factoryWorkEnded.mark(tx, accountId, pulls.map(one => one.delivery))
      await platform.outbox.add(tx, ACCESS_TOPIC, newId('req'), { accountId, pulls } satisfies Revoked)
    }
  })
  platform.outbox.on<Revoked>(ACCESS_TOPIC, ({ payload: { accountId, pulls } }) => db.tx(async tx => {
    await store.lock(tx, accountId)
    for (const { order, delivery: id } of pulls) {
      const pull = await pullOf(tx, accountId, order)
      if (pull?.delivery !== id || (!pull.next_at && !pull.run)) continue
      const delivery = await deliveryOf(tx, accountId, id)
      if (delivery) await endForAccess(tx, accountId, pull, delivery)
    }
    await records.factoryWorkEnded.clear(tx, accountId, pulls.map(one => one.delivery))
  }))

  const everyFor = async (tx: Tx, accountId: AccountId, pull: Pull, now: Date, checksMayCome: boolean): Promise<number> => {
    if (now >= pull.soon_until) return LATER_MS
    const delivery = await deliveryOf(tx, accountId, pull.delivery)
    const seen = delivery?.pullRequest
    if (checksMayCome || seen?.checks?.state === 'waiting' || seen?.merge === 'unknown') {
      const age = now.getTime() - (Date.parse(delivery?.endedAt ?? '') || 0)
      return Math.min(Math.max(age / 4, FIRST_MS), SOON_MS)
    }
    return await isWaitedFor(tx, accountId, pull.order_id) ? SOON_MS : LATER_MS
  }

  const planNext = async (tx: Tx, accountId: AccountId, pull: Pull, change: { run: RunId | null; misses: number }, checksMayCome = false) => {
    const now = clock.now()
    await plan(tx, accountId, now, pull, await everyFor(tx, accountId, pull, now, checksMayCome), change)
  }

  const computerFor = async (tx: Tx, accountId: AccountId, person: AccountId, machine: string, computers: ReadonlyMap<string, Computer>) => {
    const current = !computers.has(machine) ? await machines.followed(tx, accountId, person, { machine }) : { machine }
    return { at: current.machine, computer: computers.get(current.machine) }
  }

  const ask = (accountId: AccountId, { order_id: id, machine }: Pull, computers: ReadonlyMap<string, Computer>) => db.tx(async tx => {
    await store.lock(tx, accountId)
    const now = clock.now()
    const pull = await pullOf(tx, accountId, id)
    if (!pull?.next_at || pull.next_at > now || pull.run || pull.machine !== machine) return false
    if ((await off(tx, accountId)) || (await buildGate(tx, accountId))) return false
    const order = await store.read(accountId, 'workOrders', id, tx)
    if (!order || order.data.stage === 'canceled' || now >= pull.until) {
      await finish(tx, accountId, id)
      return false
    }
    if (order.data.latestDelivery !== pull.delivery) {
      const newer = order.data.latestDelivery ? await deliveryOf(tx, accountId, order.data.latestDelivery) : null
      if (newer && (newer.state === 'queued' || newer.state === 'delivering')) {
        await postpone(tx, accountId, id, now, SOON_MS)
        return false
      }
      await finish(tx, accountId, id)
      return false
    }
    const delivery = await deliveryOf(tx, accountId, pull.delivery)
    const closedWhileDelivered = delivery?.pullRequest?.state === 'closed' && order.data.stage === 'delivered'
    if (!delivery?.pullRequest || (delivery.pullRequest.state !== 'open' && !closedWhileDelivered)) {
      await finish(tx, accountId, id)
      return false
    }
    const starter = await starterOf(tx, accountId, delivery)
    if (!await workStillOpen(records, tx, accountId, starter, order.data.project, delivery.id)) {
      await endForAccess(tx, accountId, pull, delivery)
      return false
    }
    const { at, computer } = await computerFor(tx, accountId, starter, machine, computers)
    if (!computer && at !== machine) return false
    if (!computer || !starter || !mayUseComputer(computer, starter)) {
      if (delivery) await orders.record(tx, accountId, { delivery: { ...delivery, unseen: { ...removed, at: now.toISOString() } } })
      await finish(tx, accountId, id)
      return false
    }
    if (computer.status !== 'online' || computer.pausedAt) return false
    if (await othersAsked(tx, accountId, id, now) >= LOOKS_A_MINUTE) return false
    const run = await check(tx, accountId, starter, pull.delivery, `timer:${pull.delivery}:${pull.next_at.getTime()}`)
    await planNext(tx, accountId, pull, { run: run.id, misses: pull.misses })
    return true
  })

  const stillOut = async (accountId: AccountId, { order_id: id, run, until }: Pull): Promise<boolean> => {
    const live = run && await runs.get(accountId, run)
    if (live && (live.state === 'running' || live.state === 'stopping') && clock.now() < until) {
      await postpone(db, accountId, id, clock.now(), SOON_MS)
      return true
    }
    if (live && live.reason !== FACTORY_ACCESS_LOST.reason) await runs.stop(accountId, live.id)
    if (run) await letGo(db, accountId, id, run)
    return false
  }

  const lookIn = async (accountId: AccountId, due: readonly Pull[]) => {
    const computers = new Map((await machines.list(accountId)).map(one => [String(one.id), one]))
    let asked = 0
    for (const pull of due) {
      if (platform.shutdown.aborted) return
      try {
        if (await stillOut(accountId, pull)) continue
        if (asked >= AT_ONCE) continue
        if (await ask(accountId, pull, computers)) asked++
      } catch (error) {
        if (!(error instanceof HttpError)) log.warn('factory.pull_not_asked', { accountId, order: pull.order_id, error })
        await postpone(db, accountId, pull.order_id, clock.now(), error instanceof HttpError ? SOON_MS : LATER_MS)
      }
    }
  }

  const takenUp = new Set<AccountId>()

  const takeUp = async (accountId: AccountId) => {
    const listed = await records.list(accountId, 'workOrders', { fields: ['stage', 'latestDelivery'] })
    const { rows } = await db.query<{ order_id: string }>('select order_id from factory_pulls where account_id = $1', [accountId])
    const known = new Set(rows.map(row => row.order_id))
    for (const { id, data } of listed) {
      if (!data || data.stage === 'canceled' || !data.latestDelivery || known.has(id)) continue
      await db.tx(async tx => {
        await store.lock(tx, accountId)
        const order = await store.read(accountId, 'workOrders', id, tx)
        const delivery = order?.data.latestDelivery ? await deliveryOf(tx, accountId, order.data.latestDelivery) : null
        if (!order || delivery?.unseen?.reason === FACTORY_ACCESS_LOST.reason || !delivery?.endedAt || !isOpen(order.data, delivery) || await pullOf(tx, accountId, id)) return
        const attempt = await records.get(accountId, 'workAttempts', delivery.attempt, { tx })
        if (attempt?.data) await planNext(tx, accountId, await follow(tx, accountId, clock.now(), delivery, attempt.data.target.machine), { run: null, misses: 0 })
      })
    }
    takenUp.add(accountId)
  }

  const withOrders = async () =>
    (await db.query<{ id: AccountId }>("select account_id as id from factory_counters where kind = 'workOrder' and account_id <> all($1)", [[...takenUp]])).rows.map(row => row.id)

  const look = async () => {
    const builders = buildersOrAll(config)
    for (const accountId of (builders as AccountId[] | null) ?? await withOrders()) {
      if (!takenUp.has(accountId)) await takeUp(accountId).catch((error: unknown) => log.warn('factory.pulls_not_taken_up', { accountId, error }))
    }
    const { rows } = await db.query<Due>(DUE, [clock.now(), builders])
    for (const [accountId, due] of Map.groupBy(rows, row => row.account_id)) await lookIn(accountId, due)
  }

  let looking = false
  platform.every(LOOK_EVERY_MS, async () => {
    if (looking || platform.shutdown.aborted) return
    looking = true
    try {
      await look()
    } catch (error) {
      log.warn('factory.pulls_look_failed', { error })
    } finally {
      looking = false
    }
  })

  return {
    async look(tx, { workspace: accountId, person }, deliveryId) {
      await store.lock(tx, accountId)
      await requireOn(off, tx, accountId)
      const now = clock.now()
      const delivery = await deliveryOf(tx, accountId, deliveryId)
      if (!delivery) throw notFound()
      const answer = { checkedAt: await lastSeen(tx, accountId, delivery), looking: false }
      const pull = await pullOf(tx, accountId, delivery.order)
      if (pull?.delivery !== deliveryId || delivery.unseen?.reason === FACTORY_ACCESS_LOST.reason) return answer
      const order = await store.read(accountId, 'workOrders', delivery.order, tx)
      if (!order || order.data.latestDelivery !== deliveryId || !mayHaveMoved(order.data, delivery)) return answer
      const out = pull.run && await runs.get(accountId, pull.run)
      if (out && (out.state === 'queued' || out.state === 'running' || out.state === 'stopping')) return { ...answer, looking: true }
      const others = await othersAsked(tx, accountId, pull.order_id, now)
      const lastAsked = Math.max(Date.parse(answer.checkedAt ?? '') || 0, pull.asked_at?.getTime() ?? 0)
      if (others >= LOOKS_A_MINUTE || now.getTime() - lastAsked < freshFor(others, pull.misses)) return answer
      if (await buildGate(tx, accountId)) return answer
      const computers = new Map((await machines.list(accountId, tx)).map(one => [String(one.id), one]))
      const { computer } = await computerFor(tx, accountId, person, pull.machine, computers)
      if (!computer || !mayUseComputer(computer, person) || computer.status !== 'online' || computer.pausedAt) return answer
      if (!await workStillOpen(records, tx, accountId, await starterOf(tx, accountId, delivery), order.data.project, delivery.id)) return answer
      const run = await check(tx, accountId, person, deliveryId, `timer:${deliveryId}:look:${now.getTime()}`).catch((error: unknown) => {
        if (error instanceof HttpError && error.code === 'order_busy') return null
        throw error
      })
      if (!run) return answer
      await plan(tx, accountId, now, pull, SOON_MS, { run: run.id, misses: pull.misses })
      return { ...answer, looking: true }
    },

    async delivered(tx, accountId, order, delivery, machine) {
      if (!isOpen(order, delivery)) {
        await finish(tx, accountId, order.id)
        return
      }
      const pull = await follow(tx, accountId, clock.now(), delivery, machine)
      if (!(await workStillOpen(records, tx, accountId, await starterOf(tx, accountId, delivery), order.project, delivery.id, true))) return endForAccess(tx, accountId, pull, delivery)
      await planNext(tx, accountId, pull, { run: null, misses: 0 }, delivery.pullRequest?.checks?.state === 'none')
    },

    lastSeen,

    async seen(tx, accountId, before, known, run, answer) {
      const seen = withKnownFacts(answer, known.pullRequest)
      const { unseen, ...delivery } = known
      const stopped = unseen?.reason === FACTORY_ACCESS_LOST.reason && run.work?.action === 'deliver' && run.work.quiet
      const found = { ...delivery, ...(stopped && { unseen }), pullRequest: seen }
      const same = run.work?.action === 'deliver' && run.work.quiet === true && saysNothingNew(seen, known)
      if (same) await keepSeen(tx, accountId, before.id, seen.seenAt)
      const order = same ? before : await orders.record(tx, accountId, { delivery: found })
      const pull = await pullOf(tx, accountId, before.id)
      const out = pull?.run && pull.run !== run.id ? pull.run : null
      if (!isOpen(order, found)) {
        await finish(tx, accountId, before.id)
        return out
      }
      if (!stopped && run.machineId) {
        const next = await follow(tx, accountId, clock.now(), found, run.machineId)
        if (!await workStillOpen(records, tx, accountId, await starterOf(tx, accountId, found), order.project, found.id, true)) await endForAccess(tx, accountId, next, found)
        else await planNext(tx, accountId, next, { run: out, misses: 0 })
      }
      return null
    },

    async missed(tx, accountId, delivery, run) {
      const pull = await pullOf(tx, accountId, delivery.order)
      if (!pull || pull.run !== run.id || run.state === 'queued' || run.state === 'running' || run.state === 'stopping') return
      if (run.reason === FACTORY_ACCESS_LOST.reason) return endForAccess(tx, accountId, pull, delivery)
      if (run.reason === 'machine_revoked') {
        await orders.record(tx, accountId, { delivery: { ...delivery, unseen: { ...removed, at: clock.now().toISOString() } } })
        await finish(tx, accountId, delivery.order)
        return
      }
      if (run.state !== 'failed' || NOT_GITHUB.has(run.reason ?? '')) {
        await letGo(tx, accountId, delivery.order, run.id)
        return
      }
      const misses = pull.misses + 1
      await planNext(tx, accountId, pull, { run: null, misses })
      if (!NEEDS_A_PERSON.has(run.reason ?? '') && misses < TELL_AFTER) return
      const error = SAYS_LIMIT.test(run.error ?? '') ? LIMIT_USED_UP : run.error ?? 'Legan couldn’t check GitHub.'
      const { unseen } = delivery
      if (unseen?.reason === run.reason && (unseen?.error === LIMIT_USED_UP) === (error === LIMIT_USED_UP)) return
      await orders.record(tx, accountId, { delivery: { ...delivery, unseen: { at: clock.now().toISOString(), reason: run.reason ?? 'delivery_failed', error } } })
    },
  }
}
