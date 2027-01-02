import type { AgentId, QueuedCause, SourcePick, SourceReason, WorkKind } from '../../../../shared/index.ts'
import type { AccountId, Queryable, RunId } from '../../platform/index.ts'
import type { Writer } from './carried.ts'
import type { RunFile } from './context.ts'
import { withUsual } from './chosenModel.ts'
import { accountOf } from './marks.ts'
import { nextModel } from './nextModel.ts'
import { isPicked, type PickedAccount } from './accountOrder.ts'
import type { Bound } from './rule.ts'
import { isMovingIn, stateIn } from './moves.ts'
import type { RunState } from './states.ts'
import type { FactoryPlace } from './store.ts'

export type Progress = {
  n: number; runId: RunId; sessionId: string; person: AccountId; requestId: string | null; writtenBy: Writer | null; repeats: string | null; state: RunState; goesOn: boolean
  cause: QueuedCause | null; waits: string | null; createdAt: Date; endedAt: Date | null; lostAt: Date | null; heardAt: Date | null
  text: string | null; question: string | null; error: string | null; reason: string | null; resetsAt: string | null; files: RunFile[]
  isClean: boolean; asksWhat: boolean; stopAsked: boolean; isMoved: boolean; moved: SourcePick | null
  kind: WorkKind | null; source: string | null; nextModel: string | null; issueId: string | null; documentId: string | null; projectId: string | null; factory: FactoryPlace | null
}

type Placed = { agent: AgentId; asked: string | null; reported: string | null; bound: Bound | null; source_reason: SourceReason | null; picked_account: PickedAccount | null }
type Row = Omit<Progress, 'resetsAt' | 'moved' | 'nextModel'> & Placed & { limitEnds: string | null }

const pickOf = ({ agent, asked, bound, source_reason: reason, picked_account: picked }: Omit<Placed, 'reported'>): SourcePick | null => {
  if (!bound || (reason !== 'sent_by_hand' && reason !== 'picked')) return null
  const at = bound.source === null ? null : { source: bound.source, ...accountOf({ source: bound.source, bound }) }
  const more = { ...(asked !== null && { model: asked }), ...withUsual(asked, bound.model === asked), ...(bound.only !== null && { machine: bound.only }), chosen: true as const }
  return at && isPicked(picked, at, { places: [] }) ? { agent, ...at, pickedAccount: true as const, ...more } : { agent, ...more }
}

export const GOES_ON = `(r.state in ('queued', 'running', 'stopping', 'waiting_input') or ${isMovingIn('r.moving')} or (r.state = 'lost' and r.lease_hash is not null and r.stop_requested_at is null))`

const PER_CHAT = 60
const SHOWN = "(turn is null or ask is not null) and reason is distinct from 'withdrawn'"

const NEWEST = `unnest($2::text[]) asked (session_id) cross join lateral (
       select * from runs_runs where account_id = $1 and session_id = asked.session_id and ${SHOWN} order by n desc limit ${PER_CHAT}) r`

const FOLLOWING = `(with recursive own as (
       select id, session_id, n, state from runs_runs where account_id = $1 and id = any($2) and ${SHOWN}
       union select next.id, next.session_id, next.n, next.state from own cross join lateral (
         (select * from runs_runs where account_id = $1 and session_id = own.session_id and n > own.n and repeats = own.id and ${SHOWN})
         union all (select * from runs_runs where own.state = 'waiting_input' and account_id = $1 and session_id = own.session_id and n > own.n and ${SHOWN} order by n limit 1)) next
     ) select id from own) own join runs_runs r on r.id = own.id`

export const progress = (q: Queryable, accountId: AccountId, sessionIds: readonly string[]): Promise<Progress[]> => progressOf(q, accountId, NEWEST, sessionIds)

export const following = (q: Queryable, accountId: AccountId, runIds: readonly RunId[]): Promise<Progress[]> => progressOf(q, accountId, FOLLOWING, runIds)

async function progressOf(q: Queryable, accountId: AccountId, from: string, ids: readonly string[]): Promise<Progress[]> {
  if (!ids.length) return []
  const { rows } = await q.query<Row>(
    `select r.n::float8 as n, r.id as "runId", r.session_id as "sessionId", coalesce(r.started_by, r.account_id) as person, r.request_id as "requestId", jsonb_path_query_first(r.quote, '$[*].wrote') as "writtenBy", r.repeats, ${stateIn('r')} as state, ${GOES_ON} is true as "goesOn",
       r.queued_cause as cause, r.queued_reason as waits, r.created_at as "createdAt", r.ended_at as "endedAt", case when r.state = 'lost' then r.lease_expires_at end as "lostAt", case when r.stop_requested_at is null and (r.reason = 'runner_restarted' or (r.state = 'stopped' and r.reason is null))
         then coalesce((select e.created_at from runs_events e where e.run_id = r.id and e.created_at < r.ended_at order by e.seq desc limit 1), r.claimed_at) end as "heardAt",
       r.result_text as text, r.question, r.error, r.reason, coalesce(r.plan_limit ->> 'resetsAt', r.ask ->> 'until') as "limitEnds",
       coalesce((select jsonb_agg(f) from jsonb_array_elements(r.result_files) f where f->'aside' is null and f->'textLater' is null), '[]') as files,
       (r.mode = 'work' and r.web) is true as "isClean", r.agreed is not distinct from 'asked' as "asksWhat", r.stop_requested_at is not null as "stopAsked", (r.moving->>'state' in ('stopping', 'starting', 'moved')) is true as "isMoved", r.agent, r.model as asked, r.bound, r.source_reason, r.picked_account,
       r.kind, r.source, r.agent_model as reported, r.issue_id as "issueId", r.document_id as "documentId", r.project_id as "projectId", r.factory
     from ${from}
     order by r.session_id, r.n`,
    [accountId, [...new Set(ids)]],
  )
  return rows.map(({ limitEnds, agent, asked, reported, bound, source_reason, picked_account, ...row }) => ({ ...row, nextModel: nextModel({ source: row.source, model: asked }, { source: row.source, asked, reported }), moved: pickOf({ agent, asked, bound, source_reason, picked_account }), resetsAt: row.reason === 'plan_limit' ? limitEnds : null }))
}

export async function endsOf(q: Queryable, accountId: AccountId, runIds: readonly RunId[]): Promise<ReadonlyMap<RunId, { state: RunState; reason: string | null; goesOn: boolean; asksWhat: boolean }>> {
  if (!runIds.length) return new Map()
  const { rows } = await q.query<{ id: RunId; state: RunState; reason: string | null; goesOn: boolean; asksWhat: boolean }>(`select id, ${stateIn('r')} as state, reason, ${GOES_ON} is true as "goesOn", agreed is not distinct from 'asked' as "asksWhat" from runs_runs r where account_id = $1 and id = any($2)`, [accountId, runIds])
  return new Map(rows.map(({ id, ...row }) => [id, row]))
}

export async function withdrawnAfter(q: Queryable, accountId: AccountId, sessionId: string, run: RunId): Promise<{ times: number; at: Date | null }> {
  const { rows } = await q.query<{ times: number; at: Date | null }>(
    `select count(*)::int as times, max(ended_at) as at from runs_runs where account_id = $1 and session_id = $2 and reason = 'withdrawn' and n > (select n from runs_runs where id = $3)`, [accountId, sessionId, run])
  return rows[0]!
}
