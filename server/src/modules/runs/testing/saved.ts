import type { Queryable } from '../../../platform/index.ts'

export const changedNothing = (db: Pick<Queryable, 'query'>, run: string) => db.query(`update runs_runs set unfinished = '{"why":"nothing"}' where id = $1 and work->>'action' = 'build'`, [run])
