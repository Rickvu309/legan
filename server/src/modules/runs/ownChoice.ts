import type { AgentId, SourceAnswer, SourcePick } from '../../../../shared/index.ts'
import { listed, nameOf } from '../../platform/agents/agentList.ts'
import type { AccountId, Queryable } from '../../platform/index.ts'

export type TakenPick = SourcePick & { kept?: true }

type Person = { accountId: AccountId; person: AccountId; settings: unknown }

export const NOT_CHOSEN = 'agent_not_chosen'

const agentIn = (value: unknown): unknown => (typeof value === 'object' && value !== null && 'agent' in value ? value.agent : undefined)

function savedFor(settings: unknown, agent: AgentId): boolean {
  if (agentIn(settings) === agent) return true
  const routes = typeof settings === 'object' && settings !== null && 'routes' in settings ? settings.routes : null
  return typeof routes === 'object' && routes !== null && Object.values(routes).some(route => agentIn(route) === agent)
}

async function workedWith(q: Queryable, accountId: AccountId, person: AccountId, agent: AgentId): Promise<boolean> {
  const { rowCount } = await q.query('select 1 from runs_runs where account_id = $1 and coalesce(started_by, account_id) = $2 and agent = $3 limit 1', [accountId, person, agent])
  return rowCount !== 0
}

export async function asksFirst(q: Queryable, { accountId, person, settings }: Person, agent: AgentId | null, pick: TakenPick | null): Promise<{ reason: typeof NOT_CHOSEN; text: string } | null> {
  if (!agent || !listed(agent)?.byChoice || (pick && !pick.kept)) return null
  if (person === accountId && savedFor(settings, agent)) return null
  if (await workedWith(q, accountId, person, agent)) return null
  const name = nameOf(agent)
  return { reason: NOT_CHOSEN, text: `Somebody else chose ${name} for this. Choose ${name} yourself to use it, or choose another agent.` }
}

export async function askedFirst(q: Queryable, who: Person, answer: SourceAnswer, pick: TakenPick | null): Promise<SourceAnswer> {
  if (!answer.chosen) return answer
  const { agent, machine, account } = answer.chosen
  const first = await asksFirst(q, who, agent, pick)
  return first ? { chosen: null, waiting: null, refused: { ...first, machine, account } } : answer
}
