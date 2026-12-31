import type { AgentId, HubReport, HubServes, HubSource, SourcePlace, SourceState } from '../../../../shared/index.ts'
import { AGENT_IDS, AGENTS, can } from '../../platform/agents/agentList.ts'
import { parseId, type AccountId, type Clock, type MachineId, type Queryable, type Tx } from '../../platform/index.ts'
import { ASKED_OF } from './hub-asks.ts'
import { FORM_OF } from './hubCosts.ts'
import { usesOf, type UseRow } from './hub-uses.ts'
import { HUB_ACCOUNT_FROM, HUB_AGENT_FROM, HUB_GUESTS_FROM, HUB_JOBS_FROM, isBehind, LATEST_RUNNER_VERSION } from './install.ts'
import { HUB_KEY, hubIn } from './names.ts'
import { commandAt, placeState, uncheckedAt } from './sources.ts'
import { sameOwner, type Computer } from './store.ts'

export { hubIn }

const THROUGH_A_HUB = AGENT_IDS.filter(agent => can(agent, 'hub'))
function runsOn(serves: readonly HubServes[], agent: AgentId): HubServes['kind'] | null {
  const kinds = serves.filter(({ form }) => form === FORM_OF[AGENTS[agent].protocol]).map(({ kind }) => kind)
  return kinds.length ? (kinds.every(kind => kind === 'local') ? 'local' : 'key') : null
}

const hubKey = (agent: AgentId, hub: string): HubSource => `${agent}/hub/${hub}`

export const isHubKey = (key: string | null | undefined): key is HubSource => HUB_KEY.test(key ?? '')

function isGuestKey(key: string | null): boolean {
  const hub = hubIn(key ?? '')
  return hub !== null && parseId('mach', hub) === null
}

export type JoinedHub = { id: string; caller: string; hub: string; name: string; answering: boolean; report: HubReport; asks?: readonly string[] }

const SOMEBODY = 'another person'
const labelOf = ({ name }: Pick<UseRow, 'name'>) => `${name ?? SOMEBODY}’s hub`

type Reach = { caller: string; hub: string; name: string; label: string; on: boolean; serves: readonly HubServes[]; guest?: true; limited?: boolean; asks?: readonly string[] | undefined }

const throughJoins = (joins: readonly JoinedHub[], computers: readonly Computer[]): Reach[] => joins.map(({ caller, hub, name, answering, report, asks }) => ({
  caller, hub, name, asks, label: `the hub on ${name}`,
  on: answering && computers.some(c => c.id === hub && c.status === 'online'),
  serves: report.accounts.filter(account => account.on),
}))

const throughUses = (uses: readonly UseRow[]): Reach[] => uses.filter(({ state }) => state !== 'refused').map(use => ({
  caller: use.machine_id, hub: use.mark, name: use.name ?? SOMEBODY, label: labelOf(use), on: use.state === 'answers', serves: use.forms, guest: true, limited: !!use.limited,
}))

function needs({ guest }: Pick<Reach, 'guest'>, agent: AgentId): string {
  const [any, own] = [guest ? HUB_GUESTS_FROM : HUB_JOBS_FROM, HUB_AGENT_FROM[agent]]
  return own && isBehind(any, own) ? own : any
}

function hubState(computer: Computer, agent: AgentId, { on, guest, limited }: Reach): SourceState {
  const state = placeState(computer, { agent }, null)
  if (state !== 'ready' && state !== 'signed_out') return state
  if (isBehind(computer.runnerVersion ?? null, needs({ guest }, agent))) return 'runner_outdated'
  return !on ? 'hub_off' : limited ? 'hub_limit' : 'ready'
}

export function placesOf(joins: readonly JoinedHub[], computers: readonly Computer[], latest: string = LATEST_RUNNER_VERSION, uses: readonly UseRow[] = []): SourcePlace[] {
  const reaches = [...throughJoins(joins, computers), ...throughUses(uses.filter(use => !joins.some(({ caller }) => caller === use.machine_id)))]
  const knows = (reach: Reach, agent: AgentId, version: string | null) => [latest, version].some(one => !isBehind(one, needs(reach, agent)))
  return computers.filter(({ os }) => !/windows/i.test(os)).flatMap(computer => reaches.filter(reach => reach.caller === computer.id).flatMap(reach =>
    THROUGH_A_HUB.flatMap((agent): SourcePlace[] => {
      const hubRuns = runsOn(reach.serves, agent)
      if (!hubRuns || !knows(reach, agent, computer.runnerVersion ?? null)) return []
      const { hub, name, label, guest } = reach
      const source = hubKey(agent, hub)
      const state = hubState(computer, agent, reach)
      const old = state === 'agent_outdated' && { version: computer.agents.find(a => a.id === agent)?.version ?? null }
      return [{ source, own: source, agent, label, machine: computer.id, machineName: computer.name, owner: computer.owner, state, on: true, ...old, ...uncheckedAt(computer, agent), ...commandAt(computer), shares: false, hub: name, hubRuns, ...(guest && { guest }), ...(reach.asks?.includes(agent) && hubRuns !== 'local' && { asks: true }) }]
    })))
}

const old = (version: string | null | undefined) => isBehind(version ?? null, HUB_ACCOUNT_FROM)

export function accountPlaces(joins: readonly JoinedHub[], computers: readonly Computer[], latest: string = LATEST_RUNNER_VERSION): SourcePlace[] {
  return computers.filter(({ os }) => !/windows/i.test(os)).flatMap(computer => joins.filter(({ caller, report }) => caller === computer.id && (!old(latest) || (!old(computer.runnerVersion) && !old(report.version)))).flatMap(join => {
    const [reach] = throughJoins([join], computers)
    const holder = computers.find(({ id }) => id === join.hub)
    return !reach ? [] : THROUGH_A_HUB.flatMap(agent => join.report.accounts.filter(({ form }) => form === FORM_OF[AGENTS[agent].protocol]).map(({ id, label, kind, on }): SourcePlace => {
      const source = hubKey(agent, join.hub)
      const through = hubState(computer, agent, reach)
      const behind = through === 'ready' && old(join.report.version) && holder
      const state = through !== 'ready' ? through : behind || old(computer.runnerVersion) ? 'runner_outdated' : on ? 'ready' : 'source_off'
      const { name } = behind || (state === 'source_off' && holder) || computer
      return { source, own: source, account: id, agent, label, machine: computer.id, machineName: name, owner: computer.owner, state, on, ...uncheckedAt(computer, agent), ...commandAt(behind || computer), shares: false, hub: join.name, custom: { kind, model: null } }
    }))
  }))
}

async function joinsOf(q: Queryable, accountId: AccountId, callers: readonly string[] | null, lock: '' | 'for share of j'): Promise<JoinedHub[]> {
  const { rows } = await q.query<Omit<JoinedHub, 'report'> & { report: HubReport | null }>(
    `select j.id, j.caller_id as caller, j.hub_id as hub, c.name, h.answering, h.report,
       ${ASKED_OF} as asks
     from machines_hub_joins j join machines_computers c on c.id = j.hub_id join machines_computers own on own.id = j.caller_id and ${sameOwner('own', 'c')} join machines_hubs h on h.machine_id = j.hub_id
     where j.account_id = $1 and coalesce(own.owner_id, own.account_id) = $1 and j.state = 'joined' and j.place = 'current' and ($2::text[] is null or j.caller_id = any($2)) order by j.id ${lock}`,
    [accountId, callers],
  )
  return rows.flatMap(({ report, ...join }) => (report && !report.callers.some(({ join: id, refused }) => id === join.id && refused) ? [{ ...join, report }] : []))
}

export type HeldHub = { join: string; name: string; hub: string; guest?: true }

type HubState = { left: ReadonlyMap<string, string>; guests: (source: string | null) => boolean; ended: (source: string | null) => boolean }

export type OthersHubs = HubState & { forComputers(ids: ReadonlySet<string>): HubState }

function stateOf(uses: readonly UseRow[]): HubState {
  const used = new Set(uses.filter(({ state }) => state !== 'refused').map(({ mark }) => mark))
  return {
    left: new Map(uses.filter(({ mark }) => !used.has(mark)).flatMap(use => THROUGH_A_HUB.map(agent => [hubKey(agent, use.mark), labelOf(use)] as const))),
    guests: isGuestKey,
    ended: source => source !== null && isGuestKey(source) && !used.has(hubIn(source) ?? ''),
  }
}

export type HubPlaces = {
  open(accountId: AccountId): boolean
  places(q: Queryable, accountId: AccountId, computers: readonly Computer[], uses?: readonly UseRow[]): Promise<SourcePlace[]>
  all(q: Queryable, accountId: AccountId, computers: readonly Computer[], uses?: readonly UseRow[]): Promise<{ places: SourcePlace[]; accounts: SourcePlace[] }>
  others(q: Queryable, accountId: AccountId): Promise<{ state: OthersHubs; uses: readonly UseRow[] }>
  hold(tx: Tx, accountId: AccountId, machineId: MachineId): Promise<HeldHub | null>
  holdAll(tx: Tx, accountId: AccountId, callers: readonly string[] | null): Promise<void>
}

const limitedAt = (now: Date) => (use: UseRow): UseRow => ({ ...use, limited: use.limited && Date.parse(use.limited.until) > now.getTime() ? use.limited : null })

export function createHubPlaces(open: (accountId: AccountId) => boolean, clock: Clock): HubPlaces {
  const both: HubPlaces['all'] = async (q, accountId, computers, uses) => {
    if (!open(accountId)) return { places: [], accounts: [] }
    const joins = await joinsOf(q, accountId, null, '')
    return { places: placesOf(joins, computers, LATEST_RUNNER_VERSION, (uses ?? await usesOf(q, accountId, null, '')).map(limitedAt(clock.now()))), accounts: accountPlaces(joins, computers) }
  }
  return {
    open,
    all: both,
    places: async (...asked) => (await both(...asked)).places,
    async others(q, accountId) {
      if (!open(accountId)) {
        const closed = { left: new Map<string, string>(), guests: isGuestKey, ended: () => false }
        return { uses: [], state: { ...closed, forComputers: () => closed } }
      }
      const uses = await usesOf(q, accountId, null, '')
      const all = stateOf(uses)
      return { uses, state: { ...all, forComputers: ids => stateOf(uses.filter(use => ids.has(use.machine_id))) } }
    },
    async hold(tx, accountId, machineId) {
      if (!open(accountId)) return null
      const [join] = await joinsOf(tx, accountId, [machineId], 'for share of j')
      if (join) return { join: join.id, name: join.name, hub: join.hub }
      const [use] = await usesOf(tx, accountId, [machineId], 'for share')
      return use && use.state !== 'refused' ? { join: use.mark, name: use.name ?? SOMEBODY, hub: use.mark, guest: true } : null
    },
    async holdAll(tx, accountId, callers) {
      if (!open(accountId)) return
      await joinsOf(tx, accountId, callers, 'for share of j')
      await usesOf(tx, accountId, callers, 'for share')
    },
  }
}
