import { readFileSync } from 'node:fs'
import type { Queryable, RunId } from '../../../platform/index.ts'

export const LINE_ENDS = JSON.parse(readFileSync(new URL('../lineEnds.json', import.meta.url), 'utf8')) as readonly string[]

export async function addTurns(q: Queryable, sessionId: string, turns: readonly (readonly [message: string, answer: string])[]): Promise<void> {
  await q.query(
    `insert into runs_runs (id, account_id, session_id, agent, message, prompt, inputs, folder, state, created_at, ended_at, result_text, started_by, mode, web, searched)
     select r.id || '-' || one.place, r.account_id, r.session_id, r.agent, one.message, '', '[]', 'f', 'done', r.created_at, r.created_at, one.answer, r.started_by, r.mode, r.web, false
     from (select * from runs_runs where session_id = $1 order by n limit 1) r, unnest($2::text[], $3::text[]) with ordinality as one(message, answer, place) order by one.place`,
    [sessionId, turns.map(turn => turn[0]), turns.map(turn => turn[1])],
  )
}

export async function heldWeb(q: Queryable, runId: RunId): Promise<{ web: boolean | null; note: string | null } | undefined> {
  return (await q.query<{ web: boolean | null; note: string | null }>('select web, note from runs_runs where id = $1', [runId])).rows[0]
}

export const putRuns = (q: Queryable, who: string, rows: readonly (readonly [string, string, string, string, Date])[]): Promise<unknown> =>
  q.query(`insert into runs_runs (id,account_id,session_id,agent,message,prompt,inputs,folder,state,created_at,ended_at,result_text,started_by,mode,web) select u.i,$1,u.s,'claude',u.m,'','[]','f','done',u.a,u.a,u.r,$1,'work',true from unnest($2::text[],$3::text[],$4::text[],$5::text[],$6::timestamptz[]) u(i,s,m,r,a)`, [who, rows.map(r => r[0]), rows.map(r => r[1]), rows.map(r => r[2]), rows.map(r => r[3]), rows.map(r => r[4])])
export const notSearched = async (q: Queryable): Promise<number> => (await q.query('select 1 from runs_runs where not searched limit 1')).rows.length
export const searchSize = async (q: Queryable, me: string): Promise<unknown> => (await q.query("select count(*)::int as all, count(*) filter (where account_id=$1 and kind<>'title')::int as mine from runs_search", [me])).rows[0]
export const searchedChats = async (q: Queryable, me: string): Promise<{ id: string }[]> => (await q.query<{ id: string }>("select session_id as id from runs_search where account_id = $1 and session_id <> 'ses-reader00' group by session_id order by session_id", [me])).rows
export const keepIds = (q: Queryable, how: string): Promise<unknown> => q.query(`alter table runs_search ${['account_id', 'person_id', 'session_id', 'run_id', 'kind'].map(name => `alter column ${name} set storage ${how}`).join(', ')}`)
