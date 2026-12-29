import type { AgentId, SourcePick, SourcePlace } from '../../../../shared/index.ts'
import { can, isAgent, listed } from '../../platform/agents/agentList.ts'
import type { AccountId, Queryable } from '../../platform/index.ts'
import type { IdentityHandle } from '../identity/index.ts'
import type { Asked } from './choose.ts'
import { NEEDS, NO_AI } from './rule.ts'
import { namedIn } from './setting.ts'

export type Door = Pick<IdentityHandle, 'openAgents' | 'agentClosed'>
type Who = { accountId: AccountId; person: AccountId; door: Door }
type Closed = ReturnType<Door['agentClosed']>

function pickedAgent({ source, agent }: SourcePick, places: readonly SourcePlace[]): string | null {
  const [first] = source?.split('/') ?? []
  return places.find(place => source && (place.source === source || place.own === source))?.agent ?? agent ?? (isAgent(first) ? first : null)
}

export function namedAgent({ kind, pick, earlier }: Pick<Asked, 'kind' | 'pick' | 'earlier'>, settings: unknown, places: readonly SourcePlace[] = []): string | null {
  if (NO_AI.has(kind)) return null
  if (pick) return pickedAgent(pick, places)
  const needs = NEEDS[kind]
  return earlier && (!needs || can(earlier.agent, needs)) ? earlier.agent : namedIn(kind, settings)
}

export async function closedTo(q: Queryable, { accountId, person, door }: Who, agent: AgentId | string | null): Promise<Closed | null> {
  if (!agent || !listed(agent)?.byChoice) return null
  return (await door.openAgents({ workspace: accountId, person }, q))(agent) ? null : door.agentClosed(agent)
}
