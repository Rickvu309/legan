import { createHash, randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import type { Context } from 'hono'
import { z } from 'zod'
import type { HubJoinState, HubReason, HubPlan, HubPlanBefore, HubPlanComputer, HubPlanHub, HubRefusalReason, NetworkFacts } from '../../../../shared/index.ts'
import { HttpError, parseId, type AccountId, type Env, type MachineId, type Queryable, type Tx } from '../../platform/index.ts'
import { isCheckId, newCheckId } from './checkIds.ts'
import { freshness } from './freshness.ts'
import { isOpen, requestOf, REPORT_WITHIN_MS, requestRows, type HubRequesting, type RequestRow } from './hub-requests.ts'
import { closed, hubIsSetOn, NEXT_IN_ORDER, notFound, type Hubs } from './hubs.ts'
import { HUB_REQUESTS_FROM, isBehind } from './install.ts'
import { tailscaleReason } from './network.ts'
import type { HubPress, HubPressing, MachineRef, Part, PartContext } from './parts.ts'

const COLLECTION = 'hubPlans'
export const PLAN_DAYS = 30
const PLAN_MS = PLAN_DAYS * 24 * 60 * 60_000
const MOST_TRIES = 3
const LOST_WITHIN_MS = 5 * 60_000
const MAX_COMPUTERS = 200

const GOES_ON: ReadonlySet<HubPlanComputer['reason']> = new Set(['paused', 'too_old'])

const WINDOWS = /^windows\b/i
const START = new Date(0)

const STAYED_OFF: ReadonlySet<HubReason | null> = new Set(['no_tailscale', 'tailscale_off', 'not_open', 'legan_unreachable', 'legan_refused', 'no_free_port', 'no_start_time', 'another_legan', 'no_systemd'])

const planBody = z.object({ plan: z.string().optional(), hub: z.string(), computers: z.array(z.string()).max(MAX_COMPUTERS), leftOut: z.array(z.string()).max(MAX_COMPUTERS).default([]) })
const againBody = z.object({ machine: z.string().optional() })
const OFF: ReadonlySet<HubReason | null> = new Set(['turned_off', 'is_off', 'no_answer'])

type PlanRow = { id: string; account_id: AccountId; person: AccountId; hub_id: MachineId; asked_at: Date; press: number; on_from: number | null; request: string | null; hub_tried: string | null; tries: number; hub_off: boolean; shown: Omit<HubPlan, 'id'> | null }
type Entry = { machine_id: MachineId; join_id: string | null; tried: string | null; again: boolean; stays_out: boolean }

type Computer = {
  id: MachineId
  os: string
  paused: boolean
  last_seen_at: Date | null
  runner_version: string | null
  facts: NetworkFacts | null
  answering: boolean | null
  turned: number | null
  join_id: string | null
  join_hub: MachineId | null
  join_state: HubJoinState | null
  refusal: HubRefusalReason | null
  uses: boolean
  taken_out: MachineId[]
}

type HubStep = HubPlanHub & { press?: 'first' | 'lost' | 'changed'; over?: true }
type JoinStep = HubPlanComputer & { join?: true }

const wantOn = (tx: Tx, planId: string) =>
  tx.query(`update machines_hub_plans set on_from = ${NEXT_IN_ORDER}, hub_off = false, request = null, hub_tried = null, tries = 0 where id = $1`, [planId])

const planGone = () => new HttpError(409, 'hub_plan_gone', 'This plan has ended. Choose the hub again.')
const online = ({ last_seen_at }: Computer, now: Date) => freshness(last_seen_at, now).status === 'online'
const markOf = (parts: unknown[]) => createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0, 32)
const factsOf = ({ runner_version, facts }: Computer) => [runner_version, facts?.tailscale, facts?.mark, facts?.blocksIncoming]

function tailscaleOf({ os, runner_version, facts }: Computer, now: Date) {
  const found = facts && tailscaleReason({ name: '', os, lastSeenAt: null, paused: false, version: runner_version, address: false, accounts: false, facts }, now)
  if (!found) return null
  if (found.reason === 'tailscale_missing') return { state: 'needs_tailscale', reason: null } as const
  if (found.reason === 'tailscale_stopped' || found.reason === 'tailscale_unreadable') return { state: 'blocked', reason: found.reason } as const
  return { state: 'needs_approval', reason: null } as const
}

type Wish = Pick<PlanRow, 'on_from' | 'request' | 'hub_tried' | 'tries' | 'hub_off'>

type Heard = { machine: MachineId; setOn: boolean | null }

type Held = { computers: ReadonlySet<MachineId>; plan: PlanRow | null }

function isTurnedOff(hub: Computer, wantsOff: boolean, rows: readonly RequestRow[], heard: Heard | null, now: Date): boolean {
  const last = rows.find(row => row.action === 'hub_off')
  if (!last) return false
  const request = requestOf(last, now)
  if (isOpen(request)) return true
  const cameOn = hub.turned !== null && hub.turned > (last.answered ?? last.asked)
  return wantsOff && !cameOn && !(request.state === 'done' && heard?.machine === hub.id && heard.setOn === true)
}

function wentOffFor({ answered_at, reason, turned, turned_at }: RequestRow, on: RequestRow | undefined): boolean {
  if (!answered_at || reason || !turned_at || turned === null || (on && on.asked < turned)) return false
  return turned_at.getTime() - answered_at.getTime() < REPORT_WITHIN_MS
}

function hubStep(hub: Computer, plan: Wish, rows: readonly RequestRow[], heard: Heard | null, now: Date): HubStep {
  const is = (state: HubPlanHub['state'], reason: HubPlanHub['reason'] = null, more: Partial<HubStep> = {}): HubStep => ({ machine: hub.id, state, reason, ...more })
  if (hub.paused) return is('blocked', 'paused')
  const network = tailscaleOf(hub, now)
  if (network) return is(network.state, network.reason)
  if (hub.facts?.blocksIncoming) return is('blocked', 'blocks_incoming')
  if (isTurnedOff(hub, plan.hub_off, rows, heard, now)) return is('off')
  if (hub.answering) return is('on', null, { over: true })
  const { on_from: from } = plan
  const last = rows.find(row => row.action === 'hub_on')
  const request = last && requestOf(last, now)
  const off = rows.find(row => row.action === 'hub_off')
  const turnedOffAfter = (press: number) => {
    if (off && off.asked > press) return true
    return hub.turned !== null && hub.turned > press && !(off && wentOffFor(off, last && last.asked > press ? last : undefined))
  }
  const failed = last?.id === plan.request && request?.state === 'failed' && !OFF.has(request.reason) ? request.reason : null
  if (!from && request && isOpen(request)) return is('turning_on')
  if (!from) return failed && last && !turnedOffAfter(last.asked) ? is('blocked', failed) : is('off')
  if (turnedOffAfter(from)) return is('off', null, { over: true })
  if (isBehind(hub.runner_version, HUB_REQUESTS_FROM)) return is('blocked', 'too_old')
  if (request && isOpen(request)) return is('turning_on')
  if (!last || !request || last.id !== plan.request) return is('turning_on', null, { press: 'first' })
  if (request.state === 'done' || request.reason === 'turned_off' || request.reason === 'is_off') return is('off', null, { over: true })
  if (request.reason === 'no_answer' && !last.started_at) return is('turning_on', null, { press: 'first' })
  const idle = heard?.machine === hub.id
  if (idle && heard.setOn === false) return { ...hubStep(hub, { ...plan, on_from: null }, rows, heard, now), over: true }
  const lost = request.reason === 'busy' || (request.reason === 'no_answer' && last.started_at !== null && now.getTime() - last.started_at.getTime() < LOST_WITHIN_MS)
  if (lost && plan.tries < MOST_TRIES) return is('turning_on', null, idle ? { press: 'lost' } : {})
  return idle && plan.hub_tried === null && STAYED_OFF.has(request.reason) ? is('turning_on', null, { press: 'changed' }) : is('blocked', request.reason)
}

function joinStep(computer: Computer, hub: Computer, entry: Omit<Entry, 'machine_id'>, now: Date): JoinStep {
  const is = (state: HubPlanComputer['state'], reason: HubPlanComputer['reason'] = null, more: Partial<JoinStep> = {}): JoinStep => ({ machine: computer.id, state, reason, ...more })
  const here = computer.join_hub === hub.id
  if (here && !computer.refusal) return is(computer.join_state === 'joined' ? 'joined' : 'joining')
  if (here && computer.refusal === 'removed_on_hub' && !entry.again) return is('left_out', 'removed')
  if (here && computer.refusal && entry.tried !== null) return computer.refusal === 'too_old' ? is('left_out', 'too_old') : is('blocked', computer.refusal)
  if (computer.join_hub && !here && (entry.stays_out || computer.join_id !== entry.join_id)) return is('left_out', 'other_hub')
  if (computer.uses) return is('left_out', 'teammates_hub')
  if ((entry.stays_out || computer.taken_out.includes(hub.id)) && !entry.again) return is('left_out', 'removed')
  if (WINDOWS.test(computer.os)) return is('left_out', 'windows')
  if (computer.paused) return is('left_out', 'paused')
  if (computer.last_seen_at && computer.answering === null) return is('left_out', 'too_old')
  const network = tailscaleOf(computer, now)
  if (network) return is(network.state, network.reason)
  const [mine, theirs] = [computer.facts?.mark, hub.facts?.mark]
  if (mine && theirs && mine !== theirs) return is('blocked', 'two_networks')
  const known = computer.facts !== null || isBehind(computer.runner_version)
  return is('joining', null, computer.last_seen_at && known ? { join: true } : {})
}

const planWith = async (tx: Tx, machineId: MachineId): Promise<PlanRow | null> =>
  (await tx.query<PlanRow>('select p.* from machines_hub_plans p join machines_computers c on c.account_id = p.account_id and coalesce(c.owner_id, c.account_id) = p.person where c.id = $1 for update of p', [machineId])).rows[0] ?? null

const planOf = async (tx: Tx, accountId: AccountId, person: AccountId): Promise<PlanRow | null> =>
  (await tx.query<PlanRow>('select * from machines_hub_plans where account_id = $1 and person = $2 for update', [accountId, person])).rows[0] ?? null

const entriesOf = async (tx: Tx, planId: string): Promise<Entry[]> =>
  (await tx.query<Entry>('select machine_id, join_id, tried, again, stays_out from machines_hub_plan_computers where plan_id = $1 order by machine_id', [planId])).rows

async function computersOf(q: Queryable, accountId: AccountId, person: AccountId): Promise<Map<MachineId, Computer>> {
  const { rows } = await q.query<Computer>(
    `select c.id, c.os, c.paused_at is not null as paused, c.last_seen_at, c.runner_version, n.facts, h.answering, h.turned, j.id as join_id, j.hub_id as join_hub, j.state as join_state,
       coalesce(j.refusal, (select one->>'refused' from jsonb_array_elements(at.report->'callers') one where one->>'join' = j.id)) as refusal,
       exists (select 1 from machines_hub_uses u where u.machine_id = c.id) as uses,
       array(select t.hub_id from machines_hub_taken_out t where t.machine_id = c.id) as taken_out
     from machines_computers c left join machines_networks n on n.machine_id = c.id left join machines_hubs h on h.machine_id = c.id
     left join machines_hub_joins j on j.caller_id = c.id left join machines_hubs at on at.machine_id = j.hub_id
     where c.account_id = $1 and coalesce(c.owner_id, c.account_id) = $2 and c.revoked_at is null order by c.created_at, c.id`,
    [accountId, person],
  )
  return new Map(rows.map(row => [row.id, row]))
}

async function lockComputers(tx: Tx, accountId: AccountId, person: AccountId, how: '' | 'skip locked' = ''): Promise<Set<MachineId>> {
  const { rows } = await tx.query<{ id: MachineId }>(`select id from machines_computers where account_id = $1 and coalesce(owner_id, account_id) = $2 and revoked_at is null order by id for no key update ${how}`, [accountId, person])
  return new Set(rows.map(({ id }) => id))
}

const ownOf = (held: ReadonlySet<MachineId>, asked: string): MachineId => {
  const id = parseId('mach', asked)
  if (!id || !held.has(id)) throw notFound()
  return id
}

async function moved(tx: Tx, from: MachineRef, to: MachineRef): Promise<MachineId[]> {
  const { rows } = await tx.query<{ hub_id: MachineId }>(
    `insert into machines_hub_taken_out (machine_id, hub_id, account_id)
     select case when machine_id = $1 then $2 else machine_id end, case when hub_id = $1 then $2 else hub_id end, account_id from machines_hub_taken_out
     where (machine_id = $1 or hub_id = $1) and account_id = $3 and $2 not in (machine_id, hub_id) on conflict do nothing returning hub_id`,
    [from.machineId, to.machineId, to.accountId],
  )
  await tx.query('delete from machines_hub_taken_out where (machine_id = $1 or hub_id = $1) and account_id = $2', [from.machineId, to.accountId])
  return [...new Set(rows.map(({ hub_id }) => hub_id))].toSorted()
}

const withdraw = (tx: Tx, { hub_id, request }: PlanRow) => tx.query('delete from machines_hub_requests where machine_id = $1 and id = $2 and started_at is null', [hub_id, request])

const forgetTakenOut = (q: Queryable, accounts: readonly AccountId[]) => q.query('delete from machines_hub_taken_out where account_id = any($1)', [accounts])

export type HubPlans = { part: Part; lock(tx: Tx, machineId: MachineId): Promise<void>; pressing: HubPressing; sweep(): Promise<number> }

export function createHubPlans({ platform, records, requireReader }: PartContext, hubs: Pick<Hubs, 'open' | 'choose' | 'endJoin' | 'lock' | 'reconcile'>, { press }: Pick<HubRequesting, 'press'>): HubPlans {
  const { db, clock, log } = platform

  async function mirror(tx: Tx, { id, account_id, person }: PlanRow, next: PlanRow['shown']) {
    const target = { mutationId: `machines:hub-plan:${id}:${randomUUID()}`, collection: COLLECTION, id } as const
    const [result] = await records.mutate(account_id, 'server:machines', [next ? { ...target, op: 'put', person, data: next } : { ...target, op: 'delete' }], { tx })
    if (result && result.status !== 'applied' && result.status !== 'duplicate') log.warn('machines.hub_plan_mirror_refused', { status: result.status })
  }

  const holding = new WeakMap<Tx, Held>()

  async function leftWithoutUs(tx: Tx, plan: PlanRow) {
    await tx.query('update machines_hub_plan_computers e set seen_join = j.id from machines_hub_joins j where e.plan_id = $1 and j.caller_id = e.machine_id and j.hub_id = $2 and e.seen_join is distinct from j.id', [plan.id, plan.hub_id])
    const { rows } = await tx.query<{ machine_id: MachineId }>(
      `update machines_hub_plan_computers e set seen_join = null where plan_id = $1 and seen_join is not null
         and not exists (select 1 from machines_hub_joins j where j.caller_id = e.machine_id) returning machine_id`,
      [plan.id],
    )
    if (!rows.length) return
    await tx.query('insert into machines_hub_taken_out (machine_id, hub_id, account_id) select id, $2, $3 from unnest($1::text[]) id on conflict do nothing', [rows.map(row => row.machine_id), plan.hub_id, plan.account_id])
    await hubs.reconcile(tx, plan.hub_id)
  }

  const lockHubsOf = async (tx: Tx, plan: PlanRow | null, more: readonly MachineId[] = []) =>
    hubs.lock(tx, [...new Set([...more, ...(plan ? [plan.hub_id, ...(await entriesOf(tx, plan.id)).map(({ machine_id }) => machine_id)] : [])])])

  async function holdWith(tx: Tx, plan: PlanRow | null, own: readonly MachineId[]): Promise<Held> {
    const computers = new Set([...own, ...(plan ? await lockComputers(tx, plan.account_id, plan.person, 'skip locked') : [])])
    await lockHubsOf(tx, plan, own)
    if (plan) await leftWithoutUs(tx, plan)
    const held = { computers, plan }
    holding.set(tx, held)
    return held
  }

  async function hold(tx: Tx, accountId: AccountId, person: AccountId, named: readonly MachineId[] | 'all'): Promise<Held> {
    const own = named === 'all'
      ? [...(await lockComputers(tx, accountId, person))]
      : (await tx.query<{ id: MachineId }>('select id from machines_computers where account_id = $1 and id = any($2) order by id for no key update', [accountId, named])).rows.map(({ id }) => id)
    return holdWith(tx, await planOf(tx, accountId, person), own)
  }

  async function lock(tx: Tx, machineId: MachineId) {
    await holdWith(tx, await planWith(tx, machineId), [machineId])
  }

  async function tell(tx: Tx, plan: PlanRow, now: HubPress) {
    if ('computer' in now) {
      const { rowCount } = now.hub === null ? await tx.query('insert into machines_hub_taken_out (machine_id, hub_id, account_id) select machine_id, $3, account_id from machines_hub_plan_computers where plan_id = $1 and machine_id = $2 on conflict do nothing', [plan.id, now.computer, plan.hub_id]) : { rowCount: 0 }
      if (rowCount) await hubs.reconcile(tx, plan.hub_id)
      await tx.query('update machines_hub_plan_computers set again = false, stays_out = $3 where plan_id = $1 and machine_id = $2', [plan.id, now.computer, now.hub !== plan.hub_id])
      return
    }
    if (now.hub !== plan.hub_id) return
    if (now.action === 'hub_on') await wantOn(tx, plan.id)
    else if (now.action === 'hub_restart') await tx.query('update machines_hub_plans set hub_off = false where id = $1', [plan.id])
    else if (now.action === 'hub_off') await tx.query('update machines_hub_plans set on_from = null, hub_off = true where id = $1', [plan.id])
  }

  const pressing: HubPressing = async (tx, accountId, person, computers, run) => {
    const held = await hold(tx, accountId, person, computers)
    const { result, press: pressedNow } = await run()
    if (!pressedNow || !held.plan) return result
    await tell(tx, held.plan, pressedNow)
    const plan = await planOf(tx, accountId, person)
    if (plan) await step(tx, plan, held.computers, null)
    return result
  }

  async function wantBack(tx: Tx, plan: PlanRow, computers: readonly MachineId[]) {
    const { rowCount } = await tx.query('delete from machines_hub_taken_out where hub_id = $1 and machine_id = any($2)', [plan.hub_id, computers])
    if (rowCount) await hubs.reconcile(tx, plan.hub_id)
    await tx.query('update machines_hub_plan_computers set tried = null, again = true, stays_out = false, seen_join = null where plan_id = $1 and machine_id = any($2)', [plan.id, computers])
  }

  async function takeTurnOnBack(tx: Tx, plan: PlanRow) {
    await withdraw(tx, plan)
    const now = clock.now()
    const taken = (await requestRows(tx, plan.hub_id, START)).find(({ id }) => id === plan.request)
    if (!taken || taken.answering || !isOpen(requestOf(taken, now))) return
    const { rows: [hub] } = await tx.query<{ name: string }>('select name from machines_computers where id = $1', [plan.hub_id])
    throw new HttpError(409, 'hub_turning_on', `${hub?.name ?? 'The computer'} is turning its hub on now. Wait a moment, then try again.`)
  }

  async function takeBack(tx: Tx, entries: readonly Entry[], also: MachineId | null = null) {
    const { rows } = await tx.query<{ caller_id: MachineId }>(
      `select caller_id from machines_hub_joins where id = any($1) and (state <> 'joined' or caller_id = $2) order by id`,
      [entries.flatMap(({ join_id }) => join_id ?? []), also],
    )
    for (const { caller_id } of rows) await hubs.endJoin(tx, caller_id)
  }

  async function end(tx: Tx, plan: PlanRow, back: boolean) {
    if (back) {
      await takeBack(tx, await entriesOf(tx, plan.id))
      await withdraw(tx, plan)
    }
    if (!hubs.open(plan.account_id)) await forgetTakenOut(tx, [plan.account_id])
    await tx.query('delete from machines_hub_plans where id = $1', [plan.id])
    if (plan.shown) await mirror(tx, plan, null)
  }

  async function trying<T>(what: string, run: () => Promise<T>): Promise<T | null> {
    try {
      return await run()
    } catch (error) {
      if (!(error instanceof HttpError)) throw error
      log.info('machines.hub_plan_waits', { what, code: error.code })
      return null
    }
  }

  async function step(tx: Tx, plan: PlanRow, held: ReadonlySet<MachineId>, heard: Heard | null): Promise<HubPlan | null> {
    const { account_id: accountId, person } = plan
    const now = clock.now()
    if (!hubs.open(accountId) || now.getTime() - plan.asked_at.getTime() >= PLAN_MS) return end(tx, plan, true).then(() => null)
    const computers = await computersOf(tx, accountId, person)
    const hub = computers.get(plan.hub_id)
    if (!hub) return end(tx, plan, true).then(() => null)

    const hubFacts = markOf(factsOf(hub))
    if (plan.hub_tried !== null && plan.hub_tried !== hubFacts) {
      plan.hub_tried = null
      await tx.query('update machines_hub_plans set hub_tried = null where id = $1', [plan.id])
    }
    const rows = await requestRows(tx, hub.id, START)
    const turnOn = rows.find(row => row.action === 'hub_on')
    if (plan.on_from && turnOn && turnOn.id !== plan.request && isOpen(requestOf(turnOn, now))) {
      Object.assign(plan, { request: turnOn.id, hub_tried: hubFacts, tries: 0 })
      await tx.query('update machines_hub_plans set request = $2, hub_tried = $3, tries = 0 where id = $1', [plan.id, turnOn.id, hubFacts])
    }
    const { press: wants, over, ...hubNow } = hubStep(hub, plan, rows, heard, now)
    if (over && (plan.on_from || plan.hub_off)) await tx.query('update machines_hub_plans set on_from = null, hub_off = false where id = $1', [plan.id])
    if (wants && held.has(hub.id) && online(hub, now)) {
      const asked = await trying('hub_on', () => press(tx, accountId, person, hub.id, 'hub_on'))
      if (asked) await tx.query('update machines_hub_plans set request = $2, hub_tried = $3, tries = $4 where id = $1', [plan.id, asked.id, hubFacts, wants === 'lost' ? plan.tries + 1 : wants === 'changed' ? 0 : plan.tries])
    }

    const next: HubPlanComputer[] = []
    const order = [...computers.keys()]
    for (const entry of (await entriesOf(tx, plan.id)).toSorted((a, b) => order.indexOf(a.machine_id) - order.indexOf(b.machine_id))) {
      const computer = computers.get(entry.machine_id)
      if (!computer) {
        await tx.query('delete from machines_hub_plan_computers where plan_id = $1 and machine_id = $2', [plan.id, entry.machine_id])
        continue
      }
      const facts = markOf([...factsOf(computer), ...factsOf(hub)])
      if (entry.tried !== null && entry.tried !== facts && computer.refusal) {
        entry.tried = null
        await tx.query('update machines_hub_plan_computers set tried = null where plan_id = $1 and machine_id = $2', [plan.id, computer.id])
      }
      const { join, ...computerNow } = joinStep(computer, hub, entry, now)
      next.push(computerNow)
      if (!join || hubNow.state !== 'on' || !held.has(hub.id) || !held.has(computer.id) || !online(computer, now)) continue
      const joining = await trying('hub_join', () => hubs.choose(tx, accountId, person, computer.id, hub.id))
      if (joining) await tx.query('update machines_hub_plan_computers set join_id = $3, tried = $4, again = false where plan_id = $1 and machine_id = $2', [plan.id, computer.id, joining.id, facts])
    }

    if (hubNow.state === 'on' && next.every(({ state, reason }) => state === 'joined' || (state === 'left_out' && !GOES_ON.has(reason)))) return end(tx, plan, false).then(() => null)
    const shown = { hub: hubNow, computers: next, press: plan.press, askedAt: plan.asked_at.toISOString(), endsAt: new Date(plan.asked_at.getTime() + PLAN_MS).toISOString() }
    if (!isDeepStrictEqual(plan.shown, shown)) {
      await tx.query('update machines_hub_plans set shown = $2 where id = $1', [plan.id, JSON.stringify(shown)])
      await mirror(tx, plan, shown)
    }
    return { id: plan.id, ...shown }
  }

  async function onward(tx: Tx, machineId: MachineId, heard: Heard | null = null) {
    const held = holding.get(tx)
    if (!held) throw new Error('A plan goes on only after its computers, the plan and its hubs are locked.')
    const plan = held.plan && await planWith(tx, machineId)
    if (plan) await step(tx, plan, held.computers, heard)
  }

  async function pressed<T>(accountId: AccountId, person: AccountId, run: (tx: Tx, held: ReadonlySet<MachineId>, plan: PlanRow | null) => Promise<T>): Promise<T> {
    return db.tx(async tx => {
      const { computers, plan } = await hold(tx, accountId, person, 'all')
      return run(tx, computers, plan)
    })
  }

  const start = (accountId: AccountId, person: AccountId, asked: z.output<typeof planBody>) =>
    pressed(accountId, person, async (tx, held, earlierPlan) => {
      if (asked.plan !== undefined && earlierPlan?.id !== asked.plan) throw planGone()
      const hubId = ownOf(held, asked.hub)
      const named = [...new Set(asked.computers.map(one => ownOf(held, one)))].filter(id => id !== hubId)
      const leftOut = [...new Set(asked.leftOut.map(one => ownOf(held, one)))].filter(id => id !== hubId && !named.includes(id))
      const { rows: [hub] } = await tx.query<{ name: string; os: string }>('select name, os from machines_computers where id = $1', [hubId])
      if (hub && WINDOWS.test(hub.os)) throw new HttpError(409, 'windows_hub', `${hub.name} runs Windows. It can use a hub, but it can’t be one.`)
      const now = clock.now()
      const same = earlierPlan?.hub_id === hubId
      const earlier = earlierPlan ? await entriesOf(tx, earlierPlan.id) : []
      const left = earlier.filter(({ machine_id }) => !named.includes(machine_id))
      await takeBack(tx, left, hubId)
      const { rows: open } = await tx.query<{ caller_id: MachineId }>("select caller_id from machines_hub_joins where caller_id = any($1) and hub_id = $2 and state <> 'joined' order by id", [leftOut, hubId])
      for (const { caller_id } of open) await hubs.endJoin(tx, caller_id)
      if (earlierPlan && !same) {
        await takeTurnOnBack(tx, earlierPlan)
        await end(tx, earlierPlan, false)
      }
      const id = same && earlierPlan ? earlierPlan.id : newCheckId('hpl')
      if (same) await tx.query(`update machines_hub_plans set asked_at = $2, press = ${NEXT_IN_ORDER} where id = $1`, [id, now])
      else {
        const goesOff = (await requestRows(tx, hubId, START)).some(row => row.action === 'hub_off' && isOpen(requestOf(row, now)))
        await tx.query(`insert into machines_hub_plans (id, account_id, person, hub_id, asked_at, on_from) values ($1, $2, $3, $4, $5, ${goesOff ? 'null' : NEXT_IN_ORDER})`, [id, accountId, person, hubId, now])
      }
      await tx.query('delete from machines_hub_plan_computers where plan_id = $1 and machine_id <> all($2)', [id, named])
      await tx.query(
        `insert into machines_hub_plan_computers (plan_id, machine_id, account_id, join_id)
         select $1, one.id, $2, one.join_id from jsonb_to_recordset($3) one (id text, join_id text) on conflict do nothing`,
        [id, accountId, JSON.stringify(named.map(one => ({ id: one, join_id: earlier.find(({ machine_id }) => machine_id === one)?.join_id ?? null })))],
      )
      const { rows: out } = await tx.query<{ machine_id: MachineId }>('select machine_id from machines_hub_taken_out where hub_id = $1 and machine_id = any($2)', [hubId, named])
      const { rowCount: leaves } = await tx.query(
        `insert into machines_hub_taken_out (machine_id, hub_id, account_id) select c.id, $1, $2 from machines_computers c
         where c.id = any($3) and not exists (select 1 from machines_hub_joins j where j.caller_id = c.id and j.hub_id = $1 and j.state = 'joined') on conflict do nothing`,
        [hubId, accountId, leftOut],
      )
      if (leaves) await hubs.reconcile(tx, hubId)
      const plan = await planOf(tx, accountId, person)
      if (plan && out.length) await wantBack(tx, plan, out.map(({ machine_id }) => machine_id))
      return plan && step(tx, plan, held, null)
    })

  const again = (accountId: AccountId, person: AccountId, planId: string, machine: string | undefined) =>
    pressed(accountId, person, async (tx, held, plan) => {
      if (plan?.id !== planId) throw planGone()
      const one = machine === undefined ? null : ownOf(held, machine)
      const isHub = one === plan.hub_id
      if (one && !isHub && !(await entriesOf(tx, plan.id)).some(({ machine_id }) => machine_id === one)) throw notFound()
      const isBack = plan.shown?.computers.some(({ machine: id, reason }) => id === one && reason === 'removed') ?? false
      await tx.query(`update machines_hub_plans set asked_at = $2, press = ${NEXT_IN_ORDER} where id = $1`, [plan.id, clock.now()])
      if (isHub || (!one && plan.shown?.hub.state === 'blocked')) await wantOn(tx, plan.id)
      if (!one) await tx.query('update machines_hub_plan_computers set tried = null where plan_id = $1', [plan.id])
      else if (isBack) await wantBack(tx, plan, [one])
      else if (!isHub) await tx.query('update machines_hub_plan_computers set tried = null, again = false, stays_out = false where plan_id = $1 and machine_id = $2', [plan.id, one])
      const next = await planOf(tx, accountId, person)
      return next && step(tx, next, held, null)
    })

  async function opened(c: Context<Env>): ReturnType<typeof requireReader> {
    const reader = await requireReader(c)
    if (!hubs.open(reader.workspace)) throw closed()
    return reader
  }

  const cancel = (accountId: AccountId, person: AccountId, id: string) =>
    pressed(accountId, person, async (tx, _held, plan) => {
      if (plan?.id !== id) return
      await takeTurnOnBack(tx, plan)
      await end(tx, plan, true)
    })

  async function before(accountId: AccountId, person: AccountId, asked: string): Promise<HubPlanBefore> {
    const computers = await computersOf(db, accountId, person)
    const id = parseId('mach', asked)
    const hub = id && computers.get(id)
    if (!hub) throw notFound()
    const now = clock.now()
    const { rows } = await db.query<Pick<Entry, 'machine_id' | 'join_id' | 'stays_out'>>('select c.machine_id, c.join_id, c.stays_out and p.hub_id = $3 as stays_out from machines_hub_plan_computers c join machines_hub_plans p on p.id = c.plan_id where p.account_id = $1 and p.person = $2', [accountId, person, hub.id])
    const known = new Map(rows.map(row => [row.machine_id, row]))
    const { press: _press, over: _over, ...hubNow } = WINDOWS.test(hub.os)
      ? { machine: hub.id, state: 'blocked' as const, reason: 'windows' as const }
      : hubStep(hub, { on_from: Number.MAX_SAFE_INTEGER, request: null, hub_tried: null, tries: 0, hub_off: false }, await requestRows(db, hub.id, START), null, now)
    return {
      hub: hubNow,
      computers: [...computers.values()].filter(one => one !== hub).map(one => {
        const { join: _join, ...computerNow } = joinStep(one, hub, { join_id: null, stays_out: false, ...known.get(one.id), tried: null, again: false }, now)
        return computerNow
      }),
    }
  }

  const part: Part = {
    async reported(tx, { machineId, planned }, report) {
      if (planned) await onward(tx, machineId, report.checking.some(id => isCheckId('hrq', id)) ? null : { machine: machineId, setOn: hubIsSetOn(report.hub) })
    },
    async replaced(tx, from, to) {
      for (const hub of await moved(tx, from, to)) await hubs.reconcile(tx, hub)
      const { rows: [plan] } = await tx.query<PlanRow>(
        `select p.* from machines_hub_plans p join machines_computers c on c.id = $2 and c.account_id = p.account_id and coalesce(c.owner_id, c.account_id) = p.person
         where p.hub_id = $1 or exists (select 1 from machines_hub_plan_computers e where e.plan_id = p.id and e.machine_id = $1) for update of p`,
        [from.machineId, to.machineId],
      )
      if (!plan) return
      await tx.query('delete from machines_hub_plan_computers where plan_id = $1 and machine_id = $2', [plan.id, to.machineId])
      await tx.query('update machines_hub_plans set hub_id = $3, hub_off = false where id = $1 and hub_id = $2', [plan.id, from.machineId, to.machineId])
      await tx.query('update machines_hub_plan_computers set machine_id = $3, join_id = null, tried = null where plan_id = $1 and machine_id = $2', [plan.id, from.machineId, to.machineId])
      await tx.query('delete from machines_hub_plan_computers e using machines_hub_plans p where p.id = $1 and e.plan_id = p.id and e.machine_id = p.hub_id', [plan.id])
      await tx.query('update machines_hub_plan_computers set seen_join = null where plan_id = $1', [plan.id])
    },
    async returned(tx, from, to) {
      for (const hub of await moved(tx, from, to)) await hubs.reconcile(tx, hub)
    },
    async changed(tx, { machineId }, change) {
      if (change === 'limit') return
      await onward(tx, machineId)
    },
    routes(app) {
      app.get('/machines/:id/hub/plan', async c => {
        const { workspace: accountId, person } = await opened(c)
        return c.json(await before(accountId, person, c.req.param('id')), 200, { 'cache-control': 'no-store' })
      })
      app.put('/hub-plan', async c => {
        const { workspace: accountId, person } = await opened(c)
        return c.json({ plan: await start(accountId, person, planBody.parse(await c.req.json())) })
      })
      app.post('/hub-plan/:id/again', async c => {
        const { workspace: accountId, person } = await opened(c)
        return c.json({ plan: await again(accountId, person, c.req.param('id'), againBody.parse(await c.req.json()).machine) })
      })
      app.delete('/hub-plan/:id', async c => {
        const { workspace: accountId, person } = await requireReader(c)
        await cancel(accountId, person, c.req.param('id'))
        return c.body(null, 204)
      })
    },
  }

  return {
    part,
    lock,
    pressing,
    async sweep() {
      const { rows: taken } = await db.query<{ account_id: AccountId }>('select distinct account_id from machines_hub_taken_out')
      const closedNow = taken.flatMap(({ account_id }) => (hubs.open(account_id) ? [] : [account_id]))
      if (closedNow.length) await forgetTakenOut(db, closedNow)
      const { rows } = await db.query<Pick<PlanRow, 'id' | 'account_id' | 'asked_at'>>('select id, account_id, asked_at from machines_hub_plans')
      const old = new Date(clock.now().getTime() - PLAN_MS)
      let ended = 0
      for (const { id, account_id, asked_at } of rows) {
        if (asked_at > old && hubs.open(account_id)) continue
        ended += await db.tx(async tx => {
          const { rows: [plan] } = await tx.query<PlanRow>('select * from machines_hub_plans where id = $1 and (asked_at <= $2 or $3) for update', [id, old, !hubs.open(account_id)])
          if (!plan) return 0
          await lockHubsOf(tx, plan)
          await end(tx, plan, true)
          return 1
        })
      }
      return ended
    },
  }
}
