import type { AccountId, Db } from '../../../platform/index.ts'

export type Seed = readonly [id: string, session: string, message: string, answer: string, at: Date]

export const seedRuns = (db: Pick<Db, 'query'>, who: AccountId, rows: readonly Seed[]): Promise<unknown> =>
  db.query(`insert into runs_runs (id,account_id,session_id,agent,message,prompt,inputs,folder,state,created_at,ended_at,result_text,started_by,mode,web) select u.i,$1,u.s,'claude',u.m,'','[]','f','done',u.a,u.a,u.r,$1,'work',true from unnest($2::text[],$3::text[],$4::text[],$5::text[],$6::timestamptz[]) u(i,s,m,r,a)`, [who, rows.map(r => r[0]), rows.map(r => r[1]), rows.map(r => r[2]), rows.map(r => r[3]), rows.map(r => r[4])])

export const unsearched = async (db: Pick<Db, 'query'>): Promise<number> => (await db.query('select 1 from runs_runs where not searched limit 1')).rows.length

export const searched = async (db: Pick<Db, 'query'>, who: AccountId): Promise<unknown> =>
  (await db.query("select count(*)::int as all, count(*) filter (where account_id=$1 and kind<>'title')::int as mine from runs_search", [who])).rows[0]

export const chatsOf = async (db: Pick<Db, 'query'>, who: AccountId): Promise<string[]> =>
  (await db.query<{ id: string }>("select distinct session_id as id from runs_search where account_id = $1 and session_id <> 'ses-reader00'", [who])).rows.map(row => row.id)
