import type { RunSpec } from '../../machines/index.ts'
import type { Bench } from './bench.ts'

export const sentBefore = (s: Pick<Bench, 'platform' | 'me'>, main: RunSpec, n: number) => s.platform.db.query(
  `insert into subagents_asks (account_id, main_session, request_key, started_by, main_run, request_run, asked_session, talk, run_id, created_at)
   select $1, 'ses-earlier0', 'earlier-' || n, $1, $2, $2, 'ses-other000', 'ask-earlier', 'run-earlier-' || n, now() from generate_series(1, $3::int) n`, [s.me, main.id, n])
