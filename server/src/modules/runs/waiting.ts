import { HttpError, newId, type AccountId, type Platform, type Queryable, type RunId, type Tx } from '../../platform/index.ts'
import type { WrittenBy } from './carried.ts'
import type { RunRow, StartInput } from './store.ts'

export type WaitingState = 'waiting' | 'started' | 'refused' | 'stopped'
export type WaitingMessage = {
  id: string; session: string; person: AccountId; from: string | null; writtenBy: WrittenBy | null; key: string; countsFor: string | null
  message: string; carries: RunId[]; sentAt: Date; state: WaitingState; run: RunId | null; reason: string | null
}
export type NewWaiting = Pick<WaitingMessage, 'session' | 'person' | 'from' | 'writtenBy' | 'key' | 'countsFor' | 'message' | 'carries'>
export type StartNext = { order: 'none'; owner: AccountId; session: string; after: RunId | null }

export type Line = {
  put(tx: Tx, accountId: AccountId, message: NewWaiting): Promise<{ message: WaitingMessage; isNew: boolean }>
  of(q: Queryable, accountId: AccountId, from: string): Promise<WaitingMessage[]>
  stop(tx: Tx, accountId: AccountId, ids: readonly string[], reason: string): Promise<string[]>
  begin(next: StartNext): Promise<void>
}

type Start = (accountId: AccountId, input: StartInput, options: { also(tx: Tx, run: { id: RunId }): Promise<void> }) => Promise<unknown>
type Deps = { platform: Pick<Platform, 'db' | 'clock' | 'outbox' | 'log'>; lock(tx: Tx, accountId: AccountId, session: string): Promise<unknown>; start: Start }

export const NEXT_TOPIC = 'runs.line.next'

const FIELDS = `id, session_id as session, person_id as person, from_session as "from", written_by as "writtenBy", request_key as key, counts_for as "countsFor", message, carries, sent_at as "sentAt", state, run_id as run, reason`
const FREE: ReadonlySet<RunRow['state']> = new Set(['done', 'failed', 'stopped'])

class NotNow extends Error {}

async function head(q: Queryable, accountId: AccountId, session: string): Promise<WaitingMessage | null> {
  const { rows } = await q.query<WaitingMessage>(`select ${FIELDS} from runs_waiting where account_id = $1 and session_id = $2 and state = 'waiting' order by n limit 1`, [accountId, session])
  return rows[0] ?? null
}

async function addNext(tx: Tx, { outbox, clock }: Pick<Platform, 'outbox' | 'clock'>, accountId: AccountId, session: string, after: RunId | null): Promise<void> {
  if (await head(tx, accountId, session)) await outbox.add(tx, NEXT_TOPIC, newId('next', clock.now().getTime()), { order: 'none', owner: accountId, session, after } satisfies StartNext)
}

export async function lineAfter(tx: Tx, platform: Pick<Platform, 'outbox' | 'clock'>, { id, state, account_id: accountId, session_id: session }: Pick<RunRow, 'id' | 'state' | 'account_id' | 'session_id'>): Promise<void> {
  if (state === 'done') await addNext(tx, platform, accountId, session, id)
}

export async function forgetLine(tx: Tx, accountId: AccountId, sessions: readonly string[], at: Date): Promise<void> {
  await tx.query(
    `update runs_waiting set message = '', reason = case when state = 'waiting' then 'chat_deleted' else reason end, ended_at = coalesce(ended_at, $3),
       state = case when state <> 'waiting' then state when session_id = any($2) then 'refused' else 'stopped' end
     where account_id = $1 and (session_id = any($2) or from_session = any($2))`,
    [accountId, sessions, at],
  )
}

type Newest = Pick<RunRow, 'id' | 'state' | 'kind' | 'issue_id' | 'document_id' | 'project_id'>

async function newest(q: Queryable, accountId: AccountId, session: string, { not = null, held = false }: { not?: RunId | null; held?: boolean } = {}): Promise<Newest | null> {
  const { rows } = await q.query<Newest>(
    `select id, state, kind, issue_id, document_id, project_id from runs_runs where account_id = $1 and session_id = $2 and turn is null and id is distinct from $3 order by n desc limit 1${held ? ' for update' : ''}`, [accountId, session, not])
  return rows[0] ?? null
}

export function createLine({ platform, lock, start }: Deps): Line {
  const { db, clock, log } = platform

  async function became(tx: Tx, accountId: AccountId, { id, session }: WaitingMessage, run: RunId, after: RunId | null): Promise<void> {
    if ((await head(tx, accountId, session))?.id !== id) throw new NotNow()
    const before = await newest(tx, accountId, session, { not: run })
    if ((before?.id ?? null) !== after || (before && !FREE.has(before.state))) throw new NotNow()
    const { rowCount } = await tx.query("update runs_waiting set state = 'started', run_id = $3, ended_at = $4 where account_id = $1 and id = $2 and state = 'waiting'", [accountId, id, run, clock.now()])
    if (!rowCount) throw new NotNow()
  }

  const goesOn = async (tx: Tx, accountId: AccountId, session: string): Promise<void> => {
    const last = await newest(tx, accountId, session, { held: true })
    if (!last || FREE.has(last.state)) await addNext(tx, platform, accountId, session, last?.id ?? null)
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
      if (known.state === 'waiting') await goesOn(tx, accountId, session)
      return { message: known, isNew: !!added }
    },

    async of(q, accountId, from) {
      return (await q.query<WaitingMessage>(`select ${FIELDS} from runs_waiting where account_id = $1 and from_session = $2 order by n`, [accountId, from])).rows
    },

    async stop(tx, accountId, ids, reason) {
      const { rows: sessions } = await tx.query<{ session: string }>("select distinct session_id as session from runs_waiting where account_id = $1 and id = any($2) and state = 'waiting' order by session_id", [accountId, ids])
      for (const { session } of sessions) await lock(tx, accountId, session)
      const { rows } = await tx.query<{ id: string }>("update runs_waiting set state = 'stopped', reason = $3, ended_at = $4 where account_id = $1 and id = any($2) and state = 'waiting' returning id", [accountId, ids, reason, clock.now()])
      return rows.map(({ id }) => id)
    },

    async begin({ owner: accountId, session, after }) {
      const one = await head(db, accountId, session)
      const last = await newest(db, accountId, session)
      if (!one || (last?.id ?? null) !== after) return
      const unlessChanged = (act: (tx: Tx) => Promise<unknown>) => db.tx(async tx => {
        await lock(tx, accountId, session)
        await act(tx)
        if (((await newest(tx, accountId, session))?.id ?? null) === after) await goesOn(tx, accountId, session)
      })
      try {
        await start(accountId, {
          sessionId: session, requestId: one.key, message: one.message, startedBy: one.person, carries: one.carries, ...(one.writtenBy && { writtenBy: one.writtenBy }),
          ...(last && { kind: last.kind === 'document' ? 'document' : 'chat', issueId: last.issue_id, documentId: last.document_id, projectId: last.project_id }),
        }, { also: (tx, run) => became(tx, accountId, one, run.id, after) })
      } catch (error) {
        if (error instanceof NotNow) return unlessChanged(async () => {})
        if (!(error instanceof HttpError) || error.status >= 500) throw error
        if (error.code === 'session_busy') {
          const now = await newest(db, accountId, session)
          if ((now?.id ?? null) === after && (!now || FREE.has(now.state))) throw error
          return
        }
        await unlessChanged(tx => tx.query("update runs_waiting set state = 'refused', reason = $3, ended_at = $4 where account_id = $1 and id = $2 and state = 'waiting'", [accountId, one.id, error.code, clock.now()]))
        log.warn('runs.line_not_started', { message: one.id, code: error.code })
      }
    },
  }
}
