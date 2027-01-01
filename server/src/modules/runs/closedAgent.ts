import { mayUseComputer as mayUse } from '../machines/index.ts'
import type { AgentId, SourcePick, SourcePlace, WorkKind } from '../../../../shared/index.ts'
import { can, isAgent, listed } from '../../platform/agents/agentList.ts'
import type { AccountId, Queryable } from '../../platform/index.ts'
import type { IdentityHandle } from '../identity/index.ts'
import type { Asked } from './choose.ts'
import { NEEDS, NO_AI } from './rule.ts'
import { namedIn } from './setting.ts'

export type Door = Pick<IdentityHandle, 'openAgents' | 'agentClosed'>
type Waits = { id: string; agent: string; started_by: AccountId; kind: WorkKind }
type Who = { accountId: AccountId; person: AccountId; door: Door }
type Closed = ReturnType<Door['agentClosed']>

function pickedAgent({ source, agent }: SourcePick, places: readonly SourcePlace[]): string | null {
  const [first] = source?.split('/') ?? []
  return places.find(place => source && (place.source === source || place.own === source))?.agent ?? agent ?? (isAgent(first) ? first : null)
}

export function namedAgent({ kind, starter, pick, earlier }: Pick<Asked, 'kind' | 'starter' | 'pick' | 'earlier'>, settings: unknown, places: readonly SourcePlace[] = []): string | null {
  if (NO_AI.has(kind)) return null
  if (pick) return pickedAgent(pick, places.filter(place => mayUse(place, starter)))
  const needs = NEEDS[kind]
  const able = (agent: AgentId) => !needs || can(agent, needs)
  if (earlier && able(earlier.agent)) return earlier.agent
  const saved = namedIn(kind, settings)
  return able(saved) ? saved : null
}

export async function closedTo(q: Queryable, { accountId, person, door }: Who, agent: AgentId | string | null): Promise<Closed | null> {
  if (!agent || !listed(agent)?.byChoice) return null
  return (await door.openAgents({ workspace: accountId, person }, q))(agent) ? null : door.agentClosed(agent)
}

export async function closedAmong(q: Queryable, accountId: AccountId, door: Door, rows: readonly Waits[]): Promise<ReadonlySet<string>> {
  const asks = rows.filter(row => listed(row.agent)?.byChoice && !NO_AI.has(row.kind))
  const closed = new Set<string>()
  for (const person of new Set(asks.map(row => row.started_by))) {
    const open = await door.openAgents({ workspace: accountId, person }, q)
    for (const row of asks) if (row.started_by === person && !open(row.agent)) closed.add(row.id)
  }
  return closed
}
