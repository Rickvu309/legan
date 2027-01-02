import type { lastRead } from './lastRead.ts'
import type { AccountId, FileId, Queryable, RunId, Tx } from '../../platform/index.ts'
import type { AgentId, PlanLimit, SubagentsTalkSign } from '../../../../shared/index.ts'
import type { MachinesHandle } from '../machines/index.ts'
import { holdOutside, type Writer } from './carried.ts'
import { nextModelIn } from './nextModel.ts'
import { ownWords } from './ownWords.ts'
import type { RunFile } from './context.ts'
import { endsOf, following, progress, withdrawnAfter } from './progress.ts'
import type { OutsideNow } from './judged.ts'
import type { ClosedFor, OpenChats } from './reader.ts'
import type { Mark } from './accountOrder.ts'
import { accountOf, markOf, type Marked } from './marks.ts'
import { isMovingIn, stateIn } from './moves.ts'
import type { RunState } from './states.ts'
import { usedBy } from './tokens.ts'

export const RUN_STOPPED_TOPIC = 'runs.stopped.subagents'
export const CHAT_REMOVED_TOPIC = 'runs.removed.subagents'
export type RunStopped = { runId: RunId; accountId: AccountId; sessionId: string }

export type Asker = { person: AccountId; sessionId: string; requestId: string | null; projectId: string | null; message: string; source: string | null; account: string | null; mark: Mark; modelChosen?: true; chosen: string[]; works: boolean; byHand: boolean; writtenBy: Writer | null; writerRun: RunId | null }
export type NewestRun = { sessionId: string; runId: RunId; person: AccountId; state: RunState; goesOn: boolean }

const GOES_ON = `(state in ('queued', 'running', 'stopping', 'waiting_input') or ${isMovingIn('moving')} or (state = 'lost' and lease_hash is not null and stop_requested_at is null))`

const RECENT_RUNS = 500

export const MESSAGE_LIMIT = 100_000

export type Chats = {
  readonly messageLimit: number
  asker(q: Queryable, accountId: AccountId, runId: RunId): Promise<Asker | null>
  lastRead: typeof lastRead
  ownWords: typeof ownWords
  nextModel: typeof nextModelIn
  newest(q: Queryable, accountId: AccountId, sessionIds: readonly string[]): Promise<ReadonlyMap<string, NewestRun>>
  notAfter(q: Queryable, accountId: AccountId, runId: RunId, runIds: readonly RunId[]): Promise<ReadonlySet<RunId>>
  wasStopped(q: Queryable, accountId: AccountId, writer: RunId, ofPerson?: AccountId): Promise<boolean>
  files(q: Queryable, accountId: AccountId, runId: RunId): Promise<RunFile[]>
  limit(q: Queryable, accountId: AccountId, source: string, model: string | null | 'every model', now: Date): Promise<(PlanLimit & { resetsAt: string }) | null>
  holdOutside(q: Queryable, accountId: AccountId, sessionIds: readonly string[]): Promise<ReadonlySet<string>>
  progress: typeof progress
  following: typeof following
  endsOf: typeof endsOf
  withdrawnAfter: typeof withdrawnAfter
  outsideNow: OutsideNow
  closedFor: ClosedFor
  openChats: OpenChats
  used: typeof usedBy
  agentsOf(q: Queryable, accountId: AccountId, runIds: readonly RunId[]): Promise<ReadonlyMap<RunId, AgentId>>
  showTalks(tx: Tx, accountId: AccountId, sessionId: string, talks: readonly SubagentsTalkSign[]): Promise<void>
  showMoveSuggestion(tx: Tx, accountId: AccountId, sessionId: string, sign: { id: string; run: RunId } | null): Promise<void>
  showWishes(tx: Tx, accountId: AccountId, sessionId: string, wishes: readonly string[], key: string): Promise<void>
}

export const planLimit = (limits: MachinesHandle['limits']): Chats['limit'] => async (q, accountId, source, asked, now) => {
  const { rows } = await q.query<{ isLimit: boolean; plan_limit: PlanLimit | null; model: string | null }>(
    `select "isLimit", plan_limit, model from (
       select distinct on ("isLimit", part) * from (
         select *, case when "isLimit" then plan_limit->>'window' else model end as part from (
           select source, reason, reason is not distinct from 'plan_limit' as "isLimit", plan_limit, coalesce(agent_model, model) as model, ended_at, state, claimed_by from runs_runs
           where account_id = $1 and ended_at is not null order by ended_at desc limit $3) recent
         where source = $2 and claimed_by is not null and state in ('done', 'failed', 'waiting_input') and reason is distinct from 'runner_restarted') own
       order by "isLimit", part, ended_at desc) newest
     order by ended_at desc`,
    [accountId, source, RECENT_RUNS],
  )
  const counts = (window: string) => (asked === 'every model' ? limits(window, null) : asked === null || limits(window, asked))
  const worked: (string | null)[] = []
  for (const { isLimit, plan_limit: limit, model } of rows) {
    const window = limit?.window ?? ''
    if (!isLimit) worked.push(model)
    else if (limit?.resetsAt && new Date(limit.resetsAt) > now && counts(window) && !worked.some(one => asked === null || limits(window, one))) return { ...limit, resetsAt: limit.resetsAt }
  }
  return null
}

export const chats: Omit<Chats, 'lastRead' | 'limit' | 'outsideNow' | 'closedFor' | 'openChats' | 'showMoveSuggestion' | 'showWishes' | 'showTalks'> = {
  messageLimit: MESSAGE_LIMIT,
  async asker(q, accountId, runId) {
    const { rows: [row] } = await q.query<Omit<Asker, 'sessionId' | 'requestId' | 'projectId' | 'byHand' | 'writtenBy' | 'writerRun' | 'account' | 'mark'> & Marked & { session_id: string; request_id: string | null; project_id: string | null; by_hand: boolean; written_by: Writer | null; writer_run: RunId | null }>(
      `select coalesce(r.started_by, r.account_id) as person, r.session_id, r.request_id, r.project_id, r.message, r.source, r.bound, r.work, r.picked_account, coalesce(r.chosen, '[]') as chosen,
         r.state = 'running' as works, jsonb_path_query_first(r.quote, '$[*].wrote') as written_by, jsonb_path_query_first(r.quote, '$[*] ? (exists(@.wrote)).run') #>> '{}' as writer_run,
         not exists (select 1 from runs_runs e where e.account_id = r.account_id and e.session_id = r.session_id
           and (e.kind is null or e.kind not in ('chat', 'document') or e.work is not null or e.factory is not null or e.mode = 'chat')) as by_hand
       from runs_runs r where r.account_id = $1 and r.id = $2 and r.turn is null`,
      [accountId, runId],
    )
    return row ? { person: row.person, sessionId: row.session_id, requestId: row.request_id, projectId: row.project_id, message: row.message, source: row.source, account: accountOf(row).account ?? null, mark: markOf(row), ...(row.bound?.model !== undefined && { modelChosen: true as const }), chosen: row.chosen, works: row.works, byHand: row.by_hand, writtenBy: row.written_by, writerRun: row.writer_run } : null
  },
  ownWords,
  nextModel: nextModelIn,
  async newest(q, accountId, sessionIds) {
    const { rows } = await q.query<{ session_id: string; id: RunId; person: AccountId; state: RunState; goes_on: boolean }>(
      `select newest.* from unnest($2::text[]) as chat(id) cross join lateral (
         select session_id, id, coalesce(started_by, account_id) as person, ${stateIn('runs_runs')} as state, ${GOES_ON} is true as goes_on from runs_runs where account_id = $1 and session_id = chat.id and turn is null order by n desc limit 1) newest`,
      [accountId, sessionIds],
    )
    return new Map(rows.map(row => [row.session_id, { sessionId: row.session_id, runId: row.id, person: row.person, state: row.state, goesOn: row.goes_on }]))
  },
  async notAfter(q, accountId, runId, runIds) {
    const { rows } = await q.query<{ id: RunId }>('select r.id from runs_runs last join runs_runs r on r.account_id = last.account_id and r.n <= last.n where last.account_id = $1 and last.id = $2 and r.id = any($3)', [accountId, runId, runIds])
    return new Set(rows.map(row => row.id))
  },
  async wasStopped(q, accountId, writer, ofPerson) {
    const { rows: [found] } = await q.query<{ is: boolean }>(
      `select exists (select 1 from runs_runs wrote join runs_runs r on r.account_id = wrote.account_id and r.session_id = wrote.session_id and r.n >= wrote.n
         where wrote.account_id = $1 and wrote.id = $2 and r.turn is null and r.reason is distinct from 'withdrawn' and (r.stop_requested_at is not null or r.state = 'stopped')
           and ($3::text is null or coalesce(r.started_by, r.account_id) = $3)
           and (r.moving->>'state' in ('stopping', 'starting', 'moved')) is not true) as is`, [accountId, writer, ofPerson ?? null])
    return !!found?.is
  },
  async files(q, accountId, runId) {
    const { rows } = await q.query<{ file: RunFile }>(
      `with asked as (select session_id, n, without from runs_runs where account_id = $1 and id = $2)
       select file from (
         select r.n, 0 as part, null::timestamptz as at, place, file from asked, runs_runs r, jsonb_array_elements(r.inputs || r.result_files) with ordinality as given(file, place)
           where r.account_id = $1 and r.session_id = asked.session_id and r.n <= asked.n and not (r.id = any(asked.without))
         union all
         select asked.n, 1 as part, a.created_at as at, 0 as place, jsonb_build_object('fileId', a.file_id, 'path', a.path) as file from asked, runs_artifacts a where a.run_id = $2
       ) found order by n, part, at, place`,
      [accountId, runId],
    )
    const files = new Map<FileId, RunFile>()
    const copies = new Map<string, string>(rows.flatMap(({ file }) => (file.document ? [[`${file.path}.txt`, file.document] as const] : [])))
    for (const { file } of rows) {
      const document = file.document ?? files.get(file.fileId)?.document ?? copies.get(file.path)
      files.delete(file.fileId)
      files.set(file.fileId, { fileId: file.fileId, path: file.path, ...(document && { document }) })
    }
    return [...files.values()]
  },
  holdOutside,
  progress,
  following,
  endsOf,
  withdrawnAfter,
  used: usedBy,
  async agentsOf(q, accountId, runIds) {
    if (!runIds.length) return new Map()
    const { rows } = await q.query<{ id: RunId; agent: AgentId }>('select id, agent from runs_runs where account_id = $1 and id = any($2)', [accountId, runIds])
    return new Map(rows.map(({ id, agent }) => [id, agent]))
  },
}
