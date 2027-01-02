import type { AccountId, Queryable, RunId } from '../../platform/index.ts'
import type { WorkspaceHandle } from '../workspace/index.ts'
import type { QueuedCause, RunView } from './store.ts'
import { readAs, type NotedKinds } from './watched.ts'

export type SourceKind = Awaited<ReturnType<WorkspaceHandle['sourceKinds']>>[string][number]

export type SessionLatest = Pick<RunView, 'id' | 'sessionId' | 'issueId' | 'documentId' | 'sources' | 'state' | 'queuedCause' | 'question' | 'interrupted' | 'lostWhile' | 'createdAt' | 'claimedAt' | 'lostAt' | 'endedAt' | 'factory'> & { order: string | null; issueGone: boolean; sourceKinds: Readonly<Record<string, readonly SourceKind[]>> }

type Row = {
  id: RunId
  session_id: string
  issue_id: string | null
  document_id: string | null
  sources: { ids: string[]; kinds: NotedKinds | null }[] | null
  state: RunView['state']
  queued_cause: QueuedCause | null
  question: string | null
  interrupted: boolean
  lost_while: RunView['lostWhile']
  created_at: Date
  claimed_at: Date | null
  lease_expires_at: Date | null
  ended_at: Date | null
  factory: RunView['factory']
  work_order: string | null
  issue_gone: boolean
}

const latest = `select latest.*, given.sources from (
  select distinct on (session_id) id, session_id, coalesce(started_by, account_id) as starter, issue_id, document_id, state, queued_cause, question,
  state = 'stopped' and (stop_requested_at is null or reason is not distinct from 'issue_gone') as interrupted, lost_while, created_at, claimed_at, lease_expires_at, ended_at, factory, work->>'order' as work_order,
  state = 'stopped' and reason is not distinct from 'issue_gone' as issue_gone
  from runs_runs where account_id = $1 and turn is null and kind is distinct from 'checks' and work->>'quiet' is null order by session_id, n desc
) latest left join (
  select session_id, jsonb_agg(jsonb_build_object('ids', sources, 'kinds', kinds)) as sources from runs_runs where account_id = $1 and turn is null and sources <> '[]' group by session_id
) given using (session_id)`

export const LATEST_RUNS = `${latest} order by session_id`
const PERSONAL_RUNS = `${latest} where latest.starter = $2 order by session_id`

function kindsIn(sources: Row['sources']): SessionLatest['sourceKinds'] {
  const all = (sources ?? []).flatMap(({ ids, kinds }) => ids.map(id => ({ id, kinds: readAs(kinds, id) })))
  return Object.fromEntries([...Map.groupBy(all, ({ id }) => id)].flatMap(([id, uses]) => uses.every(use => use.kinds) ? [[id, [...new Set(uses.flatMap(use => use.kinds ?? []))]]] : []))
}

const iso = (date: Date | null) => date?.toISOString() ?? null

export async function latestRuns(q: Queryable, accountId: AccountId, startedBy?: AccountId): Promise<SessionLatest[]> {
  const { rows } = startedBy === undefined
    ? await q.query<Row>(LATEST_RUNS, [accountId])
    : await q.query<Row>(PERSONAL_RUNS, [accountId, startedBy])
  return rows.map(row => ({
    id: row.id,
    sessionId: row.session_id,
    issueId: row.issue_id,
    documentId: row.document_id,
    sources: [...new Set((row.sources ?? []).flatMap(({ ids }) => ids))],
    sourceKinds: kindsIn(row.sources),
    state: row.state,
    queuedCause: row.state === 'queued' ? row.queued_cause : null,
    question: row.question,
    interrupted: row.interrupted,
    lostWhile: row.state === 'lost' ? row.lost_while : null,
    createdAt: row.created_at.toISOString(),
    claimedAt: row.state === 'queued' ? null : iso(row.claimed_at),
    lostAt: row.state === 'lost' ? iso(row.lease_expires_at) : null,
    endedAt: iso(row.ended_at),
    factory: row.factory,
    order: row.work_order,
    issueGone: row.issue_gone,
  }))
}
