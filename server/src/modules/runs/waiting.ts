import { HttpError, newId, type AccountId, type Platform, type Queryable, type RunId, type Tx } from '../../platform/index.ts'
import type { WrittenBy } from './carried.ts'
import type { RunRow, StartInput } from './store.ts'

export type WaitingState = 'waiting' | 'started' | 'refused' | 'stopped'
export type WaitingMessage = {
  id: string; session: string; person: AccountId; from: string | null; writtenBy: WrittenBy | null; key: string; countsFor: string | null
  message: string; carries: RunId[]; sentAt: Date; state: WaitingState; run: RunId | null; reason: string | null
}
export type NewWaiting = Pick<WaitingMessage, 'session' | 'person' | 'from' | 'writtenBy' | 'key' | 'countsFor' | 'message' | 'carries'>
export type StartNext = { order: 'none'; owner: AccountId; message: string }

export type Line = {
  put(tx: Tx, accountId: AccountId, message: NewWaiting): Promise<{ message: WaitingMessage; isNew: boolean }>
  of(q: Queryable, accountId: AccountId, from: string): Promise<WaitingMessage[]>
  stop(tx: Tx, accountId: AccountId, ids: readonly string[], reason: string): Promise<string[]>
}

type Start = (accountId: AccountId, input: StartInput, options: { also(tx: Tx, run: { id: RunId }): Promise<void> }) => Promise<unknown>
type Deps = { platform: Pick<Platform, 'db' | 'clock' | 'outbox' | 'log'>; lock(tx: Tx, accountId: AccountId, session: string): Promise<unknown>; start: Start }

export const NEXT_TOPIC = 'runs.line.next'

const FIELDS = `id, session_id as session, person_id as person, from_session as "from", written_by as "writtenBy", request_key as key, counts_for as "countsFor", message, carries, sent_at as "sentAt", state, run_id as run, reason`
const FREE: ReadonlySet<RunRow['state']> = new Set(['done', 'failed', 'stopped'])

class NotNow extends Error {}

async function head(q: Queryable, accountId: AccountId, session: string): Promise<string | null> {
  const { rows } = await q.query<{ id: string }>("select id from runs_waiting where account_id = $1 and session_id = $2 and state = 'waiting' order by n limit 1", [accountId, session])
  return rows[0]?.id ?? null
}

async function addNext(tx: Tx, { outbox, clock }: Pick<Platform, 'outbox' | 'clock'>, accountId: AccountId, session: string): Promise<void> {
  const next = await head(tx, accountId, session)
  if (next) await outbox.add(tx, NEXT_TOPIC, newId('next', clock.now().getTime()), { order: 'none', owner: accountId, message: next } satisfies StartNext)
}

export async function lineAfter(tx: Tx, platform: Pick<Platform, 'outbox' | 'clock'>, { state, account_id: accountId, session_id: session }: Pick<RunRow, 'state' | 'account_id' | 'session_id'>): Promise<void> {
  if (state === 'done') await addNext(tx, platform, accountId, session)
}

export async function forgetLine(tx: Tx, accountId: AccountId, sessions: readonly string[], at: Date): Promise<void> {
  await tx.query(
    `update runs_waiting set message = '', reason = case when state = 'waiting' then 'chat_deleted' else reason end, ended_at = coalesce(ended_at, $3),
       state = case when state <> 'waiting' then state when session_id = any($2) then 'refused' else 'stopped' end
     where account_id = $1 and (session_id = any($2) or from_session = any($2))`,
    [accountId, sessions, at],
  )
}

async function isFree(tx: Tx, accountId: AccountId, session: string): Promise<boolean> {
  const { rows: [last] } = await tx.query<Pick<RunRow, 'state'>>('select state from runs_runs where account_id = $1 and session_id = $2 and turn is null order by n desc limit 1 for update', [accountId, session])
  return !last || FREE.has(last.state)
}

export function createLine({ platform, lock, start }: Deps): Line & { begin(next: StartNext): Promise<void> } {
  const { db, clock, log } = platform

  async function became(tx: Tx, accountId: AccountId, { id, session }: WaitingMessage, run: RunId): Promise<void> {
    if (await head(tx, accountId, session) !== id) throw new NotNow()
    const { rows: [before] } = await tx.query<Pick<RunRow, 'state'>>('select state from runs_runs where account_id = $1 and session_id = $2 and turn is null and id <> $3 order by n desc limit 1', [accountId, session, run])
    if (before && !FREE.has(before.state)) throw new NotNow()
    const { rowCount } = await tx.query("update runs_waiting set state = 'started', run_id = $3, ended_at = $4 where account_id = $1 and id = $2 and state = 'waiting'", [accountId, id, run, clock.now()])
    if (!rowCount) throw new NotNow()
  }

  return {
    async put(tx, accountId, { session, person, from, writtenBy, key, countsFor, message, carries }) {
      await lock(tx, accountId, session)
      const { rows: [added] } = await tx.query<WaitingMessage>(
        `insert into runs_waiting (id, account_id, session_id, person_id, from_session, written_by, request_key, counts_for, message, carries, sent_at)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) on conflict (account_id, request_key) do nothing returning ${FIELDS}`,
        [newId('wait', clock.now().getTime()), accountId, session, person, from, writtenBy && JSON.stringify(writtenBy), key, countsFor, message, carries, clock.now()],
      )
      const { rows: [known] } = added ? { rows: [added] } : await tx.query<WaitingMessage>(`select ${FIELDS} from runs_waiting where account_id = $1 and request_key = $2`, [accountId, key])
      if (!known || known.person !== person || known.session !== session) throw new HttpError(404, 'not_found', 'Not found.')
      if (known.state === 'waiting' && await isFree(tx, accountId, session)) await addNext(tx, platform, accountId, session)
      return { message: known, isNew: !!added }
    },

    async of(q, accountId, from) {
      return (await q.query<WaitingMessage>(`select ${FIELDS} from runs_waiting where account_id = $1 and from_session = $2 order by n`, [accountId, from])).rows
    },

    async stop(tx, accountId, ids, reason) {
      const { rows } = await tx.query<{ id: string }>("update runs_waiting set state = 'stopped', reason = $3, ended_at = $4 where account_id = $1 and id = any($2) and state = 'waiting' returning id", [accountId, ids, reason, clock.now()])
      return rows.map(({ id }) => id)
    },

    async begin({ owner: accountId, message: id }) {
      const { rows: [one] } = await db.query<WaitingMessage>(`select ${FIELDS} from runs_waiting where account_id = $1 and id = $2 and state = 'waiting'`, [accountId, id])
      if (!one) return
      const { rows: [last] } = await db.query<Pick<RunRow, 'kind' | 'issue_id' | 'document_id' | 'project_id'>>('select kind, issue_id, document_id, project_id from runs_runs where account_id = $1 and session_id = $2 and turn is null order by n desc limit 1', [accountId, one.session])
      try {
        await start(accountId, {
          sessionId: one.session, requestId: one.key, message: one.message, startedBy: one.person, carries: one.carries, ...(one.writtenBy && { writtenBy: one.writtenBy }),
          ...(last && { kind: last.kind === 'document' ? 'document' : 'chat', issueId: last.issue_id, documentId: last.document_id, projectId: last.project_id }),
        }, { also: (tx, run) => became(tx, accountId, one, run.id) })
      } catch (error) {
        if (error instanceof NotNow || (error instanceof HttpError && error.code === 'session_busy')) return
        if (!(error instanceof HttpError) || error.status >= 500) throw error
        await db.query("update runs_waiting set state = 'refused', reason = $3, ended_at = $4 where account_id = $1 and id = $2 and state = 'waiting'", [accountId, id, error.code, clock.now()])
        log.warn('runs.line_not_started', { message: id, code: error.code })
      }
    },
  }
}
