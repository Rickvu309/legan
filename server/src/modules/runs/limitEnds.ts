import type { MachinesHandle } from '../machines/index.ts'

type Read = Parameters<MachinesHandle['limitEnds']>[0]

export const limitEnds: Read = async (q, accountId, since) => {
  const { rows } = await q.query<Awaited<ReturnType<Read>>[number]>(
    `select distinct on (source, plan_limit->>'window') source, plan_limit->>'window' as window, plan_limit->>'resetsAt' as "resetsAt", ended_at as at
     from runs_runs where account_id = $1 and ended_at > $2 and state = 'failed' and reason = 'plan_limit' and plan_limit->>'resetsAt' is not null and source is not null and source not like '%/hub/%'
     order by source, plan_limit->>'window', ended_at desc`,
    [accountId, since],
  )
  return rows
}
