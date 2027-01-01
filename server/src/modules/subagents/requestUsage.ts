import type { AccountId, Queryable, Tx } from '../../platform/index.ts'
import type { RunsHandle } from '../runs/index.ts'

type Line = Pick<RunsHandle['line'], 'countFor'>

export const NEXT = 'subagents:next:'
const DIRECT = 'not (is_next and starts_with(request_key, $4))'

export async function ofRequest(q: Queryable, accountId: AccountId, request: string, isNext: boolean): Promise<number> {
  const { rows } = await q.query<{ n: number }>(
    `select ((select count(*) from subagents_starts where account_id = $1 and request_run = $2 and is_next = $3 and ${DIRECT})
      + (select count(*) from subagents_asks where $3 and account_id = $1 and request_run = $2)
      + coalesce((select case when $3 then messages else starts end from subagents_spent where account_id = $1 and request_run = $2), 0))::int as n`,
    [accountId, request, isNext, NEXT],
  )
  return rows[0]!.n
}

export async function messagesOf(q: Queryable, line: Line, accountId: AccountId, request: string): Promise<number> {
  const queued = await line.countFor(q, accountId, request, NEXT)
  return queued + await ofRequest(q, accountId, request, true)
}

export async function countBeforeSend(tx: Tx, line: Line, accountId: AccountId, request: string, kind: 'start' | 'message' = 'message'): Promise<number> {
  await tx.query("select pg_advisory_xact_lock(hashtextextended('subagents:request:' || $1 || ':' || $2, 0))", [accountId, request])
  return kind === 'start' ? ofRequest(tx, accountId, request, false) : messagesOf(tx, line, accountId, request)
}

export async function keepCounts(tx: Tx, accountId: AccountId, main: string, session?: string): Promise<void> {
  await tx.query(
    `with removed as (
       delete from subagents_starts where account_id = $1 and main_session = $2 and ($3::text is null or session_id = $3)
       returning request_run, is_next, request_key
     ), asked as (
       delete from subagents_asks where account_id = $1 and main_session = $2 and $3 is null returning request_run
     ), spent as (
       select request_run, is_next as message from removed where ${DIRECT}
       union all select request_run, true from asked
     )
     insert into subagents_spent (account_id, request_run, starts, messages)
     select $1, request_run, count(*) filter (where not message), count(*) filter (where message)
     from spent group by request_run order by request_run
     on conflict (account_id, request_run) do update
       set starts = subagents_spent.starts + excluded.starts, messages = subagents_spent.messages + excluded.messages`,
    [accountId, main, session ?? null, NEXT],
  )
}
