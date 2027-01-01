import type { AccountId, Queryable, RunId, Tx } from '../../platform/index.ts'
import type { Progress } from './fromRuns.ts'
import { synthetic } from './work.ts'

export type Deleted = { session: string; person: AccountId; mainRun: RunId; number: number; title: string | null; each: boolean; unread: number; at: Date }

const GONE = 'gone_'
const says = (unread: number): string => ['was deleted by the person, so there will be no result.', unread > 0 && `It didn’t read ${unread === 1 ? 'the message' : `the ${unread} messages`} that you sent while it worked.`, 'Don’t start the same work again unless the person asks for it.'].filter(Boolean).join(' ')

export const goneRun = (session: string): RunId => `${GONE}${session}` as RunId
export const isDeleted = (run: string): boolean => run.startsWith(GONE)

export const deletedOf = async (q: Queryable, accountId: AccountId, mainSession: string): Promise<Deleted[]> => (await q.query<Deleted>(
  'select session_id as session, person_id as person, main_run as "mainRun", number, title, tell_each as each, unread, deleted_at as at from subagents_deleted where account_id = $1 and main_session = $2 order by number',
  [accountId, mainSession],
)).rows

export async function keepDeleted(tx: Tx, accountId: AccountId, mainSession: string, { session, person, mainRun, number, title, each, unread, at }: Deleted): Promise<void> {
  await tx.query('insert into subagents_deleted (account_id, main_session, session_id, person_id, main_run, number, title, tell_each, unread, deleted_at) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) on conflict do nothing', [accountId, mainSession, session, person, mainRun, number, title, each, unread, at])
}

export const deletedProgress = ({ session, person, unread, at }: Deleted): Progress =>
  synthetic({ id: goneRun(session), session, person, sentAt: at }, { state: 'stopped', waits: says(unread), endedAt: at })
