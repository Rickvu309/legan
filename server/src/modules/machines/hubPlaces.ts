import type { AgentId, HubForm, HubReport, HubSource, SourcePlace, SourceState } from '../../../../shared/index.ts'
import { parseId, type AccountId, type Clock, type MachineId, type Queryable, type Tx } from '../../platform/index.ts'
import { usesOf, usesOfEach, type UseRow } from './hub-uses.ts'
import { HUB_GUESTS_FROM, HUB_JOBS_FROM, isBehind, LATEST_RUNNER_VERSION } from './install.ts'
import { placeState } from './sources.ts'
import type { Computer } from './store.ts'

const FORM_OF: Record<AgentId, HubForm> = { claude: 'anthropic', codex: 'responses' }
const THROUGH_A_HUB: readonly AgentId[] = ['claude']

const HUB_KEY = /^(claude|codex)\/hub\/(.+)$/
const hubKey = (agent: AgentId, hub: string): HubSource => `${agent}/hub/${hub}`

export const isHubKey = (key: string | null | undefined): key is HubSource => HUB_KEY.test(key ?? '')
export const hubIn = (key: string): string | null => HUB_KEY.exec(key)?.[2] ?? null

function isGuestKey(key: string | null): boolean {
  const hub = hubIn(key ?? '')
  return hub !== null && parseId('mach', hub) === null
}

export type JoinedHub = { id: string; caller: string; hub: string; name: string; answering: boolean; report: HubReport }

const SOMEBODY = 'another person'
const labelOf = ({ name }: Pick<UseRow, 'name'>) => `${name ?? SOMEBODY}’s hub`

type Reach = { caller: string; hub: string; name: string; label: string; on: boolean; forms: readonly string[]; guest?: true; limited?: boolean }

const throughJoins = (joins: readonly JoinedHub[], computers: readonly Computer[]): Reach[] => joins.map(({ caller, hub, name, answering, report }) => ({
  caller, hub, name, label: `the hub on ${name}`,
  on: answering && computers.some(c => c.id === hub && c.status === 'online'),
  forms: report.accounts.filter(account => account.on).map(account => account.form),
}))

const throughUses = (uses: readonly UseRow[]): Reach[] => uses.filter(({ state }) => state !== 'refused').map(use => ({
  caller: use.machine_id, hub: use.mark, name: use.name ?? SOMEBODY, label: labelOf(use), on: use.state === 'answers', forms: use.forms.map(({ form }) => form), guest: true, limited: !!use.limited,
}))

const needs = ({ guest }: Pick<Reach, 'guest'>): string => (guest ? HUB_GUESTS_FROM : HUB_JOBS_FROM)

function hubState(computer: Computer, agent: AgentId, { on, guest, limited }: Reach): SourceState {
  const state = placeState(computer, { agent }, null)
  if (state !== 'ready' && state !== 'signed_out') return state
  if (isBehind(computer.runnerVersion ?? null, needs({ guest }))) return 'runner_outdated'
  return !on ? 'hub_off' : limited ? 'hub_limit' : 'ready'
}

export function placesOf(joins: readonly JoinedHub[], computers: readonly Computer[], latest: string = LATEST_RUNNER_VERSION, uses: readonly UseRow[] = []): SourcePlace[] {
  const reaches = [...throughJoins(joins, computers), ...throughUses(uses.filter(use => !joins.some(({ caller }) => caller === use.machine_id)))]
  const knows = (reach: Reach, version: string | null) => [latest, version].some(one => !isBehind(one, needs(reach)))
  return computers.filter(({ os }) => !/windows/i.test(os)).flatMap(computer => reaches.filter(reach => reach.caller === computer.id && knows(reach, computer.runnerVersion ?? null)).flatMap(reach =>
    THROUGH_A_HUB.filter(agent => reach.forms.includes(FORM_OF[agent])).map((agent): SourcePlace => {
      const { hub, name, label, guest } = reach
      const source = hubKey(agent, hub)
      const state = hubState(computer, agent, reach)
      const old = state === 'agent_outdated' && { version: computer.agents.find(a => a.id === agent)?.version ?? null }
      return { source, own: source, agent, label, machine: computer.id, machineName: computer.name, owner: computer.owner, state, on: true, ...old, shares: false, hub: name, ...(guest && { guest }) }
    })))
}

async function joinsOf(q: Queryable, accountId: AccountId, caller: MachineId | null, lock: '' | 'for share of j'): Promise<JoinedHub[]> {
  const { rows } = await q.query<JoinRow>(
    `select j.id, j.caller_id as caller, j.hub_id as hub, c.name, h.answering, h.report
     from machines_hub_joins j join machines_computers c on c.id = j.hub_id join machines_hubs h on h.machine_id = j.hub_id
     where j.account_id = $1 and j.state = 'joined' and ($2::text is null or j.caller_id = $2) order by j.id ${lock}`,
    [accountId, caller],
  )
  return rows.flatMap(joined)
}

type JoinRow = Omit<JoinedHub, 'report'> & { report: HubReport | null }

const joined = ({ report, ...join }: JoinRow): JoinedHub[] => (report && !report.callers.some(({ join: id, refused }) => id === join.id && refused) ? [{ ...join, report }] : [])

async function joinsOfEach(q: Queryable, accountIds: readonly AccountId[]): Promise<Map<AccountId, JoinedHub[]>> {
  const { rows } = await q.query<JoinRow & { account_id: AccountId }>(
    `select j.account_id, j.id, j.caller_id as caller, j.hub_id as hub, c.name, h.answering, h.report
     from machines_hub_joins j join machines_computers c on c.id = j.hub_id join machines_hubs h on h.machine_id = j.hub_id
     where j.account_id = any($1) and j.state = 'joined' order by j.id`,
    [accountIds],
  )
  const listed = new Map<AccountId, JoinedHub[]>()
  for (const { account_id: accountId, ...join } of rows) listed.set(accountId, [...listed.get(accountId) ?? [], ...joined(join)])
  return listed
}

const NO_OTHERS: OthersHubs = { left: new Map(), guests: isGuestKey, ended: () => false }

function othersOf(uses: readonly UseRow[]): OthersHubs {
  const used = new Set(uses.filter(({ state }) => state !== 'refused').map(({ mark }) => mark))
  return {
    left: new Map(uses.filter(({ mark }) => !used.has(mark)).flatMap(use => THROUGH_A_HUB.map(agent => [hubKey(agent, use.mark), labelOf(use)] as const))),
    guests: isGuestKey,
    ended: source => source !== null && isGuestKey(source) && !used.has(hubIn(source) ?? ''),
  }
}

export type HeldHub = { join: string; name: string; hub: string; guest?: true }

export type OthersHubs = { left: ReadonlyMap<string, string>; guests: (source: string | null) => boolean; ended: (source: string | null) => boolean }

export type HubPlaces = {
  open(accountId: AccountId): boolean
  places(q: Queryable, accountId: AccountId, computers: readonly Computer[]): Promise<SourcePlace[]>
  others(q: Queryable, accountId: AccountId): Promise<OthersHubs>
  each(q: Queryable, accountIds: readonly AccountId[]): Promise<(accountId: AccountId, computers: readonly Computer[]) => { places: SourcePlace[]; others: OthersHubs }>
  hold(tx: Tx, accountId: AccountId, machineId: MachineId): Promise<HeldHub | null>
  holdAll(tx: Tx, accountId: AccountId): Promise<void>
}

const limitedAt = (now: Date) => (use: UseRow): UseRow => ({ ...use, limited: use.limited && Date.parse(use.limited.until) > now.getTime() ? use.limited : null })

export const createHubPlaces = (open: (accountId: AccountId) => boolean, clock: Clock): HubPlaces => ({
  open,
  places: async (q, accountId, computers) => (open(accountId) ? placesOf(await joinsOf(q, accountId, null, ''), computers, LATEST_RUNNER_VERSION, (await usesOf(q, accountId, null, '')).map(limitedAt(clock.now()))) : []),
  others: async (q, accountId) => (open(accountId) ? othersOf(await usesOf(q, accountId, null, '')) : NO_OTHERS),
  async each(q, accountIds) {
    const opened = accountIds.filter(open)
    const [joins, uses] = opened.length ? await Promise.all([joinsOfEach(q, opened), usesOfEach(q, opened)]) : [new Map<AccountId, JoinedHub[]>(), new Map<AccountId, UseRow[]>()]
    return (accountId, computers) => {
      if (!open(accountId)) return { places: [], others: NO_OTHERS }
      const mine = uses.get(accountId) ?? []
      return { places: placesOf(joins.get(accountId) ?? [], computers, LATEST_RUNNER_VERSION, mine.map(limitedAt(clock.now()))), others: othersOf(mine) }
    }
  },
  async hold(tx, accountId, machineId) {
    if (!open(accountId)) return null
    const [join] = await joinsOf(tx, accountId, machineId, 'for share of j')
    if (join) return { join: join.id, name: join.name, hub: join.hub }
    const [use] = await usesOf(tx, accountId, machineId, 'for share')
    return use && use.state !== 'refused' ? { join: use.mark, name: use.name ?? SOMEBODY, hub: use.mark, guest: true } : null
  },
  async holdAll(tx, accountId) {
    if (!open(accountId)) return
    await joinsOf(tx, accountId, null, 'for share of j')
    await usesOf(tx, accountId, null, 'for share')
  },
})
