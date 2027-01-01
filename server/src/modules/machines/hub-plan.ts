import { createHash, randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import type { Context } from 'hono'
import { z } from 'zod'
import type { HubJoinState, HubReason, HubPlan, HubPlanBefore, HubPlanComputer, HubPlanFrom, HubPlanHub, HubPlanPair, HubRefusalReason, HubReport, NetworkFacts } from '../../../../shared/index.ts'
import { isAgent } from '../../platform/agents/agentList.ts'
import { HttpError, parseId, type AccountId, type Env, type MachineId, type Queryable, type Tx } from '../../platform/index.ts'
import { isCheckId, newCheckId } from './checkIds.ts'
import { freshness } from './freshness.ts'
import { isOpen, requestOf, REPORT_WITHIN_MS, requestRows, type HubRequesting, type RequestRow } from './hub-requests.ts'
import { createHubMoves, turnedPairs, type HeldJoins, type Moves } from './hub-move.ts'
import { answerAsks, lookAgain, openAsks } from './hub-asks.ts'
import { covers, mayCost } from './hubCosts.ts'
import { closed, hubIsSetOn, NEXT_IN_ORDER, notFound, type Hubs, type JoinPlace } from './hubs.ts'
import { HUB_MOVES_FROM, HUB_REQUESTS_FROM, isBehind } from './install.ts'
import { tailscaleReason } from './network.ts'
import type { HubPress, HubPressing, HubRest, MachineRef, Part, PartContext } from './parts.ts'

const COLLECTION = 'hubPlans'
export const PLAN_DAYS = 30
const PLAN_MS = PLAN_DAYS * 24 * 60 * 60_000
const MOST_TRIES = 3
const LOST_WITHIN_MS = 5 * 60_000
const MAX_COMPUTERS = 200
const MAX_PAIRS = 50

const GOES_ON: ReadonlySet<HubPlanComputer['reason']> = new Set(['paused', 'too_old'])

const WINDOWS = /^windows\b/i
const START = new Date(0)

const isOld = ({ from_id, ended_at, asked_at }: Pick<PlanRow, 'from_id' | 'ended_at' | 'asked_at'>, now: Date): boolean => (!from_id || ended_at !== null) && now.getTime() - asked_at.getTime() >= PLAN_MS

const STAYED_OFF: ReadonlySet<HubReason | null> = new Set(['no_tailscale', 'tailscale_off', 'not_open', 'legan_unreachable', 'legan_refused', 'no_free_port', 'no_start_time', 'another_legan', 'no_systemd'])

const hubAccount = z.string().regex(/^[\w-]{1,64}$/)
const costsBody = z.object({ agent: z.string().refine(isAgent), to: hubAccount, also: z.array(hubAccount).max(50).optional(), paid: z.literal(true) })
const planBody = z.object({ plan: z.string().optional(), hub: z.string(), computers: z.array(z.string()).max(MAX_COMPUTERS), leftOut: z.array(z.string()).max(MAX_COMPUTERS).default([]), from: z.string().optional(), go: z.literal(true).optional(), accounts: z.record(hubAccount, z.object({ to: hubAccount, also: z.array(hubAccount).max(50).optional(), paid: z.literal(true).optional() })).refine(pairs => Object.keys(pairs).length <= MAX_PAIRS).optional() })
const againBody = z.object({ machine: z.string().optional() })
const OFF: ReadonlySet<HubReason | null> = new Set(['turned_off', 'is_off', 'no_answer'])

export type PlanRow = { id: string; account_id: AccountId; person: AccountId; hub_id: MachineId; asked_at: Date; press: number; on_from: number | null; request: string | null; hub_tried: string | null; tries: number; hub_off: boolean; shown: Omit<HubPlan, 'id'> | null; from_id: MachineId | null; accounts: Record<string, HubPlanPair>; turns_off: boolean; hurry: boolean; off_request: string | null; followed: boolean; back: boolean; kept: unknown; rest: HubRest | null; goes: boolean; ended_at: Date | null }
type Entry = { machine_id: MachineId; join_id: string | null; tried: string | null; again: boolean; stays_out: boolean; moved: boolean }

export type Computer = {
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
type JoinStep = HubPlanComputer & { join?: true; prepare?: true; go?: string }

const moveOpen = () => new HttpError(409, 'hub_move_open', 'Your computers are still changing over to the other hub. Wait until that has ended, or go back first.')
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

function joinStep(computer: Computer, hub: Computer, entry: Omit<Entry, 'machine_id' | 'moved'>, now: Date): JoinStep {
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

function moveStep(computer: Computer, hub: Computer, from: MachineId | null, held: HeldJoins, entry: Omit<Entry, 'machine_id' | 'moved'>, now: Date): JoinStep {
  const next = held.next?.hub_id === hub.id ? held.next : null
  if (from === null || (computer.join_hub !== from && (computer.join_hub || !next))) return joinStep(computer, hub, entry, now)
  const is = (state: HubPlanComputer['state'], reason: HubPlanComputer['reason'] = null, more: Partial<JoinStep> = {}): JoinStep => ({ machine: computer.id, state, reason, ...more })
  if (entry.stays_out) return is('left_out', 'other_hub')
  if (computer.paused) return is('blocked', 'paused')
  if (computer.last_seen_at && isBehind(computer.runner_version, HUB_MOVES_FROM)) return is('blocked', 'too_old')
  if (next?.refusal && !entry.again && (entry.tried !== null || next.refusal === 'removed_on_hub')) return is('blocked', next.refusal)
  if (next && !next.refusal) return is('joining', null, next.state === 'joined' && !next.go && !held.leaving ? { go: next.id } : {})
  const network = tailscaleOf(computer, now)
  if (network) return is(network.state, network.reason)
  const [mine, theirs] = [computer.facts?.mark, hub.facts?.mark]
  if (mine && theirs && mine !== theirs) return is('blocked', 'two_networks')
  return is('joining', null, computer.last_seen_at ? { prepare: true } : {})
}

const planWith = async (tx: Tx, machineId: MachineId): Promise<PlanRow | null> =>
  (await tx.query<PlanRow>('select p.* from machines_hub_plans p join machines_computers c on c.account_id = p.account_id and coalesce(c.owner_id, c.account_id) = p.person where c.id = $1 for update of p', [machineId])).rows[0] ?? null

const planOf = async (tx: Tx, accountId: AccountId, person: AccountId): Promise<PlanRow | null> =>
  (await tx.query<PlanRow>('select * from machines_hub_plans where account_id = $1 and person = $2 for update', [accountId, person])).rows[0] ?? null

const entriesOf = async (tx: Tx, planId: string): Promise<Entry[]> =>
  (await tx.query<Entry>('select machine_id, join_id, tried, again, stays_out, moved from machines_hub_plan_computers where plan_id = $1 order by machine_id', [planId])).rows

async function computersOf(q: Queryable, accountId: AccountId, person: AccountId): Promise<Map<MachineId, Computer>> {
  const { rows } = await q.query<Computer>(
    `select c.id, c.os, c.paused_at is not null as paused, c.last_seen_at, c.runner_version, n.facts, h.answering, h.turned, j.id as join_id, j.hub_id as join_hub, j.state as join_state,
       coalesce(j.refusal, (select one->>'refused' from jsonb_array_elements(at.report->'callers') one where one->>'join' = j.id)) as refusal,
       exists (select 1 from machines_hub_uses u where u.machine_id = c.id) as uses,
       array(select t.hub_id from machines_hub_taken_out t where t.machine_id = c.id) as taken_out
     from machines_computers c left join machines_networks n on n.machine_id = c.id left join machines_hubs h on h.machine_id = c.id
     left join machines_hub_joins j on j.caller_id = c.id and j.place = 'current' left join machines_hubs at on at.machine_id = j.hub_id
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

export function createHubPlans({ platform, records, requireReader }: PartContext, hubs: Pick<Hubs, 'open' | 'choose' | 'endJoins' | 'lock' | 'prepare' | 'letGo' | 'goBack' | 'reconcile'>, requests: Pick<HubRequesting, 'press' | 'keepOff' | 'dropKept'>, reads: Pick<Moves, 'signIns' | 'followers'>): HubPlans {
  const { db, clock, log } = platform
  const { press } = requests
  const moves = createHubMoves({ hubs, requests, clock, ...reads })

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
    hubs.lock(tx, [...new Set([...more, ...(plan ? [plan.hub_id, ...(plan.from_id ? [plan.from_id] : []), ...(await entriesOf(tx, plan.id)).map(({ machine_id }) => machine_id)] : [])])])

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

  async function wantsHub(tx: Tx, hubId: MachineId) {
    if (!await requests.dropKept(tx, hubId)) return
    const { rows: [hub] } = await tx.query<{ name: string }>('select name from machines_computers where id = $1', [hubId])
    throw new HttpError(409, 'hub_turning_off', `${hub?.name ?? 'The computer'} is turning its hub off now. Wait a moment, then try again.`)
  }

  const pressing: HubPressing = async (tx, accountId, person, computers, run) => {
    const held = await hold(tx, accountId, person, computers)
    const { result, press: pressedNow } = await run()
    if (pressedNow && 'computer' in pressedNow && pressedNow.hub) await wantsHub(tx, pressedNow.hub)
    if (!pressedNow || !held.plan) return result
    await tell(tx, held.plan, pressedNow)
    const plan = await planOf(tx, accountId, person)
    if (plan) await step(tx, plan, held.computers, null)
    return result
  }

  async function wantBack(tx: Tx, plan: PlanRow, computers: readonly MachineId[]) {
    const { rowCount } = await tx.query('delete from machines_hub_taken_out where hub_id = $1 and machine_id = any($2)', [plan.hub_id, computers])
    if (rowCount) await hubs.reconcile(tx, plan.hub_id)
    await tx.query('update machines_hub_plan_computers set tried = null, again = true, stays_out = false where plan_id = $1 and machine_id = any($2)', [plan.id, computers])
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
    const { rows } = await tx.query<{ caller_id: MachineId; place: JoinPlace }>(
      `select caller_id, place from machines_hub_joins where id = any($1) and (state <> 'joined' or place = 'next' or caller_id = $2) order by id`,
      [entries.flatMap(({ join_id }) => join_id ?? []), also],
    )
    for (const { caller_id, place } of rows) await hubs.endJoins(tx, caller_id, [place])
  }

  async function settle(tx: Tx, entries: readonly Pick<Entry, 'machine_id'>[]) {
    for (const { machine_id } of entries) {
      await hubs.endJoins(tx, machine_id, ['next'])
      await hubs.goBack(tx, machine_id)
      await hubs.endJoins(tx, machine_id, ['leaving'])
    }
  }

  async function turnAround(tx: Tx, plan: PlanRow, to: MachineId, now: Date) {
    const { rows } = await tx.query<Entry>('delete from machines_hub_plan_computers where plan_id = $1 and not moved returning machine_id', [plan.id])
    await settleNexts(tx, [...rows, ...await entriesOf(tx, plan.id)])
    await requests.dropKept(tx, to)
    await tx.query('update machines_hub_plan_computers set join_id = null, tried = null, again = false, seen_join = null where plan_id = $1', [plan.id])
    await tx.query(
      `update machines_hub_plans set hub_id = from_id, from_id = hub_id, accounts = $2, turns_off = false, hurry = true, hub_off = false, off_request = null, followed = false, back = not back, asked_at = $3, press = ${NEXT_IN_ORDER}, on_from = ${NEXT_IN_ORDER}, request = null, hub_tried = null, tries = 0 where id = $1`,
      [plan.id, JSON.stringify(turnedPairs(plan.accounts)), now],
    )
  }

  async function settleNexts(tx: Tx, entries: readonly Pick<Entry, 'machine_id'>[]) {
    for (const { machine_id } of entries) await hubs.endJoins(tx, machine_id, ['next'])
  }

  async function end(tx: Tx, plan: PlanRow, back: boolean) {
    const entries = plan.ended_at ? [] : await entriesOf(tx, plan.id)
    if (back) {
      await takeBack(tx, entries)
      await withdraw(tx, plan)
    }
    if (plan.from_id) await settle(tx, entries)
    if (!hubs.open(plan.account_id)) await forgetTakenOut(tx, [plan.account_id])
    await tx.query('delete from machines_hub_plans where id = $1', [plan.id])
    if (plan.from_id) await hubs.reconcile(tx, plan.from_id)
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

  async function afterEnd(tx: Tx, plan: PlanRow & { from_id: MachineId }, shown: HubPlanFrom, computers: ReadonlyMap<MachineId, Computer>, now: Date): Promise<HubPlanFrom> {
    const from = await moves.late(tx, plan, shown, computers.get(plan.hub_id) ?? null, [...computers.values()], now)
    return moves.later(tx, plan, from, computers.get(plan.from_id) ?? null, now)
  }

  async function step(tx: Tx, plan: PlanRow, held: ReadonlySet<MachineId>, heard: Heard | null): Promise<HubPlan | null> {
    const { account_id: accountId, person } = plan
    const now = clock.now()
    if (!hubs.open(accountId) || isOld(plan, now)) return end(tx, plan, true).then(() => null)
    const computers = await computersOf(tx, accountId, person)
    const hub = computers.get(plan.hub_id)
    if (plan.ended_at) return show(tx, plan, plan.shown && { ...plan.shown, press: plan.press, ...(plan.shown.from && plan.from_id && { from: await afterEnd(tx, { ...plan, from_id: plan.from_id }, plan.shown.from, computers, now) }) })
    if (!hub && plan.from_id && plan.turns_off && computers.has(plan.from_id)) {
      await moves.giveBack(tx, plan)
      await settle(tx, await entriesOf(tx, plan.id))
      await tx.query('update machines_hub_plan_computers set seen_join = null where plan_id = $1', [plan.id])
      await tx.query("update machines_hub_plans set hub_id = from_id, from_id = null, accounts = '{}', hurry = false, hub_off = false, off_request = null, followed = false, back = false, kept = null, rest = null, goes = false, on_from = null, request = null, hub_tried = null, tries = 0 where id = $1", [plan.id])
      const next = await planOf(tx, accountId, person)
      return next && step(tx, next, held, heard)
    }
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

    const joins = await moves.held(tx, plan)
    const next: { computer: Computer; shown: HubPlanComputer; go: string | null; leaving: string | null }[] = []
    const order = [...computers.keys()]
    for (const entry of (await entriesOf(tx, plan.id)).toSorted((a, b) => order.indexOf(a.machine_id) - order.indexOf(b.machine_id))) {
      const computer = computers.get(entry.machine_id)
      if (!computer) {
        await tx.query('delete from machines_hub_plan_computers where plan_id = $1 and machine_id = $2', [plan.id, entry.machine_id])
        continue
      }
      const facts = markOf([...factsOf(computer), ...factsOf(hub)])
      const halves = joins.get(computer.id) ?? { next: null, leaving: null }
      if (entry.tried !== null && entry.tried !== facts && (computer.refusal || (halves.next?.refusal && halves.next.refusal !== 'removed_on_hub'))) {
        entry.tried = null
        await tx.query('update machines_hub_plan_computers set tried = null where plan_id = $1 and machine_id = $2', [plan.id, computer.id])
      }
      const { join, prepare, go, ...computerNow } = moveStep(computer, hub, plan.from_id, halves, entry, now)
      next.push({ computer, shown: computerNow, go: go ?? null, leaving: halves.leaving?.id ?? null })
      if (halves.next && (computerNow.state === 'left_out' || computer.join_hub === hub.id)) await hubs.endJoins(tx, computer.id, ['next'])
      if (!(join || prepare) || hubNow.state !== 'on' || !held.has(hub.id) || !held.has(computer.id) || !online(computer, now)) continue
      const joining = await trying('hub_join', () => (prepare ? hubs.prepare : hubs.choose)(tx, accountId, person, computer.id, hub.id))
      if (joining) await tx.query('update machines_hub_plan_computers set join_id = $3, tried = $4, again = false, moved = moved or $5 where plan_id = $1 and machine_id = $2', [plan.id, computer.id, joining.id, facts, prepare === true])
    }

    const moving = plan.from_id ? await moves.onward(tx, { ...plan, from_id: plan.from_id }, { all: order, hub, isOn: hubNow.state === 'on', from: computers.get(plan.from_id) ?? null, computers: next, others: [...computers.values()].filter(one => one.join_hub === plan.from_id && !next.some(({ computer }) => computer === one)).map(({ id }) => id), now }) : null

    const shownNow = next.map(({ shown }) => shown)
    const askedAt = moving?.over ? now : plan.asked_at
    if (moving?.over) await tx.query('update machines_hub_plans set ended_at = $2, asked_at = $3 where id = $1', [plan.id, now, askedAt])
    if (!moving && hubNow.state === 'on' && shownNow.every(({ state, reason }) => state === 'joined' || (state === 'left_out' && !GOES_ON.has(reason)))) return end(tx, plan, false).then(() => null)
    const shown = { hub: hubNow, computers: shownNow, ...(moving && { from: moving.from }), press: plan.press, askedAt: askedAt.toISOString(), endsAt: plan.from_id && !moving?.over ? null : new Date(askedAt.getTime() + PLAN_MS).toISOString() }
    return show(tx, plan, shown)
  }

  async function show(tx: Tx, plan: PlanRow, shown: PlanRow['shown']): Promise<HubPlan | null> {
    if (!shown) return null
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
    pressed(accountId, person, async (tx, held, lastPlan) => {
      if (asked.plan !== undefined && lastPlan?.id === asked.plan && lastPlan.ended_at && asked.accounts && !asked.go && lastPlan.hub_id === asked.hub && lastPlan.from_id === asked.from) {
        const accounts = await moves.paired(tx, lastPlan.hub_id, asked.accounts, lastPlan.accounts, clock.now())
        await tx.query(`update machines_hub_plans set accounts = $2, press = ${NEXT_IN_ORDER} where id = $1`, [lastPlan.id, JSON.stringify(accounts)])
        const next = await planOf(tx, accountId, person)
        return next && step(tx, next, held, null)
      }
      if (asked.plan !== undefined && (lastPlan?.id !== asked.plan || lastPlan.ended_at)) throw planGone()
      if (lastPlan?.ended_at) await end(tx, lastPlan, false)
      const earlierPlan = lastPlan?.ended_at ? null : lastPlan
      const hubId = ownOf(held, asked.hub)
      const same = earlierPlan?.hub_id === hubId
      const from = asked.from === undefined ? (same ? earlierPlan.from_id : null) : ownOf(held, asked.from)
      if (from === hubId) throw new HttpError(409, 'same_hub', 'This computer is already the hub. Choose another one.')
      const earlier = earlierPlan ? await entriesOf(tx, earlierPlan.id) : []
      const joins = earlierPlan ? await moves.held(tx, earlierPlan) : new Map<MachineId, HeldJoins>()
      const changed = earlierPlan?.from_id ? await moves.changed(tx, earlierPlan) : false
      if (changed && (!same || from !== earlierPlan?.from_id)) throw moveOpen()
      const own = from && (await tx.query('select 1 from machines_hub_joins where caller_id = $1 and hub_id = $2', [hubId, from])).rowCount ? [hubId] : []
      const asks = new Set(asked.computers.map(one => ownOf(held, one)))
      const named = [...new Set([...[...asks].filter(id => id !== hubId), ...own, ...earlier.filter(one => joins.get(one.machine_id)?.leaving || (from && one.moved && one.machine_id === hubId)).map(one => one.machine_id)])]
      const leftOut = [...new Set(asked.leftOut.map(one => ownOf(held, one)))].filter(id => id !== hubId && !named.includes(id))
      const { rows: [hub] } = await tx.query<{ name: string; os: string }>('select name, os from machines_computers where id = $1', [hubId])
      if (hub && WINDOWS.test(hub.os)) throw new HttpError(409, 'windows_hub', `${hub.name} runs Windows. It can use a hub, but it can’t be one.`)
      const now = clock.now()
      const accounts = from && asked.accounts ? await moves.paired(tx, hubId, asked.accounts, (same && earlierPlan?.accounts) || {}, now) : null
      const left = earlier.filter(({ machine_id }) => !named.includes(machine_id))
      await takeBack(tx, left, hubId)
      const { rows: open } = await tx.query<{ caller_id: MachineId; place: JoinPlace }>("select caller_id, place from machines_hub_joins where caller_id = any($1) and hub_id = $2 and state <> 'joined' order by id", [leftOut, hubId])
      for (const { caller_id, place } of open) await hubs.endJoins(tx, caller_id, [place])
      if (earlierPlan && !same) {
        await takeTurnOnBack(tx, earlierPlan)
        await end(tx, earlierPlan, false)
      }
      await wantsHub(tx, hubId)
      const id = same && earlierPlan ? earlierPlan.id : newCheckId('hpl')
      if (same) await tx.query(`update machines_hub_plans set asked_at = $2, press = ${NEXT_IN_ORDER} where id = $1`, [id, now])
      else {
        const goesOff = (await requestRows(tx, hubId, START)).some(row => row.action === 'hub_off' && isOpen(requestOf(row, now)))
        await tx.query(`insert into machines_hub_plans (id, account_id, person, hub_id, asked_at, on_from) values ($1, $2, $3, $4, $5, ${goesOff ? 'null' : NEXT_IN_ORDER})`, [id, accountId, person, hubId, now])
      }
      if (from) await tx.query('update machines_hub_plans set from_id = $2, accounts = coalesce($3, accounts), turns_off = turns_off or $4, hurry = hurry and not turns_off and not $4, goes = goes or $4 where id = $1', [id, from, accounts && JSON.stringify(accounts), asked.go === true])
      if (from) await hubs.reconcile(tx, from)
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
      if (plan?.id !== planId || plan.ended_at) throw planGone()
      const one = machine === undefined ? null : ownOf(held, machine)
      const isHub = one === plan.hub_id
      const isFrom = one !== null && one === plan.from_id
      if (isFrom) await tx.query('update machines_hub_plans set off_request = null where id = $1', [plan.id])
      if (one && !isHub && !isFrom && !(await entriesOf(tx, plan.id)).some(({ machine_id }) => machine_id === one)) throw notFound()
      const isBack = plan.shown?.computers.some(({ machine: id, reason }) => id === one && (reason === 'removed' || reason === 'removed_on_hub')) ?? false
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

  const answer = (accountId: AccountId, person: AccountId, asked: string, { agent, to, also }: z.output<typeof costsBody>) =>
    pressed(accountId, person, async (tx, held, plan) => {
      const id = ownOf(held, asked)
      await hubs.lock(tx, [id])
      if (!(await openAsks(tx, id)).includes(agent)) return
      const { rows: [hub] } = await tx.query<{ report: HubReport | null }>('select report from machines_hubs where machine_id = $1', [id])
      if (!covers({ to, also }, mayCost(hub?.report?.accounts ?? [], agent, reads.followers().costs))) throw new HttpError(409, 'hub_cost_changed', 'This hub has other accounts that cost money for this work now. Read the question again, then answer it.')
      await answerAsks(tx, id, [agent])
      await hubs.reconcile(tx, id)
      if (plan?.hub_id !== id || !plan.from_id) return
      const accounts = { ...plan.accounts, [agent]: { to, ...(also && { also }), paid: { at: clock.now().toISOString() } } }
      const askedAtNow = new Date(plan.asked_at.getTime() + 1)
      await tx.query('update machines_hub_plans set accounts = $2, asked_at = $3 where id = $1', [plan.id, JSON.stringify(accounts), askedAtNow])
      await step(tx, { ...plan, accounts, asked_at: askedAtNow }, held, null)
    })

  const cancel = (accountId: AccountId, person: AccountId, id: string) =>
    pressed(accountId, person, async (tx, held, plan) => {
      if (plan?.id !== id) return
      if (plan.ended_at) return end(tx, plan, false)
      if (plan.from_id && !plan.turns_off) return
      if (!plan.from_id || !(await moves.changed(tx, plan))) {
        if (plan.from_id && plan.off_request) await requests.dropKept(tx, plan.from_id)
        await takeTurnOnBack(tx, plan)
        return end(tx, plan, true)
      }
      await turnAround(tx, plan, plan.from_id, clock.now())
      const next = await planOf(tx, accountId, person)
      if (next) await step(tx, next, held, null)
    })

  const hurry = (accountId: AccountId, person: AccountId, id: string) =>
    pressed(accountId, person, async (tx, held, plan) => {
      if (plan?.id !== id || plan.ended_at || !plan.from_id || !plan.turns_off) throw planGone()
      if (!plan.goes) throw new HttpError(409, 'hub_move_not_begun', 'The move has not begun yet. Start it first, then turn the other hub off.')
      await tx.query(`update machines_hub_plans set hurry = true, asked_at = $2, press = ${NEXT_IN_ORDER} where id = $1`, [plan.id, clock.now()])
      const next = await planOf(tx, accountId, person)
      return next && step(tx, next, held, null)
    })

  async function before(accountId: AccountId, person: AccountId, asked: string, askedFrom: string | undefined): Promise<HubPlanBefore> {
    const computers = await computersOf(db, accountId, person)
    const id = parseId('mach', asked)
    const hub = id && computers.get(id)
    const from = askedFrom === undefined ? null : parseId('mach', askedFrom)
    if (!hub || (askedFrom !== undefined && (!from || !computers.has(from)))) throw notFound()
    const now = clock.now()
    const { rows } = await db.query<Pick<Entry, 'machine_id' | 'join_id' | 'stays_out'>>('select c.machine_id, c.join_id, c.stays_out and p.hub_id = $3 as stays_out from machines_hub_plan_computers c join machines_hub_plans p on p.id = c.plan_id where p.account_id = $1 and p.person = $2', [accountId, person, hub.id])
    const known = new Map(rows.map(row => [row.machine_id, row]))
    const { press: _press, over: _over, ...hubNow } = WINDOWS.test(hub.os)
      ? { machine: hub.id, state: 'blocked' as const, reason: 'windows' as const }
      : hubStep(hub, { on_from: Number.MAX_SAFE_INTEGER, request: null, hub_tried: null, tries: 0, hub_off: false }, await requestRows(db, hub.id, START), null, now)
    const steps = [...computers.values()].filter(one => one !== hub || (from && one.join_hub === from)).map(one => {
      const { join: _join, prepare: _prepare, go: _go, ...computerNow } = moveStep(one, hub, from, { next: null, leaving: null }, { join_id: null, stays_out: false, ...known.get(one.id), tried: null, again: false }, now)
      return { computer: one, shown: computerNow }
    })
    const old = from && computers.get(from)
    return {
      hub: hubNow,
      computers: steps.map(({ shown }) => shown),
      ...(old && { from: await db.tx(tx => moves.before(tx, accountId, hub, old, steps.map(({ computer }) => computer), steps.filter(({ shown }) => shown.state !== 'left_out').map(({ computer }) => computer.id), [...computers.keys()])) }),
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
         where p.hub_id = $1 or p.from_id = $1 or exists (select 1 from machines_hub_plan_computers e where e.plan_id = p.id and e.machine_id = $1) for update of p`,
        [from.machineId, to.machineId],
      )
      if (!plan) return
      await tx.query('delete from machines_hub_plan_computers where plan_id = $1 and machine_id = $2', [plan.id, to.machineId])
      await tx.query('update machines_hub_plans set hub_id = $3, hub_off = false where id = $1 and hub_id = $2', [plan.id, from.machineId, to.machineId])
      await tx.query('update machines_hub_plans set from_id = $3 where id = $1 and from_id = $2', [plan.id, from.machineId, to.machineId])
      await tx.query('update machines_hub_plans set kept = replace(kept::text, $2, $3)::jsonb, rest = replace(rest::text, $2, $3)::jsonb where id = $1', [plan.id, from.machineId, to.machineId])
      await tx.query('update machines_hub_plan_computers set machine_id = $3, join_id = null, tried = null where plan_id = $1 and machine_id = $2', [plan.id, from.machineId, to.machineId])
      await tx.query('delete from machines_hub_plan_computers e using machines_hub_plans p where p.id = $1 and e.plan_id = p.id and e.machine_id = p.hub_id and p.from_id is null', [plan.id])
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
        return c.json(await before(accountId, person, c.req.param('id'), c.req.query('from')), 200, { 'cache-control': 'no-store' })
      })
      app.put('/hub-plan', async c => {
        const { workspace: accountId, person } = await opened(c)
        return c.json({ plan: await start(accountId, person, planBody.parse(await c.req.json())) })
      })
      app.post('/hub-plan/:id/again', async c => {
        const { workspace: accountId, person } = await opened(c)
        return c.json({ plan: await again(accountId, person, c.req.param('id'), againBody.parse(await c.req.json()).machine) })
      })
      app.post('/hub-plan/:id/now', async c => {
        const { workspace: accountId, person } = await opened(c)
        return c.json({ plan: await hurry(accountId, person, c.req.param('id')) })
      })
      app.put('/machines/:id/hub/costs', async c => {
        const { workspace: accountId, person } = await opened(c)
        await answer(accountId, person, c.req.param('id'), costsBody.parse(await c.req.json()))
        return c.body(null, 204)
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
      await lookAgain(db, hubs, { signIns: reads.signIns, newWork: (...of) => reads.followers().newWork(...of) })
      const { rows } = await db.query<Pick<PlanRow, 'id' | 'account_id' | 'asked_at' | 'from_id' | 'ended_at'>>('select id, account_id, asked_at, from_id, ended_at from machines_hub_plans')
      const now = clock.now()
      const old = new Date(now.getTime() - PLAN_MS)
      let ended = 0
      for (const row of rows) {
        const { id, account_id } = row
        if (!isOld(row, now) && hubs.open(account_id)) continue
        ended += await db.tx(async tx => {
          const { rows: [plan] } = await tx.query<PlanRow>('select * from machines_hub_plans where id = $1 and ((from_id is null or ended_at is not null) and asked_at <= $2 or $3) for update', [id, old, !hubs.open(account_id)])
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
