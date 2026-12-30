import type { AgentId, PlansLeft, PlanWindow, SourcePlace } from '../../../../shared/index.ts'
import { AGENT_IDS, AGENTS, listed } from '../../platform/agents/agentList.ts'
import type { AccountId } from '../../platform/index.ts'
import type { Computer, MachinesHandle } from '../machines/index.ts'
import { placeAgain, type Known } from './choose.ts'
import type { Load } from './line.ts'
import type { asksFirst } from './ownChoice.ts'
import { needsModes, refusesOutside } from './reach.ts'
import { mayUse, type WaitsFor } from './rule.ts'
import { defaultComputer } from './setting.ts'

type Unasked = NonNullable<Awaited<ReturnType<typeof asksFirst>>>['reason']

export type ChoiceKind = 'account' | 'key' | 'local' | 'hub' | 'guest_hub'
export type AgentChoice = { agent: AgentId; source: string | null; kind: ChoiceKind; name: string | null; costs: boolean; models: readonly string[]; state: WaitsFor['state'] | Unasked | 'outside_text'; windows: readonly PlanWindow[] }
export type ComputerChoices = { id: string; name: string; state: 'ready' | 'offline' | 'paused'; places: number; load: Load; agents: readonly AgentChoice[] }
export type Choices = readonly ComputerChoices[]

type SignIns = Awaited<ReturnType<MachinesHandle['signIns']>>

const WITH_A_PLAN: ReadonlySet<string> = new Set(['oauth_token', ...AGENT_IDS.map(id => AGENTS[id].planSignIn.method)])

function costs(place: SourcePlace, signIns: SignIns): boolean {
  if (place.custom || place.hub !== undefined) return place.custom?.kind === 'key' || place.guest === true
  const method = signIns.find(({ id, version }) => `${id}/${version}` === place.own)?.expects?.method
  return !method || !WITH_A_PLAN.has(method)
}

const kindOf = ({ custom, hub, guest }: SourcePlace): ChoiceKind => custom?.kind ?? (guest ? 'guest_hub' : hub === undefined ? 'account' : 'hub')

export async function unaskedAgents(ask: (agent: AgentId) => ReturnType<typeof asksFirst>): Promise<ReadonlyMap<AgentId, Unasked>> {
  const asked = await Promise.all(AGENT_IDS.filter(agent => listed(agent)?.byChoice).map(async agent => [agent, (await ask(agent))?.reason] as const))
  return new Map(asked.flatMap(([agent, reason]) => (reason ? [[agent, reason] as const] : [])))
}

export function choicesOf({ known, computers, signIns, person, outside, left, unasked, load }: { known: Known; computers: readonly Computer[]; signIns: SignIns; person: AccountId; outside: boolean; left: PlansLeft; unasked: ReadonlyMap<AgentId, Unasked>; load: (machine: string) => Load }): Choices {
  const run = { work: null, mode: outside ? 'outside' : 'work' } as const
  const home = defaultComputer(known.settings)

  const stateOf = ({ agent, source, machine }: SourcePlace): AgentChoice['state'] => {
    const closed = unasked.get(agent)
    if (closed) return closed
    if (refusesOutside({ ...run, agent }, known.holds)) return 'outside_text'
    const { waits } = placeAgain('chat', { agent, source, only: machine, prefer: null, repository: null, lent: false }, person, known, { modes: needsModes(run), outside })
    return waits?.state ?? 'ready'
  }

  return known.computers.filter(computer => mayUse(computer, person)).toSorted((a, b) => Number(b.id === home) - Number(a.id === home)).map(({ id, name, state, checking, signedOut }) => {
    const reported = computers.find(computer => computer.id === id)
    const programs = reported?.agents ?? []
    const places = AGENT_IDS.flatMap(agent => known.places.filter(place => place.agent === agent && place.machine === id && mayUse(place, person)))
    const without = AGENT_IDS.filter(agent => unasked.get(agent) !== 'agent_not_open' && !places.some(place => place.agent === agent))
    return {
      id, name, state, places: reported?.atOnce ?? 1, load: load(id),
      agents: [
        ...places.map((place): AgentChoice => ({
          agent: place.agent,
          source: place.source,
          kind: kindOf(place),
          name: place.custom ? place.label : place.guest ? null : place.hub ?? null,
          costs: costs(place, signIns),
          models: place.custom ? [place.custom.model].filter(model => model !== null) : programs.find(program => program.id === place.agent)?.models ?? [],
          state: stateOf(place),
          windows: left.plans.find(plan => plan.source === place.source)?.windows ?? [],
        })),
        ...without.map((agent): AgentChoice => ({
          agent, source: null, kind: 'account', name: null, costs: false, models: [], windows: [],
          state: signedOut?.includes(agent) ? 'signed_out' : checking?.includes(agent) || programs.some(program => program.id === agent) ? 'agent_not_ready' : 'agent_missing',
        })),
      ],
    }
  })
}
