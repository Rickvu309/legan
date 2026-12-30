import type { AccountId, Queryable, RunId, Tx } from '../../platform/index.ts'
import type { What } from './decide.ts'

export type Brought = What | 'held'
export type ToldRow = { run: RunId; what: Brought | 'asked_person' | 'waits' | 'reported'; at: Date; toldIn: RunId | null; hasWords: boolean }

export async function toldOf(q: Queryable, accountId: AccountId, mainSession: string): Promise<ToldRow[]> {
  const { rows } = await q.query<ToldRow>('select sub_run as run, what, told_in as "toldIn", has_words as "hasWords", told_at as at from subagents_told where account_id = $1 and main_session = $2', [accountId, mainSession])
  return rows
}

export async function tell(tx: Tx, accountId: AccountId, mainSession: string, toldIn: RunId | null, told: readonly { run: RunId; what: string; hasWords: boolean }[], at: Date): Promise<void> {
  if (told.length) await tx.query(
    `insert into subagents_told (account_id, main_session, sub_run, what, told_in, has_words, told_at)
     select $1, $2, t.run, t.what, $3, t."hasWords", $4 from jsonb_to_recordset($5) t (run text, what text, "hasWords" boolean)
     on conflict (account_id, main_session, sub_run, what) do update set told_in = excluded.told_in, has_words = excluded.has_words, told_at = excluded.told_at`,
    [accountId, mainSession, toldIn, at, JSON.stringify(told)],
  )
}
