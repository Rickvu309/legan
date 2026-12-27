import type { Queryable } from '../../../platform/index.ts'

export const forgetEnds = async (db: Queryable): Promise<void> => {
  await db.query("delete from runs_events where type = 'done'")
}

export const forgetRuns = async (db: Queryable): Promise<void> => {
  await db.query('delete from runs_events')
  await db.query('delete from runs_runs')
}

export const keptEvents = async (db: Queryable, runId: string): Promise<string[]> =>
  (await db.query<{ type: string }>('select type from runs_events where run_id = $1 order by seq', [runId])).rows.map(({ type }) => type)
