import type { Queryable } from '../../../platform/index.ts'

type Db = Pick<Queryable, 'query'>

export const changedNothing = (db: Db, run: string): Promise<unknown> => db.query(`update runs_runs set unfinished = '{"why":"nothing"}' where id = $1 and work->>'action' = 'build'`, [run])

export const boundTo = (db: Db, run: string, { machine, source }: { machine: string; source: string }): Promise<unknown> => db.query('update runs_runs set bound = $2 where id = $1', [run, JSON.stringify({ agent: 'claude', source, only: machine, prefer: machine, repository: null, lent: false })])

export async function asAnOlderServer<T>(db: Db, run: string, handOut: () => Promise<T>): Promise<T> {
  const { rows: [before] } = await db.query<{ resumed: unknown }>("select work->'resumed' as resumed from runs_runs where id = $1", [run])
  await db.query("update runs_runs set work = work - 'resumed' where id = $1", [run])
  const given = await handOut()
  await db.query("update runs_runs set work = jsonb_set(work, '{resumed}', $2) where id = $1", [run, JSON.stringify(before?.resumed)])
  return given
}

export const locksRun = (sql: string): boolean => sql.includes('from runs_runs') && sql.includes('for update')

export const setBuildPrompt = (db: Db, run: string, prompt: string): Promise<unknown> => db.query("update runs_runs set prompt = $2 where id = $1 and work->>'action' = 'build'", [run, prompt])
