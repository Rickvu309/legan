import type { AccountId, RunId, Tx } from '../../platform/index.ts'
import type { StoppedBy } from './store.ts'

export const mainStopped = (sub: { mainStop?: RunId | null; stoppedBy: StoppedBy | null }) => !!sub.mainStop || sub.stoppedBy === 'with_main'

export async function stopWithMain(tx: Tx, accountId: AccountId, main: RunId | undefined, starts: RunId[], stopped: RunId[]) {
  if (!starts.length) return
  await tx.query(
    `update subagents_starts set stopped_by = 'with_main',
       main_stop_run = coalesce($3, main_run),
       stop_actor = case when run_id = any($4) then 'with_main' else stopped_by end
     where account_id = $1 and run_id = any($2) and (main_stop_run is null or run_id = any($4))`,
    [accountId, starts, main, stopped])
}
