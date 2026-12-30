import type { AccountId, FileId, Queryable, RunId } from '../../platform/index.ts'
import type { PlanLimit } from '../../../../shared/index.ts'
import { holdOutside, type Writer } from './carried.ts'
import type { RunFile } from './context.ts'
import type { RunState } from './states.ts'

export type Asker = { person: AccountId; sessionId: string; requestId: string | null; projectId: string | null; message: string; source: string | null; chosen: string[]; works: boolean; byHand: boolean; writtenBy: Writer | null }
export type NewestRun = { sessionId: string; runId: RunId; state: RunState; goesOn: boolean }

const GOES_ON = "(state in ('queued', 'running', 'stopping', 'waiting_input') or (state = 'lost' and lease_hash is not null and stop_requested_at is null))"

const RECENT_RUNS = 500

export type Chats = {
  asker(q: Queryable, accountId: AccountId, runId: RunId): Promise<Asker | null>
  newest(q: Queryable, accountId: AccountId, sessionIds: readonly string[]): Promise<ReadonlyMap<string, NewestRun>>
  files(q: Queryable, accountId: AccountId, runId: RunId): Promise<RunFile[]>
  limit(q: Queryable, accountId: AccountId, source: string, now: Date): Promise<(PlanLimit & { resetsAt: string }) | null>
  holdOutside(q: Queryable, accountId: AccountId, sessionIds: readonly string[]): Promise<ReadonlySet<string>>
}

export const chats: Chats = {
  async asker(q, accountId, runId) {
    const { rows: [row] } = await q.query<Omit<Asker, 'sessionId' | 'requestId' | 'projectId' | 'byHand' | 'writtenBy'> & { session_id: string; request_id: string | null; project_id: string | null; by_hand: boolean; written_by: Writer | null }>(
      `select coalesce(r.started_by, r.account_id) as person, r.session_id, r.request_id, r.project_id, r.message, r.source, coalesce(r.chosen, '[]') as chosen,
         r.state = 'running' as works, jsonb_path_query_first(r.quote, '$[*].wrote') as written_by,
         not exists (select 1 from runs_runs e where e.account_id = r.account_id and e.session_id = r.session_id
           and (e.kind is null or e.kind not in ('chat', 'document') or e.work is not null or e.factory is not null or e.mode = 'chat')) as by_hand
       from runs_runs r where r.account_id = $1 and r.id = $2 and r.turn is null`,
      [accountId, runId],
    )
    return row ? { person: row.person, sessionId: row.session_id, requestId: row.request_id, projectId: row.project_id, message: row.message, source: row.source, chosen: row.chosen, works: row.works, byHand: row.by_hand, writtenBy: row.written_by } : null
  },
  async newest(q, accountId, sessionIds) {
    const { rows } = await q.query<{ session_id: string; id: RunId; state: RunState; goes_on: boolean }>(
      `select distinct on (session_id) session_id, id, state, ${GOES_ON} is true as goes_on from runs_runs where account_id = $1 and session_id = any($2) and turn is null order by session_id, n desc`,
      [accountId, sessionIds],
    )
    return new Map(rows.map(row => [row.session_id, { sessionId: row.session_id, runId: row.id, state: row.state, goesOn: row.goes_on }]))
  },
  async files(q, accountId, runId) {
    const { rows } = await q.query<{ file: RunFile }>(
      `with asked as (select session_id, n, without from runs_runs where account_id = $1 and id = $2)
       select file from (
         select r.n, 0 as part, file from asked, runs_runs r, jsonb_array_elements(r.inputs || r.result_files) as file
           where r.account_id = $1 and r.session_id = asked.session_id and r.n <= asked.n and not (r.id = any(asked.without))
         union all
         select asked.n, 1 as part, jsonb_build_object('fileId', a.file_id, 'path', a.path) as file from asked, runs_artifacts a where a.run_id = $2
       ) found order by n, part`,
      [accountId, runId],
    )
    const files = new Map<FileId, RunFile>()
    for (const { file } of rows) files.set(file.fileId, { fileId: file.fileId, path: file.path })
    return [...files.values()]
  },
  async limit(q, accountId, source, now) {
    const { rows: [last] } = await q.query<{ reason: string | null; plan_limit: PlanLimit | null }>(
      `select reason, plan_limit from (
         select source, reason, plan_limit, ended_at from runs_runs
         where account_id = $1 and claimed_by is not null and state in ('done', 'failed', 'waiting_input') and ended_at is not null order by ended_at desc limit $3) recent
       where source = $2 order by ended_at desc limit 1`,
      [accountId, source, RECENT_RUNS],
    )
    const resetsAt = last?.reason === 'plan_limit' ? last.plan_limit?.resetsAt : undefined
    return resetsAt && new Date(resetsAt) > now ? { ...last?.plan_limit, resetsAt } : null
  },
  holdOutside,
}
