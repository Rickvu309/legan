import { mayUseComputer as mayUse } from '../machines/index.ts'
import type { AgentId, PlansLeft, PlanWindow, SourcePlace } from '../../../../shared/index.ts'
import { AGENT_IDS, isAgent, listed } from '../../platform/agents/agentList.ts'
import type { AccountId } from '../../platform/index.ts'
import type { Computer } from '../machines/index.ts'
import { placeAgain, type Known } from './choose.ts'
import type { Load } from './line.ts'
import type { asksFirst } from './ownChoice.ts'
import { needsModes, refusesOutside } from './reach.ts'
import { type WaitsFor } from './rule.ts'
import { defaultComputer } from './setting.ts'

type Unasked = NonNullable<Awaited<ReturnType<typeof asksFirst>>>['reason']

export type ChoiceKind = 'account' | 'key' | 'local' | 'hub' | 'guest_hub'
export type AgentChoice = { agent: AgentId; source: string | null; own: string | null; kind: ChoiceKind; name: string | null; costs: boolean; models: readonly string[]; state: WaitsFor['state'] | Unasked | 'outside_text'; windows: readonly PlanWindow[]; fullUntil: string | null }
export type ComputerChoices = { id: string; name: string; state: 'ready' | 'offline' | 'paused'; places: number; load: Load; agents: readonly AgentChoice[] }
export type Choices = readonly ComputerChoices[]

const kindOf = ({ custom, hub, guest }: SourcePlace): ChoiceKind => custom?.kind ?? (guest ? 'guest_hub' : hub === undefined ? 'account' : 'hub')

export async function unaskedAgents(ask: (agent: AgentId) => ReturnType<typeof asksFirst>): Promise<ReadonlyMap<AgentId, Unasked>> {
  const asked = await Promise.all(AGENT_IDS.filter(agent => listed(agent)?.byChoice).map(async agent => [agent, (await ask(agent))?.reason] as const))
  return new Map(asked.flatMap(([agent, reason]) => (reason ? [[agent, reason] as const] : [])))
}

export async function fullPlans({ places }: Known, until: (source: string) => Promise<string | null | undefined>): Promise<ReadonlyMap<string, string>> {
  const sources = [...new Set(places.map(({ source }) => source))]
  const ends = await Promise.all(sources.map(async source => [source, await until(source)] as const))
  return new Map(ends.flatMap(([source, end]) => (end ? [[source, end] as const] : [])))
}

export function choicesOf({ known, computers, costs, full, person, outside, left, unasked, load }: { known: Known; computers: readonly Computer[]; costs: (place: SourcePlace) => boolean; full: ReadonlyMap<string, string>; person: AccountId; outside: boolean; left: PlansLeft; unasked: ReadonlyMap<AgentId, Unasked>; load: (machine: string) => Load }): Choices {
  const run = { work: null, mode: outside ? 'outside' : 'work' } as const
  const home = defaultComputer(known.settings)

  const stateOf = ({ agent, source, machine }: { agent: AgentId; source: string | null; machine: string }): AgentChoice['state'] => {
    const closed = unasked.get(agent)
    if (closed) return closed
    if (refusesOutside({ ...run, agent }, known.holds)) return 'outside_text'
    const { waits } = placeAgain('chat', { bound: { agent, source, only: machine, prefer: null, repository: null, lent: false }, picked_account: source === null ? null : { source } }, person, known, { modes: needsModes(run), outside })
    return waits?.state ?? 'ready'
  }

  return known.computers.filter(computer => mayUse(computer, person)).toSorted((a, b) => Number(b.id === home) - Number(a.id === home)).map(({ id, name, state, checking, signedOut }) => {
    const reported = computers.find(computer => computer.id === id)
    const programs = reported?.agents ?? []
    if (reported && reported.owner !== person) {
      return {
        id, name, state, places: 1, load: { taken: 0, waiting: 0 },
        agents: programs.flatMap((program): AgentChoice[] => program.problem || !isAgent(program.id) ? [] : [{
          agent: program.id, source: null, own: null, kind: 'account', name: null, costs: false,
          models: program.models ?? [], state: state === 'ready' && known.places.some(place => place.machine === id && place.agent === program.id) ? stateOf({ agent: program.id, source: null, machine: id }) : state, windows: [], fullUntil: null,
        }]),
      }
    }
    const places = AGENT_IDS.flatMap(agent => known.places.filter(place => place.agent === agent && place.machine === id && mayUse(place, person)))
    const without = AGENT_IDS.filter(agent => unasked.get(agent) !== 'agent_not_open' && !places.some(place => place.agent === agent))
    return {
      id, name, state, places: reported?.atOnce ?? 1, load: load(id),
      agents: [
        ...places.map((place): AgentChoice => ({
          agent: place.agent,
          source: place.source,
          own: place.own,
          kind: kindOf(place),
          name: place.custom ? place.label : place.guest ? null : place.hub ?? null,
          costs: costs(place),
          models: place.custom ? [place.custom.model].filter(model => model !== null) : programs.find(program => program.id === place.agent)?.models ?? [],
          state: stateOf(place),
          windows: left.plans.find(plan => plan.source === place.source)?.windows ?? [],
          fullUntil: full.get(place.source) ?? null,
        })),
        ...without.map((agent): AgentChoice => ({
          agent, source: null, own: null, kind: 'account', name: null, costs: false, models: [], windows: [], fullUntil: null,
          state: signedOut?.includes(agent) ? 'signed_out' : checking?.includes(agent) || programs.some(program => program.id === agent) ? 'agent_not_ready' : 'agent_missing',
        })),
      ],
    }
  })
}
