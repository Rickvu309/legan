import type { AgentId, HubForm, HubReport, HubSource, SourcePlace, SourceState } from '../../../../shared/index.ts'
import type { AccountId, MachineId, Queryable, Tx } from '../../platform/index.ts'
import { HUB_JOBS_FROM, isBehind, LATEST_RUNNER_VERSION } from './install.ts'
import { placeState } from './sources.ts'
import type { Computer } from './store.ts'

const FORM_OF: Record<AgentId, HubForm> = { claude: 'anthropic', codex: 'responses' }
const THROUGH_A_HUB: readonly AgentId[] = ['claude']

const HUB_KEY = /^(claude|codex)\/hub\/(.+)$/
const hubKey = (agent: AgentId, hub: string): HubSource => `${agent}/hub/${hub}`

export const isHubKey = (key: string | null | undefined): key is HubSource => HUB_KEY.test(key ?? '')
export const hubIn = (key: string): string | null => HUB_KEY.exec(key)?.[2] ?? null

export type JoinedHub = { id: string; caller: string; hub: string; name: string; answering: boolean; report: HubReport }

function hubState(computer: Computer, agent: AgentId, on: boolean): SourceState {
  const state = placeState(computer, { agent }, null)
  if (state !== 'ready' && state !== 'signed_out') return state
  if (isBehind(computer.runnerVersion ?? null, HUB_JOBS_FROM)) return 'runner_outdated'
  return on ? 'ready' : 'hub_off'
}

export function placesOf(joins: readonly JoinedHub[], computers: readonly Computer[], latest: string = LATEST_RUNNER_VERSION): SourcePlace[] {
  const released = !isBehind(latest, HUB_JOBS_FROM)
  return computers.filter(({ os, runnerVersion }) => !/windows/i.test(os) && (released || !isBehind(runnerVersion ?? null, HUB_JOBS_FROM))).flatMap(computer => joins.filter(({ caller }) => caller === computer.id).flatMap(({ hub, name, answering, report }) => {
    const on = answering && computers.some(c => c.id === hub && c.status === 'online')
    return THROUGH_A_HUB.filter(agent => report.accounts.some(account => account.on && account.form === FORM_OF[agent])).map((agent): SourcePlace => {
      const source = hubKey(agent, hub)
      const state = hubState(computer, agent, on)
      const old = state === 'agent_outdated' && { version: computer.agents.find(a => a.id === agent)?.version ?? null }
      return { source, own: source, agent, label: `the hub on ${name}`, machine: computer.id, machineName: computer.name, owner: computer.owner, state, on: true, ...old, shares: false, hub: name }
    })
  }))
}

async function joinsOf(q: Queryable, accountId: AccountId, caller: MachineId | null, lock: '' | 'for share of j'): Promise<JoinedHub[]> {
  const { rows } = await q.query<Omit<JoinedHub, 'report'> & { report: HubReport | null }>(
    `select j.id, j.caller_id as caller, j.hub_id as hub, c.name, h.answering, h.report
     from machines_hub_joins j join machines_computers c on c.id = j.hub_id join machines_hubs h on h.machine_id = j.hub_id
     where j.account_id = $1 and j.state = 'joined' and ($2::text is null or j.caller_id = $2) order by j.id ${lock}`,
    [accountId, caller],
  )
  return rows.flatMap(({ report, ...join }) => (report && !report.callers.some(({ join: id, refused }) => id === join.id && refused) ? [{ ...join, report }] : []))
}

export type HubPlaces = {
  open(accountId: AccountId): boolean
  places(q: Queryable, accountId: AccountId, computers: readonly Computer[]): Promise<SourcePlace[]>
  hold(tx: Tx, accountId: AccountId, machineId: MachineId): Promise<{ join: string; name: string; hub: string } | null>
}

export const createHubPlaces = (open: (accountId: AccountId) => boolean): HubPlaces => ({
  open,
  places: async (q, accountId, computers) => (open(accountId) ? placesOf(await joinsOf(q, accountId, null, ''), computers) : []),
  async hold(tx, accountId, machineId) {
    const [join] = open(accountId) ? await joinsOf(tx, accountId, machineId, 'for share of j') : []
    return join ? { join: join.id, name: join.name, hub: join.hub } : null
  },
})
