import type { AgentId, AiKind, HubAccount, HubPlanComputer, HubPlanFrom, HubPlanMissing, HubPlanPair, HubRefusalReason, HubReport } from '../../../../shared/index.ts'
import { AGENT_IDS, isAgent } from '../../platform/agents/agentList.ts'
import { HttpError, type AccountId, type Clock, type MachineId, type Queryable, type Tx } from '../../platform/index.ts'
import type { SignInNow } from './accounts.ts'
import { freshness } from './freshness.ts'
import type { Computer, PlanRow } from './hub-plan.ts'
import { requestOf, requestRows, type HubRequesting } from './hub-requests.ts'
import { answerAsks, keepAsks, lacksOwn, openAsks } from './hub-asks.ts'
import { alwaysCosts, covers, mayCost, serving } from './hubCosts.ts'
import type { Hubs } from './hubs.ts'
import { HUB_REQUESTS_FROM, isBehind } from './install.ts'
import type { HubFollowers, HubMove, HubNeed, HubRest } from './parts.ts'
import { sourceKey } from './sources.ts'

type Held = { id: string; caller_id: MachineId; hub_id: MachineId; state: string; go: boolean; refusal: HubRefusalReason | null }
export type HeldJoins = { next: Held | null; leaving: Held | null }
type MovePlan = PlanRow & { from_id: MachineId }
type Moving = { computer: Computer; shown: HubPlanComputer; go: string | null; leaving: string | null }
type Now = { all: readonly MachineId[]; hub: Computer; isOn: boolean; from: Computer | null; computers: readonly Moving[]; others: readonly MachineId[]; now: Date }
type Holds = { accounts: readonly HubAccount[]; guests: readonly string[] }

export type Moves = {
  hubs: Pick<Hubs, 'endJoins' | 'letGo' | 'reconcile'>
  requests: Pick<HubRequesting, 'keepOff'>
  clock: Clock
  signIns(q: Queryable, owner: AccountId, machineId: MachineId | null): Promise<SignInNow[]>
  followers(): HubFollowers
}

type Pairs = Record<string, HubPlanPair>
export type AskedPairs = Record<string, { to: string; also?: string[] | undefined; paid?: true | undefined }>

export const turnedPairs = (pairs: Pairs): Pairs => Object.fromEntries(Object.entries(pairs).filter(([old]) => !isAgent(old)).toReversed().map(([old, { to }]) => [to, { to: old, paid: null }]))

const NONE: Holds = { accounts: [], guests: [] }
const EMPTY = { accounts: {}, without: [], paid: [], unanswered: [], lost: { work: [], accounts: [] }, rest: null } satisfies Partial<HubMove>
const MOST_SHOWN = 50

const online = ({ last_seen_at }: Computer, now: Date) => freshness(last_seen_at, now).status === 'online'

async function holdsOf(q: Queryable, machineIds: readonly MachineId[]): Promise<Map<MachineId, Holds>> {
  const { rows } = await q.query<{ machine_id: MachineId; report: HubReport | null }>('select machine_id, report from machines_hubs where machine_id = any($1)', [machineIds])
  return new Map(rows.map(({ machine_id, report }) => [machine_id, { accounts: report?.accounts ?? [], guests: report?.guests?.map(({ id }) => id) ?? [] }]))
}

type Judged = Pick<HubMove, 'accounts' | 'without' | 'paid' | 'lost'> & { missing: HubPlanMissing[]; holds: { agent: AgentId; work: AiKind[] }[] }
type Asks = { pairs: Readonly<Pairs>; old: Holds; own: Holds; labels: ReadonlyMap<string, string | null>; alone: readonly AgentId[] }

function judge(needs: readonly HubNeed[], costs: HubFollowers['costs'], { pairs, old, own, labels, alone }: Asks): Judged {
  const paid = (one: HubAccount | undefined) => one !== undefined && costs(one.kind)
  const goes = (to: HubAccount, wasPaid: boolean, pair: string): HubAccount | true =>
    !paid(to) || wasPaid || (Object.hasOwn(pairs, pair) && pairs[pair]?.to === to.id && pairs[pair].paid !== null) || to

  const ofAccount = (id: string): HubAccount | true | null => {
    const was = old.accounts.find(one => one.id === id)
    const to = own.accounts.find(one => Object.hasOwn(pairs, id) && one.id === pairs[id]?.to && one.on && (!was || one.form === was.form))
    return to ? goes(to, paid(was), id) : null
  }
  const wasPaid = (agent: AgentId) => alwaysCosts(old.accounts, agent, costs)
  const ofWork = (agent: AgentId, before: boolean): HubAccount | true | null => {
    const could = mayCost(own.accounts, agent, costs)
    const [to] = could
    if (!to) return serving(own.accounts, agent).length ? true : null
    const yes = Object.hasOwn(pairs, agent) ? pairs[agent] : undefined
    return before || (yes?.paid && covers(yes, could)) ? true : to
  }

  const also = (agent: AgentId): Pick<HubPlanMissing, 'also'> => {
    const others = mayCost(own.accounts, agent, costs).slice(1)
    return others.length ? { also: others.map(({ id, label }) => ({ account: id, label })) } : {}
  }

  const missing = new Map<string, HubPlanMissing>()
  const holding: Judged['holds'] = []
  const add = (one: Omit<HubPlanMissing, 'by'>, by: HubPlanMissing['by'][number], signIn: string | null = null) => {
    const key = JSON.stringify([one.agent, one.account, one.reason, one.to?.account, signIn])
    const found = missing.get(key)
    if (found) found.by = [...new Set([...found.by, by])].toSorted()
    else missing.set(key, { ...one, by: [by] })
  }
  const lost: Judged['lost'] & { work: { agent: AgentId; paid: boolean }[]; accounts: string[] } = { work: [], accounts: [] }
  for (const { by, agent, account, signIn, kept = false, paid: before, work = [] } of needs) {
    if (signIn !== undefined) {
      add({ agent, kind: 'subscription', reason: 'absent', account: null, label: labels.get(signIn) ?? null, pair: null, to: null }, by, signIn)
      continue
    }
    const holds = kept ? own : old
    const was = account === null ? null : holds.accounts.find(({ id }) => id === account)
    const found = account === null ? ofWork(agent, before ?? (!kept && wasPaid(agent))) : kept ? (was ? true : null) : ofAccount(account)
    if (found === true || (by === 'new' && !found)) continue
    const open = by === 'new' && alone.includes(agent) ? work : []
    if (by === 'new') holding.push({ agent, work: open })
    if (by === 'new' && !open.length) continue
    if (kept && account !== null) lost.accounts.push(account)
    if (kept && account === null) lost.work.push({ agent, paid: !!before })
    const worked = kept || (account === null ? serving(old.accounts, agent).length > 0 : !!was?.on)
    if (!found && !worked) continue
    const pair = kept && !found ? null : account ?? (found ? agent : null)
    add({ agent, kind: 'account', reason: found ? 'costs' : 'absent', account, label: was?.label ?? null, pair, to: found && { account: found.id, label: found.label }, ...(found && account === null && also(agent)) }, by)
  }
  return {
    accounts: Object.fromEntries(Object.entries(pairs).filter(([id]) => !isAgent(id) && ofAccount(id) === true)),
    without: AGENT_IDS.filter(agent => ofWork(agent, wasPaid(agent)) !== true),
    paid: AGENT_IDS.filter(wasPaid),
    lost,
    holds: holding,
    missing: [...missing.values()].toSorted((a, b) => AGENT_IDS.indexOf(a.agent) - AGENT_IDS.indexOf(b.agent) || (a.account ?? '').localeCompare(b.account ?? '')),
  }
}

async function held(q: Queryable, { id }: Pick<PlanRow, 'id'>): Promise<Map<MachineId, HeldJoins>> {
  const { rows } = await q.query<Held & { place: 'next' | 'leaving' }>(
    `select j.id, j.caller_id, j.hub_id, j.place, j.state, j.go,
       coalesce(j.refusal, (select one->>'refused' from jsonb_array_elements(at.report->'callers') one where one->>'join' = j.id)) as refusal
     from machines_hub_joins j join machines_hub_plan_computers e on e.machine_id = j.caller_id left join machines_hubs at on at.machine_id = j.hub_id
     where e.plan_id = $1 and j.place in ('next', 'leaving')`,
    [id],
  )
  const joins = new Map<MachineId, HeldJoins>()
  for (const { place, ...join } of rows) joins.set(join.caller_id, { next: null, leaving: null, ...joins.get(join.caller_id), [place]: join })
  return joins
}

async function changed(q: Queryable, { id, hub_id, followed }: PlanRow): Promise<boolean> {
  if (followed) return true
  const { rowCount } = await q.query(
    `select 1 from machines_hub_plan_computers e join machines_hub_joins j on j.caller_id = e.machine_id
     where e.plan_id = $1 and e.moved and (j.place = 'leaving' or j.place = 'current' and j.hub_id = $2) limit 1`,
    [id, hub_id],
  )
  return rowCount > 0
}

async function stateOf(tx: Tx, plan: MovePlan, from: Computer | null, request: string | null, now: Date): Promise<Pick<HubPlanFrom, 'state' | 'reason'> & { offIsOver: boolean }> {
  if (!from) return { state: 'off', reason: null, offIsOver: true }
  const isOn = from.answering ? 'on' : 'off'
  if (!request) return { state: isOn, reason: null, offIsOver: false }
  const row = (await requestRows(tx, plan.from_id, new Date(0))).find(({ id }) => id === request)
  if (!row) return { state: isOn, reason: null, offIsOver: true }
  const { state, reason } = requestOf(row, now)
  const again = from.answering && row.answered_at && (reason || (from.turned !== null && row.answered !== null && from.turned > row.answered))
  if (state === 'done') return { state: again ? 'on' : 'off', reason, offIsOver: true }
  if (!online(from, now)) return { state: 'waits', reason: null, offIsOver: true }
  if (state === 'failed' && reason !== 'busy') return { state: 'blocked', reason, offIsOver: false }
  if (isBehind(from.runner_version, HUB_REQUESTS_FROM)) return { state: 'blocked', reason: 'too_old', offIsOver: false }
  return { state: 'turning_off', reason: null, offIsOver: false }
}

const keepRest = (tx: Tx, { id }: PlanRow, rest: HubRest | null) =>
  tx.query('update machines_hub_plans set rest = $2 where id = $1 and rest is distinct from $2', [id, rest && JSON.stringify(rest)])

async function later(tx: Tx, plan: MovePlan, shown: HubPlanFrom, from: Computer | null, now: Date): Promise<HubPlanFrom> {
  const { offIsOver: _, ...state } = await stateOf(tx, plan, from, plan.off_request, now)
  return { ...shown, ...state }
}

export function createHubMoves({ hubs, requests, clock, signIns, followers }: Moves) {
  async function signedIn(q: Queryable, owner: AccountId, from: MachineId, to: MachineId, computers: readonly MachineId[], moving: readonly MachineId[]): Promise<{ both: string[]; only: Map<string, string | null>; any: boolean; alone: AgentId[] }> {
    const listed = await signIns(q, owner, null)
    const all = listed.filter(one => one.on && !one.refusal)
    const on = (machineId: MachineId) => all.filter(({ machine }) => machine === machineId).map(sourceKey)
    const [old, own] = [on(from), on(to)]
    const elsewhere = new Set(all.filter(({ machine }) => machine !== from && computers.includes(machine)).map(sourceKey))
    return { both: own.filter(source => old.includes(source)), only: new Map(all.filter(one => one.machine === from && !elsewhere.has(sourceKey(one))).map(one => [sourceKey(one), one.label])), any: own.length > 0, alone: AGENT_IDS.filter(agent => lacksOwn(moving, agent, listed)) }
  }

  const jobsOf = async (q: Queryable, move: Pick<HubMove, 'accountId' | 'from'>, old: Holds) => {
    const { rows } = await q.query<{ machine: MachineId; mark: string }>('select machine_id as machine, mark from machines_hub_uses where mark = any($1) order by machine_id, mark', [old.guests])
    const jobs = await followers().jobs(q, move, rows)
    const own = jobs.filter(({ machine }) => machine !== null)
    return { all: jobs, own, shown: { jobs: own.slice(0, MOST_SHOWN).map(({ id }) => id), teammates: jobs.length - own.length } }
  }

  type Following = Pick<Now, 'all' | 'hub'> & { moving: readonly MachineId[]; waiting: readonly MachineId[]; rest?: unknown }

  async function follow(tx: Tx, plan: MovePlan, { all, hub, moving, waiting, rest = null }: Following, may: (lacks: readonly HubPlanMissing[], own: Holds, signs: { any: boolean }) => Promise<boolean>) {
    const holds = await holdsOf(tx, [hub.id, plan.from_id])
    const [own, old] = [holds.get(hub.id) ?? NONE, holds.get(plan.from_id) ?? NONE]
    const signs = await signedIn(tx, plan.account_id, plan.from_id, hub.id, all, moving)
    const base: HubMove = { ...EMPTY, accountId: plan.account_id, plan: plan.id, from: plan.from_id, to: hub.id, back: plan.back, kept: plan.kept, rest, waiting, alike: signs.both, only: [...signs.only.keys()], unanswered: await openAsks(tx, plan.from_id) }
    const { missing, holds: open, ...judged } = judge(await followers().needs(tx, base), followers().costs, { pairs: plan.accounts, old, own, labels: signs.only, alone: signs.alone })
    const lacks = missing.filter(({ kind }) => kind === 'account')
    const { costs } = followers()
    const said = await answerAsks(tx, hub.id, AGENT_IDS.filter(agent => { const yes = plan.accounts[agent]; return yes?.paid && covers(yes, mayCost(own.accounts, agent, costs)) }))
    const begun = plan.goes && (plan.hurry || !!plan.ended_at || await changed(tx, plan))
    const kept = begun && await keepAsks(tx, { plan: plan.id, hub: hub.id, accountId: plan.account_id, asks: open, now: clock.now() })
    if (said || kept) await hubs.reconcile(tx, hub.id)
    const done = await may(lacks, own, signs) ? await followers().follow(tx, { ...base, ...judged }) : null
    if (done) await tx.query('update machines_hub_plans set followed = true, kept = $2 where id = $1', [plan.id, JSON.stringify(done.kept)])
    return { old, base, missing, lacks, followed: done?.done ?? false }
  }

  async function onward(tx: Tx, plan: MovePlan, { all, hub, isOn, from, computers, others, now }: Now): Promise<{ from: HubPlanFrom; over: boolean }> {
    const stays = computers.filter(({ computer, shown }) => shown.state !== 'joined' && (shown.state !== 'left_out' || (!plan.hurry && computer.join_hub === plan.from_id)))
    let ready = false
    const { old, base, missing, lacks, followed } = await follow(tx, plan, { all, hub, moving: computers.filter(({ shown }) => shown.state !== 'left_out').map(({ computer }) => computer.id), waiting: [...stays.map(({ computer }) => computer.id), ...others] }, async (lacking, own, signs) => {
      ready = plan.goes && isOn && (plan.hurry || signs.any || own.accounts.some(({ on }) => on))
      const over = ready && (plan.hurry || !lacking.length)
      if (over) for (const { computer, go } of computers) if (go) await hubs.letGo(tx, computer.id, go)
      return over && (!stays.length || computers.some(({ shown }) => shown.state === 'joined'))
    })

    const jobs = await jobsOf(tx, base, old)
    let leaving = 0
    for (const { computer, leaving: join } of computers) {
      if (!join) continue
      if (jobs.own.some(({ machine }) => machine === computer.id)) leaving++
      else await hubs.endJoins(tx, computer.id, ['leaving'])
    }

    const settled = !stays.length && !leaving
    const nobodyWaits = plan.hurry ? !stays.some(({ computer, shown }) => shown.state === 'joining' && online(computer, now)) : settled && followed && !lacks.length && !jobs.all.length
    const turnsOff = plan.turns_off && ready && nobodyWaits && from !== null
    const request = plan.off_request ?? (turnsOff ? await requests.keepOff(tx, plan.account_id, plan.from_id) : null)
    if (request !== plan.off_request) await tx.query('update machines_hub_plans set off_request = $2 where id = $1', [plan.id, request])
    const { offIsOver, ...state } = await stateOf(tx, plan, from, request, now)
    const waitsForSignIn = !plan.hurry && missing.length > lacks.length && from !== null && !online(from, now)
    const over = ready && settled && followed && !waitsForSignIn && (offIsOver || !plan.turns_off)
    if (over) await keepRest(tx, plan, { computers: [...computers.filter(({ computer }) => computer.join_hub === plan.from_id).map(({ computer }) => computer.id), ...others], runs: await followers().rest(tx, base) })
    return {
      from: { machine: plan.from_id, ...state, go: plan.goes, endedAt: over ? now.toISOString() : null, stays: !plan.turns_off, accounts: plan.accounts, missing, ...jobs.shown },
      over,
    }
  }

  async function late(tx: Tx, plan: MovePlan, shown: HubPlanFrom, hub: Computer | null, computers: readonly Computer[], now: Date): Promise<HubPlanFrom> {
    const there = computers.filter(one => one.join_hub === plan.from_id).map(({ id }) => id)
    const all = computers.map(({ id }) => id)
    const moving = computers.filter(one => one.join_hub === plan.hub_id && plan.shown?.computers.some(({ machine, state }) => machine === one.id && state === 'joined')).map(({ id }) => id)
    const usedAgain = async () => {
      await keepRest(tx, plan, null)
      const { missing } = hub ? await follow(tx, plan, { all, hub, moving, waiting: there }, async () => false) : { missing: [] }
      return { ...shown, accounts: plan.accounts, missing: missing.filter(({ by }) => by.includes('new')).map((one): HubPlanMissing => ({ ...one, by: ['new'] })) }
    }
    const last = plan.rest
    if (!last || there.some(id => !last.computers.includes(id))) return usedAgain()
    if (!hub?.answering || hub.paused || !online(hub, now) || !computers.some(one => one.join_hub === hub.id)) return shown
    const { only } = await signedIn(tx, plan.account_id, plan.from_id, hub.id, all, moving)
    const left = { accountId: plan.account_id, from: plan.from_id, only: [...only.keys()] }
    const runs = await followers().rest(tx, { ...left, rest: last.runs })
    if (runs === null) return usedAgain()
    const { missing } = await follow(tx, plan, { all, hub, moving, waiting: there, rest: runs }, async () => true)
    await keepRest(tx, plan, { computers: there, runs: await followers().rest(tx, { ...left, rest: runs }) })
    return { ...shown, accounts: plan.accounts, missing }
  }

  async function giveBack(tx: Tx, plan: PlanRow) {
    if (!plan.from_id || !plan.followed) return
    const holds = await holdsOf(tx, [plan.from_id, plan.hub_id])
    const asks: Asks = { pairs: turnedPairs(plan.accounts), old: holds.get(plan.hub_id) ?? NONE, own: holds.get(plan.from_id) ?? NONE, labels: new Map(), alone: [] }
    const base: HubMove = { ...EMPTY, accountId: plan.account_id, plan: plan.id, from: plan.hub_id, to: plan.from_id, back: true, kept: plan.kept, waiting: [], alike: [], only: [] }
    const { missing: _missing, holds: _holds, ...judged } = judge(await followers().needs(tx, base), followers().costs, asks)
    await followers().follow(tx, { ...base, ...judged })
  }

  async function before(q: Tx, accountId: AccountId, hub: Computer, from: Computer, computers: readonly Computer[], moving: readonly MachineId[], all: readonly MachineId[]): Promise<HubPlanFrom> {
    const holds = await holdsOf(q, [hub.id, from.id])
    const old = holds.get(from.id) ?? NONE
    const signs = await signedIn(q, accountId, from.id, hub.id, all, moving)
    const move: HubMove = { ...EMPTY, accountId, plan: '', from: from.id, to: hub.id, back: false, kept: null, waiting: computers.map(({ id }) => id), alike: [], only: [...signs.only.keys()], unanswered: await openAsks(q, from.id) }
    const { missing } = judge(await followers().needs(q, move), followers().costs, { pairs: {}, old, own: holds.get(hub.id) ?? NONE, labels: signs.only, alone: signs.alone })
    return { machine: from.id, state: !online(from, clock.now()) ? 'waits' : from.answering ? 'on' : 'off', reason: null, go: false, endedAt: null, stays: false, accounts: {}, missing, ...(await jobsOf(q, move, old)).shown }
  }

  async function paired(q: Queryable, hub: MachineId, asked: AskedPairs, earlier: Pairs, now: Date): Promise<Pairs> {
    const own = (await holdsOf(q, [hub])).get(hub) ?? NONE
    return Object.fromEntries(Object.entries(asked).map(([old, { to, also, paid }]) => {
      const was = Object.hasOwn(earlier, old) ? earlier[old] : undefined
      if (was?.to === to && !paid) return [old, was]
      const yes = (was?.to === to && was.paid) || (paid ? { at: now.toISOString() } : null)
      const account = own.accounts.find(({ id }) => id === to)
      if (!yes && followers().costs(account?.kind ?? null)) throw new HttpError(409, 'hub_pair_costs', `Work with ${account ? `“${account.label}”` : 'this account'} costs money. Say yes to that first.`)
      return [old, { to, ...(also && { also }), paid: yes }]
    }))
  }

  return { held, changed, paired, onward, later, late, giveBack, before }
}
