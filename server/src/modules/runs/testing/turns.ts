import type { RunMove } from '../../../../../shared/index.ts'
import { readFileSync } from 'node:fs'
import { HttpError, type AccountId, type Db, type Queryable, type RunId, type Tx } from '../../../platform/index.ts'

export const LINE_ENDS = JSON.parse(readFileSync(new URL('../lineEnds.json', import.meta.url), 'utf8')) as readonly string[]

export async function addTurns(q: Queryable, sessionId: string, turns: readonly (readonly [message: string, answer: string])[]): Promise<void> {
  await q.query(
    `insert into runs_runs (id, account_id, session_id, agent, message, prompt, inputs, folder, state, created_at, ended_at, result_text, started_by, mode, web, searched)
     select r.id || '-' || one.place, r.account_id, r.session_id, r.agent, one.message, '', '[]', 'f', 'done', r.created_at, r.created_at, one.answer, r.started_by, r.mode, r.web, false
     from (select * from runs_runs where session_id = $1 order by n limit 1) r, unnest($2::text[], $3::text[]) with ordinality as one(message, answer, place) order by one.place`,
    [sessionId, turns.map(turn => turn[0]), turns.map(turn => turn[1])],
  )
}

export async function heldWeb(q: Queryable, runId: RunId): Promise<{ web: boolean | null; note: string | null } | undefined> {
  return (await q.query<{ web: boolean | null; note: string | null }>('select web, note from runs_runs where id = $1', [runId])).rows[0]
}

export type Turn = { id: RunId; state: string; request: string; message: string; prompt: string; reason: string | null; mode: string; web: boolean; note: string | null; chosen: string[]; only: string | null; source: string | null; account: string | null; picked: { source: string; account?: string } | null }

export const turnsIn = async (db: Queryable, account: AccountId, session: string): Promise<Turn[]> =>
  (await db.query<Turn>("select id, state, request_id as request, message, prompt, reason, mode, web, note, chosen, bound->>'only' as only, source, bound->>'account' as account, picked_account as picked from runs_runs where account_id = $1 and session_id = $2 order by n", [account, session])).rows

export async function markWaiting(db: Db, run: RunId, cause: string, reason: string): Promise<void> {
  await db.query('update runs_runs set queued_cause = $2, queued_reason = $3 where id = $1', [run, cause, reason])
}

export async function markMoving(db: Db, run: RunId, state: 'running' | 'stopping' | 'stopped', moving: RunMove | null): Promise<void> {
  await db.query('update runs_runs set state = $2, moving = $3 where id = $1', [run, state, moving && JSON.stringify(moving)])
}

export async function agedChats(db: Db, sessions: readonly string[]): Promise<void> {
  await db.query("update runs_search set at = at - interval '1 day' where session_id = any($1)", [sessions])
}

export async function wentOnWithout(db: Db, run: RunId, earlier: RunId): Promise<void> {
  await db.query('update runs_runs set without = array[$2] where id = $1', [run, earlier])
}

export async function giveRecord(db: Db, run: RunId, id: string): Promise<void> {
  await db.query("update runs_runs set given = coalesce(given, '{}') || $2::text where id = $1", [run, id])
}

export async function loseMemory(db: Db): Promise<void> {
  await db.query('update runs_runs set agent_session_id = null, resume_session_id = null')
}

export async function forgetComputer(db: Db, run: RunId): Promise<void> {
  await db.query('update runs_runs set claimed_by = null where id = $1', [run])
}

export async function markStopped(db: Db, run: RunId, state: 'stopped' | 'done'): Promise<void> {
  await db.query('update runs_runs set state = $2, stop_requested_at = coalesce(ended_at, created_at), ended_at = coalesce(ended_at, created_at) where id = $1', [run, state])
}

const CHANGES = {
  'asked by Legan': "agreed = 'asked'",
  'far away': "project_id = 'far'",
  'from outside with the web': "mode = 'outside', web = true",
  'outside': "mode = 'outside', web = false",
  'withdrawn': "state = 'stopped', reason = 'withdrawn', ended_at = created_at",
}

export async function change(db: Db, run: RunId, to: keyof typeof CHANGES): Promise<void> {
  await db.query(`update runs_runs set ${CHANGES[to]} where id = $1`, [run])
}

export async function changeError(db: Db, run: RunId, error: string): Promise<void> {
  await db.query('update runs_runs set error = $2 where id = $1', [run, error])
}

export type AskRow = { state: string; reason: string | null; prompt: string; message: string; mode: string; used: boolean | null; saw: boolean | null; read: string[] | null; all: string }

export const askRowOf = async (q: Queryable, run: RunId): Promise<AskRow> =>
  (await q.query<AskRow>('select state, reason, prompt, message, mode, used_web as used, saw_chats as saw, read_runs as read, row_to_json(r)::text as all from runs_runs r where id = $1', [run])).rows[0]!

export async function markUsedWeb(db: Db, run: RunId): Promise<void> {
  await db.query('update runs_runs set used_web = true where id = $1', [run])
}

export function startSays(db: Db, code: string, text = ''): () => void {
  const { tx } = db
  db.tx = async <R>(...[work, ...more]: Parameters<typeof tx<R>>) => tx<R>(async held => {
    const query = held.query.bind(held)
    held.query = ((sql: string, values?: unknown[]) => {
      if (String(sql).includes('insert into runs_runs') && values?.some(value => typeof value === 'string' && value.includes(text))) throw new HttpError(409, code, 'No.')
      return query(sql, values)
    }) as typeof held.query
    return work(held)
  }, ...more)
  return () => { db.tx = tx }
}

export async function deleteTurn(db: Db, run: RunId): Promise<void> {
  await db.query('delete from runs_runs where id = $1', [run])
}

export async function markOutside(db: Db, run: RunId, outside: boolean): Promise<void> {
  await db.query('update runs_runs set mode = $2, web = $3 where id = $1', [run, outside ? 'outside' : 'work', !outside])
}

export const ADDS_TURN = /^\s*insert into runs_runs\b/
export const LOOKS_FOR_A_STOP = /from runs_runs wrote join/
export const CHANGES_TURN = /update runs_runs set/
export const TAKES_BACK = /set state = 'queued', lease_hash = null, lease_expires_at = null/
export const HOLDS_FOR_REPORT = /from runs_runs where id = \$1 and account_id = \$2 and claimed_by = \$3 for update/
export const READS_LINE_REQUEST = 'from runs_waiting where account_id = $1 and request_key = $2'
export const WRITES_LINE = /^\s*(?:update|insert into|delete from) runs_waiting\b/

export const messagesKept = async (q: Queryable): Promise<string[]> => (await q.query<{ message: string }>('select message from runs_waiting order by n')).rows.map(({ message }) => message)

export const ownWordsKept = async (q: Queryable): Promise<string> => JSON.stringify((await q.query('select message, sent, said from runs_waiting where from_session is null order by n')).rows)

export async function waitsStill(q: Queryable, message: string): Promise<void> {
  await q.query("update runs_waiting set state = 'waiting', message = $1, reason = null, ended_at = null", [message])
}

export async function endRun(db: Db, run: RunId, end: { state: 'queued' | 'done' | 'waiting_input'; text?: string; question?: string; work?: object }): Promise<void> {
  await db.query('update runs_runs set state = $2, result_text = $3, question = $4, work = coalesce($5::jsonb, work), ended_at = created_at where id = $1', [run, end.state, end.text ?? null, end.question ?? null, end.work ? JSON.stringify(end.work) : null])
}

export async function givenToAnother(db: Db, session: string, person: string): Promise<void> {
  await db.query('update runs_runs set started_by = $2 where session_id = $1', [session, person])
}

export async function repeatAsk(db: Db, count: number, messageOf: (i: number) => string): Promise<string[]> {
  const messages = Array.from({ length: count }, (_, i) => messageOf(i + 1))
  const { rows } = await db.query<{ id: string }>(
    `insert into runs_runs select (jsonb_populate_record(r, jsonb_build_object('id', r.id || '-' || i, 'request_id', r.id || '-' || i, 'n', r.n + 1000 + i, 'message', again.message))).*
     from runs_runs r, unnest($1::text[]) with ordinality again(message, i) where r.ask is not null order by i returning id`, [messages])
  return rows.map(({ id }) => id)
}

export const seenByEarlierServer = async (q: Queryable, session: string): Promise<string[]> =>
  (await q.query<{ id: string }>("select id from runs_waiting where session_id = $1 and state = 'waiting' order by n", [session])).rows.map(({ id }) => id)

export async function stopByEarlierServer(q: Queryable, run: string, state: 'stopping' | 'stopped', at: Date): Promise<void> {
  await q.query("update runs_runs set state = $2::text, stop_requested_at = $3::timestamptz, ended_at = case when $2::text = 'stopped' then $3::timestamptz end, lease_hash = case when $2::text = 'stopping' then lease_hash end where id = $1", [run, state, at])
}

export async function leftByEarlierServer(q: Queryable, id: string, message: string, after: RunId): Promise<void> {
  await q.query("update runs_waiting set state = 'own_waiting', message = $2, sent = '{}', reason = null, ended_at = null, starts_after = $3 where id = $1", [id, message, after])
}

export async function endedByEarlierServer(q: Queryable, session: string): Promise<void> {
  await q.query('update runs_waiting set starts_after = null where session_id = $1', [session])
}

export type Inside = { sent?: object; state?: string; from?: string | null; person?: AccountId; at?: Date }

export async function writeInside(q: Queryable, run: RunId | string, message: string, { sent, state = 'read', from = null, person, at }: Inside = {}): Promise<string> {
  const { rows: [row] } = await q.query<{ id: string }>(
    `insert into runs_waiting (id, account_id, session_id, person_id, from_session, request_key, message, sent, sent_at, state, run_id, handed_at, ended_at)
     select 'wait_' || gen_random_uuid(), account_id, session_id, coalesce($3, started_by, account_id), $4, 'key_' || gen_random_uuid(), $2, coalesce($7, case when $5 = 'read' then null else '{}'::jsonb end), created_at, $5, id, created_at, case when $5 = 'read' then coalesce($6, ended_at, created_at) end
     from runs_runs where id = $1 returning id`, [run, message, person ?? null, from, state, at ?? null, sent ? JSON.stringify(sent) : null])
  return row!.id
}

export const insideOf = async (q: Queryable): Promise<{ message: string; state: string; reason: string | null; sent: unknown; leaves: boolean }[]> =>
  (await q.query<{ message: string; state: string; reason: string | null; sent: unknown; leaves: boolean }>('select message, state, reason, sent, leaves_at is not null as leaves from runs_waiting order by n')).rows

export async function turnEndedByEarlierServer(q: Queryable, run: string, at: Date): Promise<void> {
  await q.query("update runs_runs set state = 'done', result_text = 'So', ended_at = $2, lease_expires_at = null where id = $1", [run, at])
}

export const keepsFreshStart = async (q: Queryable, run: string): Promise<boolean> => (await q.query('select 1 from runs_runs where id = $1 and fresh_prompt is not null', [run])).rowCount === 1

export const whileTurnHeld = <T>(db: Db, run: string, act: (tx: Tx) => Promise<T>): Promise<T> => db.tx(async tx => {
  await tx.query('select id from runs_runs where id = $1 for update', [run])
  return act(tx)
})

export const whileMessageHeld = <T>(db: Db, id: string, act: () => Promise<T>): Promise<T> => db.tx(async tx => {
  await tx.query('select 1 from runs_waiting where id = $1 for update', [id])
  return act()
})

export const ENDS_A_WAITING_MESSAGE = /update runs_waiting set state = 'stopped', reason = \$3/

export function keepsWaitingLikeAnEarlierServer(db: Db): void {
  const { tx } = db
  db.tx = <R>(...[work, ...more]: Parameters<typeof tx<R>>) => tx<R>(held => {
    const query = held.query.bind(held)
    held.query = (async (sql: string, values?: unknown[]) => (/update runs_waiting set state = 'stopped', reason = \$4/.test(sql) ? { rows: [], rowCount: 0 } : query(sql, values))) as typeof held.query
    return work(held)
  }, ...more)
}

export const LINE_OF_A_CHAT = /from runs_waiting where account_id = \$1 and from_session = \$2 order by n/
export const CHATS_TO_STOP = /select distinct session_id as id from runs_runs/
export const HOLDS_TURNS = /from runs_runs where account_id = \$1 and id = any\(\$2\) order by n for update/
export const TURNS_MAY_CHANGE = /r\.chosen <> '\[\]'/
export const CHANGES_A_TURN = /^\s*update runs_runs set/
export const LOCKS_CHATS = /from unnest\(\$1::text\[\]\) as chat\(session\)/

export async function giveResults(db: Queryable, run: RunId, files: readonly { fileId: string; path: string; document?: string }[]): Promise<void> {
  await db.query('update runs_runs set result_files = $2 where id = $1', [run, JSON.stringify(files)])
}

export const allMadeIn = async (db: Queryable, run: RunId): Promise<void> => void await db.query('update runs_artifacts set run_id = $1', [run])

export const givenOf = async (db: Queryable, run: RunId): Promise<string[]> => (await db.query<{ given: string[] }>('select given from runs_runs where id = $1', [run])).rows[0]!.given

export async function markChatDeleted(q: Queryable, id: string): Promise<void> {
  await q.query("update runs_waiting set state = 'refused', reason = 'chat_deleted', sent = null, message = '', ended_at = sent_at where id = $1", [id])
}

export async function readAt(q: Queryable, id: string): Promise<string | undefined> {
  const { rows } = await q.query<{ at: Date }>("select ended_at as at from runs_waiting where id = $1 and state = 'read'", [id])
  return rows[0]?.at.toISOString()
}

export const signInOf = async (q: Queryable, run: RunId): Promise<string | null> => (await q.query<{ account: string | null }>('select sign_in as account from runs_runs where id = $1', [run])).rows[0]!.account

export async function setReach(q: Queryable, run: string, mode: 'work' | 'outside', web: boolean): Promise<void> {
  await q.query('update runs_runs set mode = $2, web = $3 where id = $1', [run, mode, web])
}

export const readsAlone = async (q: Queryable, run: string): Promise<void> => void await q.query("update runs_runs set read = '{}' where id = $1", [run])

export type Marks = { used: boolean | null; saw: boolean; read: string[]; given: string[]; carried: string[]; kinds: Record<string, string[]> }
export const clearMarks = async (db: Db, run: string): Promise<void> => void await db.query("update runs_runs set used_web = null, saw_chats = false, read_runs = '{}', given = '{}', kinds = null where id = $1", [run])

export const addMarks = async (q: Queryable, run: string, own: { given: string; quoted: string }): Promise<void> => void await q.query(
  `update runs_runs set used_web = true, given = given || $2::text, kinds = coalesce(kinds, '{}') || jsonb_build_object($2::text, '["documents"]'::jsonb), quote = coalesce(quote, '[]') || jsonb_build_array(jsonb_build_object('run', $3::text, 'document', null, 'carried', true)) where id = $1`, [run, own.given, own.quoted])

export const addGiven = async (q: Queryable, run: string, id: string, kind: string): Promise<void> => void await q.query(
  `update runs_runs set given = given || $2::text, kinds = coalesce(kinds, '{}') || jsonb_build_object($2::text, jsonb_build_array($3::text)) where id = $1`, [run, id, kind])

export const addRead = async (q: Queryable, run: string, read: string): Promise<void> => void await q.query('update runs_runs set saw_chats = true, read_runs = read_runs || $2::text where id = $1', [run, read])

export const leaveOut = async (q: Queryable, run: string, left: string): Promise<void> => void await q.query('update runs_runs set without = array[$2] where id = $1', [run, left])

export const marksOf = async (q: Queryable, run: string): Promise<Marks> => (await q.query<Marks>(
  `select used_web as used, saw_chats as saw, array(select unnest(read_runs) order by 1) as read, array(select unnest(given) order by 1) as given, coalesce(kinds, '{}') as kinds,
     array(select one->>'run' from jsonb_array_elements(quote) as source(one) where one->'carried' = 'true') as carried from runs_runs where id = $1`, [run])).rows[0]!

export function checkFailsOnce(db: Db, error?: Error): () => number {
  const { tx } = db
  let times = 0
  db.tx = <R>(...[work, ...more]: Parameters<typeof tx<R>>) => tx<R>(held => {
    const query = held.query.bind(held)
    let isChecking = false
    held.query = (async (sql: string, values?: unknown[]) => {
      if (isChecking && !times) {
        times++
        if (error) throw error
        return query('select 1 / 0')
      }
      isChecking = String(sql) === 'savepoint giving'
      return query(sql, values)
    }) as typeof held.query
    return work(held)
  }, ...more)
  return () => times
}

export const GIVES_INSIDE = /set state = 'handed'/
export const LOOKS_INSIDE = /select w\.run_id as run, bool_or\(/
export const SAYS_INSIDE = /update runs_waiting set told_at/
export const CHECKS_INSIDE = /told_at is null as "isNew" from runs_waiting/
export const TAKES_TURNS = /from runs_runs[^]*for update/
export const CHANGES_LINE = /update runs_waiting/
export const HOLDS_WORKSPACE = /pg_advisory_xact_lock\(hashtextextended\('workspace:/
export const FORGETS_LINE = /update runs_waiting set message = case when state = 'read'/
export const ENDS_INSIDE = /update runs_waiting set reason = \$3, state = case when told_at/

export async function forgetSource(db: Db, run: RunId): Promise<void> {
  await db.query('update runs_runs set source = null where id = $1', [run])
}

export const broughtIn = async (q: Queryable, run: string): Promise<[path: string, file: string, by: string][]> => (await q.query<{ path: string; fileId: string; broughtBy?: string }>(
  "select f->>'path' as path, f->>'fileId' as \"fileId\", f->>'broughtBy' as \"broughtBy\" from runs_runs r, jsonb_array_elements(r.inputs) f where r.id = $1 and f->'broughtBy' is not null order by 1", [run])).rows.map(({ path, fileId, broughtBy }) => [path, fileId, broughtBy!])

export async function addLater(q: Queryable, run: string, count: number): Promise<void> {
  await q.query(
    `insert into runs_runs select (jsonb_populate_record(r, jsonb_build_object('id', r.id || '_' || i, 'request_id', r.id || '_' || i, 'n', (select max(n) from runs_runs) + i, 'result_text', 'Other', 'quote', '[]'::jsonb))).*
     from runs_runs r, generate_series(1, $2::int) i where r.id = $1`, [run, count])
}
