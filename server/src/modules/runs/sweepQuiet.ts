import type { Db } from '../../platform/index.ts'

export const DELETE_OLD_QUIET = `with old as (
  delete from runs_runs r
  where r.work->>'quiet' = 'true' and r.work->>'action' = 'deliver' and r.request_id like 'timer:%'
    and r.state in ('done', 'failed', 'stopped')
    and exists (
      select 1 from runs_runs later
      where later.account_id = r.account_id and later.work->>'quiet' = 'true' and later.request_id like 'timer:%'
        and later.work->>'order' = r.work->>'order' and later.work->>'repository' = r.work->>'repository' and later.work->>'pullRequest' = r.work->>'pullRequest'
        and later.state in ('done', 'failed', 'stopped') and later.n > r.n and (later.state = 'done' or r.state <> 'done')
    )
  returning r.id
), gone as (
  delete from runs_events e using old where e.run_id = old.id
)
select count(*)::int as count from old`

export async function sweepQuiet(db: Db): Promise<number> {
  const { rows } = await db.query<{ count: number }>(DELETE_OLD_QUIET)
  return rows[0]?.count ?? 0
}
