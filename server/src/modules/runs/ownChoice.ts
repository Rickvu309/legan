import type { AgentId, SourceAnswer, SourcePick, WorkKind } from '../../../../shared/index.ts'
import { listed, nameOf } from '../../platform/agents/agentList.ts'
import type { AccountId, Queryable } from '../../platform/index.ts'
import { defaultAgent, settingFor } from './setting.ts'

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

type Again = { id: string; sessionId: string; kind: WorkKind; outside: boolean }

async function free(q: Queryable, accountId: AccountId, { id, sessionId }: Again): Promise<boolean> {
  const { rowCount } = await q.query(
    `with recursive tries as (
       select id, repeats, claimed_at from runs_runs where account_id = $1 and id = $2
       union
       select r.id, r.repeats, r.claimed_at from tries t join runs_runs r on r.account_id = $1 and r.id = t.repeats
     )
     select 1 where not exists (select 1 from tries where claimed_at is not null)
       and not exists (select 1 from runs_runs where account_id = $1 and session_id = $3 and (source_reason is null or source_reason in ('picked', 'sent_by_hand')))`,
    [accountId, id, sessionId],
  )
  return rowCount === 1
}

export async function pickedSince(q: Queryable, { accountId, person, settings }: Person, run: Again): Promise<TakenPick | null> {
  if (person !== accountId) return null
  const { agent, source, model } = settingFor(run.kind, settings, run.outside)
  if (!listed(agent)?.byChoice || defaultAgent(settings).agent !== agent || !(await free(q, accountId, run))) return null
  return source === null ? { agent, model, kept: true } : { agent, source, model, kept: true }
}
