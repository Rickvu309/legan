import type { AccountId, Platform, RunId } from '../../../platform/index.ts'
import { createStore, talkOf } from '../store.ts'

type Given = { id: string; person: AccountId; main: string; asked: string; run: RunId; message: string }

export async function wantsToAsk({ db, clock }: Pick<Platform, 'db' | 'clock'>, { id, person, main, asked, run, message }: Given): Promise<void> {
  await db.query(
    `insert into subagents_wishes (id, account_id, person_id, main_session, asked_session, kind, message, main_run, request_run, agent, created_at) values ($1, $2, $2, $3, $4, 'ask', $5, $6, $6, 'claude', $7)`,
    [id, person, main, asked, message, run, clock.now()],
  )
}

type Asked = { person: AccountId; main: string; asked: string; by: RunId; run: RunId }

export async function hasAsked(platform: Platform, { person, main, asked, by, run }: Asked): Promise<string> {
  const talk = talkOf(main, asked)
  await platform.db.tx(tx => createStore(platform).addAsk(tx, person, { mainSession: main, key: 'asked', startedBy: person, mainRun: by, requestRun: by, asked, talk, run, at: platform.clock.now() }))
  return talk
}
