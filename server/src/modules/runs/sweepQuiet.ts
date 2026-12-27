import type { Db } from '../../platform/index.ts'

const FINISHED = `('done', 'failed', 'stopped')`

const answeredLater = (chosen: (run: string) => string, same: string) => `
  select r.id from runs_runs r
  where r.work->>'quiet' = 'true' and ${chosen('r')} and r.state in ${FINISHED}
    and exists (
      select 1 from runs_runs later
      where later.account_id = r.account_id and later.work->>'quiet' = 'true' and ${chosen('later')}
        and later.work->>'repository' = r.work->>'repository' and ${same}
        and later.state in ${FINISHED} and later.n > r.n and (later.state = 'done' or r.state <> 'done')
    )`

const CHECKS = answeredLater(
  run => `${run}.work->>'action' = 'deliver' and ${run}.request_id like 'timer:%'`,
  `later.work->>'order' = r.work->>'order' and later.work->>'pullRequest' = r.work->>'pullRequest'`,
)

const COMPARISONS = answeredLater(
  run => `${run}.work->>'action' = 'compare' and ${run}.work->>'order' is null`,
  'later.machine_id = r.machine_id',
)

export const DELETE_OLD_QUIET = `with old as (
  delete from runs_runs r where r.id in (${CHECKS} union all ${COMPARISONS})
  returning r.id
), gone as (
  delete from runs_events e using old where e.run_id = old.id
)
select count(*)::int as count from old`

export async function sweepQuiet(db: Db): Promise<number> {
  const { rows } = await db.query<{ count: number }>(DELETE_OLD_QUIET)
  return rows[0]?.count ?? 0
}
