import type { AccountId, Queryable, RunId, Tx } from '../../platform/index.ts'
import type { What } from './decide.ts'

export type Brought = What | 'held'
export const NOT_WOKEN = 'not_woken'
export type ToldRow = { run: RunId; what: Brought | 'asked_person' | 'waits' | 'reported' | 'long_wait' | 'had_text' | typeof NOT_WOKEN; at: Date; times: number; toldIn: RunId | null; hasWords: boolean }

export async function toldOf(q: Queryable, accountId: AccountId, mainSession: string): Promise<ToldRow[]> {
  const { rows } = await q.query<ToldRow>('select sub_run as run, what, told_in as "toldIn", has_words as "hasWords", told_at as at, times from subagents_told where account_id = $1 and main_session = $2', [accountId, mainSession])
  return rows
}

export async function wordsIn(q: Queryable, accountId: AccountId, turns: readonly RunId[]): Promise<{ run: RunId; behind: RunId }[]> {
  const { rows } = await q.query<{ run: RunId; behind: RunId }>('select told_in as run, sub_run as behind from subagents_brought where account_id = $1 and told_in = any($2)', [accountId, turns])
  return rows
}

export async function leaveOut(tx: Tx, accountId: AccountId, mainSession: string, toldIn: RunId, runs: readonly string[]): Promise<void> {
  await tx.query('update subagents_told set has_words = false where account_id = $1 and main_session = $2 and told_in = $3 and sub_run = any($4)', [accountId, mainSession, toldIn, runs])
  await tx.query('delete from subagents_brought where account_id = $1 and told_in = $2 and sub_run = any($3)', [accountId, toldIn, runs])
}

export async function dropHad(tx: Tx, accountId: AccountId, mainSession: string, toldIn: readonly RunId[], runs: readonly string[] | null = null): Promise<RunId[]> {
  const { rows } = await tx.query<{ run: RunId }>("delete from subagents_told where account_id = $1 and main_session = $2 and told_in = any($3) and ($4::text[] is null or sub_run = any($4)) and what = 'had_text' returning sub_run as run", [accountId, mainSession, toldIn, runs])
  return rows.map(({ run }) => run)
}

export async function tellAnew(tx: Tx, accountId: AccountId, mainSession: string, run: RunId, what: What): Promise<void> {
  await tx.query('delete from subagents_told where account_id = $1 and main_session = $2 and sub_run = $3 and what = $4', [accountId, mainSession, run, what])
}

export async function tell(tx: Tx, accountId: AccountId, mainSession: string, toldIn: RunId | null, told: readonly { run: RunId; what: string; hasWords: boolean; times?: number }[], at: Date): Promise<void> {
  if (told.length) await tx.query(
    `insert into subagents_told (account_id, main_session, sub_run, what, told_in, has_words, told_at, times)
     select $1, $2, t.run, t.what, $3, t."hasWords", $4, coalesce(t.times, 1) from jsonb_to_recordset($5) t (run text, what text, "hasWords" boolean, times int)
     on conflict (account_id, main_session, sub_run, what) do update set told_in = excluded.told_in, has_words = excluded.has_words, told_at = excluded.told_at, times = excluded.times`,
    [accountId, mainSession, toldIn, at, JSON.stringify(told)],
  )
  const brought = told.flatMap(({ run, hasWords }) => (hasWords ? [run] : []))
  if (toldIn && brought.length) await tx.query('insert into subagents_brought (account_id, main_session, told_in, sub_run) select $1, $2, $3, unnest($4::text[]) on conflict do nothing', [accountId, mainSession, toldIn, brought])
}
