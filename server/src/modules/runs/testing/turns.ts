import type { AccountId, Db, RunId } from '../../../platform/index.ts'

export type Turn = { id: RunId; state: string; request: string; message: string; prompt: string; reason: string | null; mode: string; web: boolean; note: string | null; chosen: string[]; only: string | null }

export const turnsIn = async (db: Db, account: AccountId, session: string): Promise<Turn[]> =>
  (await db.query<Turn>("select id, state, request_id as request, message, prompt, reason, mode, web, note, chosen, bound->>'only' as only from runs_runs where account_id = $1 and session_id = $2 order by n", [account, session])).rows

export async function markWaiting(db: Db, run: RunId, cause: string, reason: string): Promise<void> {
  await db.query('update runs_runs set queued_cause = $2, queued_reason = $3 where id = $1', [run, cause, reason])
}

export async function loseMemory(db: Db): Promise<void> {
  await db.query('update runs_runs set agent_session_id = null, resume_session_id = null')
}

export async function markStopped(db: Db, run: RunId, state: 'stopped' | 'done'): Promise<void> {
  await db.query('update runs_runs set state = $2, stop_requested_at = coalesce(ended_at, created_at), ended_at = coalesce(ended_at, created_at) where id = $1', [run, state])
}

const CHANGES = {
  'asked by Legan': "agreed = 'asked'",
  'outside': "mode = 'outside', web = false",
  'withdrawn': "state = 'stopped', reason = 'withdrawn', ended_at = created_at",
}

export async function change(db: Db, run: RunId, to: keyof typeof CHANGES): Promise<void> {
  await db.query(`update runs_runs set ${CHANGES[to]} where id = $1`, [run])
}

export async function changeError(db: Db, run: RunId, error: string): Promise<void> {
  await db.query('update runs_runs set error = $2 where id = $1', [run, error])
}
