import type { AccountId, Platform, RunId } from '../../../platform/index.ts'

type Given = { id: string; person: AccountId; main: string; asked: string; run: RunId; message: string }

export async function wantsToAsk({ db, clock }: Pick<Platform, 'db' | 'clock'>, { id, person, main, asked, run, message }: Given): Promise<void> {
  await db.query(
    `insert into subagents_wishes (id, account_id, person_id, main_session, asked_session, kind, message, main_run, request_run, agent, created_at) values ($1, $2, $2, $3, $4, 'ask', $5, $6, $6, 'claude', $7)`,
    [id, person, main, asked, message, run, clock.now()],
  )
}
