import type { AgentId, AgentSession, NotNow, SourcePick, WaitingAnswer, WaitingItem, WaitingText } from '../../../../shared/index.ts'
import { HttpError, newId, type AccountId, type FileId, type MachineId, type Platform, type Queryable, type RunId, type Tx } from '../../platform/index.ts'
import type { WorkspaceHandle } from '../workspace/index.ts'
import { backUntold, handTo, leftInside, noList, whyNotNow, type CostsOf } from './insideTurn.ts'
import type { StartGivesLess } from './judged.ts'
import { quoteSpans, withoutQuotes } from './outsideText.ts'
import type { Also, QuoteSource, RunView } from './store.ts'
import { nextChange, refusalTime, REVISION, stillShown, stoppedSince, TARGET_CLOSED, type Seen } from './waitingSend.ts'
import type { GoesOn, Hold, WaitingState } from './waiting.ts'
import { tellRun } from './wake.ts'

export const IN_ORDER = 'from_session is not null, coalesce(place, n)'
export const WAITS = "state in ('waiting', 'own_waiting')"
export const IN_TURN = "state in ('handed', 'unclear')"
export const AWAY = 'away'
export const STATE = "case when state = 'own_waiting' then 'waiting' else state end"

export type Sent = {
  issueId?: string | null | undefined
  documentId?: string | null | undefined
  projectId?: string | null | undefined
  sources?: string[] | undefined
  addedByHand?: string[] | undefined
  files?: { fileId: FileId }[] | undefined
  quote?: QuoteSource[] | null | undefined
  pick?: SourcePick | null | undefined
  agent?: AgentId | undefined
  model?: string | null | undefined
  machineId?: MachineId | null | undefined
  factory?: { record: string | null } | null | undefined
  tool?: { id: string; template?: string | undefined } | null | undefined
  costs?: boolean | null
  issues?: readonly string[]
}
export type OwnMessage = { session: string; person: AccountId; requestId: string; insteadOf: readonly string[]; now?: boolean; duringRun?: string; message: string; sent: Omit<Sent, 'costs' | 'issues'> }

type Placed = Pick<OwnMessage, 'session' | 'person' | 'requestId' | 'insteadOf' | 'duringRun'>
type Row = { id: string; session: string; person: AccountId; key: string; message: string; sent: Sent | null; sentAt: Date; state: WaitingState; paused: boolean; revision: string; run: RunId | null; notNow: NotNow | null; leaving: boolean; reason: string | null; said: string | null; endedAt: Date | null }
type Refusal = { code: string; message: string }
type Words = Pick<Row, 'message' | 'sent' | 'sentAt' | 'person'>

type Deps = {
  platform: Pick<Platform, 'db' | 'clock' | 'config'>
  hold: Hold
  goesOn: GoesOn
  show: ShowLine
  hasLeft(tx: Tx, accountId: AccountId, person: AccountId): Promise<boolean>
  member(tx: Tx, accountId: AccountId, person: AccountId): Promise<void>
  hasChat(tx: Tx, accountId: AccountId, session: string): Promise<boolean>
  factorySession(tx: Tx, reader: { workspace: AccountId; person: AccountId }, session: string, project?: string | null, factory?: boolean): Promise<void>
  mayOpen(accountId: AccountId, person: AccountId, session: string): Promise<boolean>
  issuesBehind(tx: Tx, accountId: AccountId, sent: Sent): Promise<string[]>
  targetClosed(tx: Tx, accountId: AccountId, words: Words): Promise<boolean>
  closed(tx: Tx, accountId: AccountId, words: Words): Promise<boolean>
  costs: CostsOf
  resolves(accountId: AccountId, person: AccountId, session: string, sent: Sent): Promise<boolean | null>
  named(accountId: AccountId, files: readonly { fileId: FileId }[]): Promise<{ fileId: FileId; name?: string; size?: number }[]>
  startGivesLess: StartGivesLess
  wake(tx: Tx, accountId: AccountId): Promise<unknown>
  tellRefused(tx: Tx, accountId: AccountId, session: string, message: { id: string; says: string }): Promise<void>
}

type Waiting = Words & Pick<Row, 'id' | 'session'>

export type ShowLine = (tx: Tx, accountId: AccountId, session: string, onlyFromMain?: boolean) => Promise<void>

export type OwnLine = {
  known(accountId: AccountId, person: AccountId, requestId: string): Promise<WaitingAnswer | null>
  direct(accountId: AccountId, message: Placed, waits: boolean): Also
  put(accountId: AccountId, message: OwnMessage): Promise<WaitingAnswer | null>
  send(accountId: AccountId, person: AccountId, id: string, seen?: Seen): Promise<WaitingAnswer>
  now(accountId: AccountId, person: AccountId, id: string, seen?: Seen): Promise<WaitingAnswer>
  remove(accountId: AccountId, person: AccountId, id: string): Promise<WaitingText>
  read(accountId: AccountId, person: AccountId, id: string): Promise<WaitingText>
  mayBegin(tx: Tx, accountId: AccountId, words: Words, run: RunView): Promise<void>
  refuse(tx: Tx, accountId: AccountId, waiting: Waiting, error: Refusal): Promise<void>
  leftInside(): Promise<number>
  tidy(): Promise<number>
}

export const MOST_WAITING = 20
const KEPT_MS = 24 * 60 * 60_000
const AT_ONCE = 200

const FIELDS = `id, session_id as session, person_id as person, request_key as key, message, sent, sent_at as "sentAt", ${STATE} as state, paused_at is not null as paused, ${REVISION}, run_id as run, not_now as "notNow", leaves_at is not null as leaving, reason, said, ended_at as "endedAt"`

const notFound = () => new HttpError(404, 'not_found', 'Nothing is here.')
const QUOTE_CLOSED = { code: 'quote_closed', message: 'What you quoted is no longer open to Legan, so this wasn’t sent. Take the quote out and send it again.' }
const RELOAD_FOR_PRICE = 'The AI for this message costs money per use now. Reload this page, then send it again if you want that.'
const COSTS_NOW = { code: 'costs_now', message: 'The AI for this message costs money per use now. It didn’t when you sent this, so Legan didn’t start it. Send it again if you want that.' }

const stateOf = ({ state, paused, reason }: Pick<Row, 'state' | 'paused' | 'reason'>): WaitingAnswer['state'] =>
  state === 'stopped' ? 'removed' : state === 'waiting' && paused ? 'paused' : state === 'refused' && reason === 'chat_deleted' ? 'removed' : state

const answerOf = (row: Row): WaitingAnswer => ({
  id: row.id, requestId: row.key, state: stateOf(row), revision: row.revision,
  ...(row.run && { run: row.run }),
  ...(row.state === 'waiting' && row.notNow && { notNow: row.notNow }),
  ...((row.state === 'handed' || row.state === 'unclear') && row.leaving && { leaving: true as const }),
  ...((row.state === 'refused' || (row.state === 'unclear' && row.said)) && { reason: row.reason ?? 'refused', says: row.said ?? '' }),
  ...(row.paused && row.reason && row.state === 'waiting' && { reason: row.reason }),
})

const unlisted = (row: Row) => row.reason === 'chat_deleted' || row.state === 'stopped' || row.state === 'started' || row.state === 'read'

const LISTED = `from_session is null and reason is distinct from 'chat_deleted' and (state in ('own_waiting', 'refused') or ${IN_TURN})`

export async function ownItems(q: Queryable, accountId: AccountId, session: string): Promise<WaitingItem[]> {
  const { rows } = await q.query<Row>(`select ${FIELDS} from runs_waiting where account_id = $1 and session_id = $2 and ${LISTED} order by ${IN_ORDER}`, [accountId, session])
  return rows.map(row => {
    const { id, requestId, state, ...more } = answerOf(row)
    return { id, requestId, at: row.sentAt.toISOString(), state: state as WaitingItem['state'], ...more }
  })
}

export async function pauseOwn(tx: Tx, { clock }: Pick<Platform, 'clock'>, accountId: AccountId, session: string): Promise<boolean> {
  const { rowCount } = await tx.query(
    `update runs_waiting set paused_at = case when state = 'own_waiting' then ${nextChange('$3')} else paused_at end,
       ended_at = case when state = 'refused' then ${nextChange('$3')} end,
       handed_at = case when state = 'unclear' then ${nextChange('$3')} else handed_at end,
       reason = case when state = 'own_waiting' and paused_at is null then 'stopped' else reason end, starts_after = null
     where account_id = $1 and session_id = $2 and from_session is null and state in ('own_waiting', 'refused', 'unclear') and reason is distinct from 'chat_deleted'`,
    [accountId, session, clock.now()])
  return !!rowCount
}

export async function holdForStop(tx: Tx, accountId: AccountId, session: string, at: Date): Promise<void> {
  await tx.query(
    `update runs_waiting set handed_at = greatest(handed_at, let_go_at), let_go_at = least(let_go_at, $3::timestamptz - interval '1 microsecond')
     where account_id = $1 and session_id = $2 and from_session is null and state = 'handed'`, [accountId, session, at])
}

export async function pauseBeforeStop(tx: Tx, { clock }: Pick<Platform, 'clock'>, accountId: AccountId, session: string): Promise<boolean> {
  const { rowCount } = await tx.query(
    `update runs_waiting one set paused_at = ${nextChange('$3')}, reason = 'stopped', starts_after = null where account_id = $1 and session_id = $2 and from_session is null and state = 'own_waiting' and paused_at is null
       and exists (select 1 from runs_runs where account_id = $1 and session_id = $2 and turn is null and stop_requested_at > one.let_go_at
         and reason is distinct from 'source_closed' and reason is distinct from 'factory_access_lost' and coalesce(moving->>'state', 'canceled') = 'canceled')`, [accountId, session, clock.now()])
  return !!rowCount
}

type FromMain = NonNullable<AgentSession['fromMain']>

async function waitFromMain(q: Queryable, accountId: AccountId, session: string, main: unknown): Promise<FromMain | null> {
  if (typeof main !== 'string') return null
  const { rows: [count] } = await q.query<FromMain>(
    `select count(*) filter (where state = 'waiting')::int as later, count(*) filter (where state = 'handed')::int as next from runs_waiting
     where account_id = $1 and session_id = $2 and from_session = $3 and written_by->>'by' = 'agent' and leaves_at is null and state in ('waiting', 'handed')`, [accountId, session, main])
  return count && count.later + count.next > 0 ? count : null
}

export const lineIn = (records: Pick<WorkspaceHandle, 'get' | 'mutate'>, { clock }: Pick<Platform, 'clock'>): ShowLine => async (tx, accountId, session, onlyFromMain = false) => {
  const data = (await records.get(accountId, 'agentSessions', session, { tx }))?.data
  if (!data) return
  const shown = (data['fromMain'] ?? null) as FromMain | null
  const fromMain = await waitFromMain(tx, accountId, session, data['parent'])
  const isShown = shown?.later === fromMain?.later && shown?.next === fromMain?.next
  if (onlyFromMain && isShown) return
  await records.mutate(accountId, 'server:runs', [{ mutationId: `runs:line:${newId('line', clock.now().getTime())}`, collection: 'agentSessions', id: session, op: 'patch', data: { ...(!onlyFromMain && { line: await ownItems(tx, accountId, session) }), ...(!isShown && { fromMain }) } }], { tx })
}

export async function forgetPerson(tx: Tx, { clock }: Pick<Platform, 'clock'>, show: ShowLine, accountId: AccountId, person: AccountId, withFactory = false): Promise<void> {
  const { rows } = await tx.query<{ session: string }>(
    `update runs_waiting w set message = '', sent = null, said = null, reason = case when state = 'stopped' then reason
       when $4 and exists (select 1 from runs_runs r where r.account_id = w.account_id and r.session_id = w.session_id
         and r.started_by = w.person_id and r.factory is not null) then 'factory_access_lost' else 'starter_left' end,
       state = 'stopped', ended_at = coalesce(ended_at, $3)
     where account_id = $1 and person_id = $2 and from_session is null and (state in ('own_waiting', 'refused', 'stopped') or ${IN_TURN}) returning session_id as session`, [accountId, person, clock.now(), withFactory])
  for (const session of new Set(rows.map(row => row.session))) await show(tx, accountId, session)
}

const byKey = async (q: Queryable, accountId: AccountId, key: string): Promise<Row | null> =>
  (await q.query<Row>(`select ${FIELDS} from runs_waiting where account_id = $1 and request_key = $2 and from_session is null`, [accountId, key])).rows[0] ?? null

const own = async (q: Queryable, accountId: AccountId, person: AccountId, id: string): Promise<Row> => {
  const { rows: [row] } = await q.query<Row>(`select ${FIELDS} from runs_waiting where account_id = $1 and id = $2 and person_id = $3 and from_session is null`, [accountId, id, person])
  if (!row) throw notFound()
  return row
}

const runOf = async (q: Queryable, accountId: AccountId, person: AccountId, keys: readonly string[]): Promise<RunId | null> => {
  const { rows: [run] } = await q.query<{ id: RunId; person: AccountId }>('select id, coalesce(started_by, account_id) as person from runs_runs where account_id = $1 and request_id = any($2) limit 1', [accountId, keys])
  if (run && run.person !== person) throw notFound()
  return run?.id ?? null
}

async function replaces(tx: Tx, accountId: AccountId, person: AccountId, session: string, keys: readonly string[], but: readonly string[]): Promise<boolean> {
  if (!keys.length) return false
  const { rows } = await tx.query(
    `select 1 from runs_waiting where account_id = $1 and session_id = $2 and person_id = $3 and from_session is null and instead_of && $4 and not (request_key = any($5))
     union all select 1 from runs_runs where account_id = $1 and session_id = $2 and coalesce(started_by, account_id) = $3 and instead_of && $4 and not (request_id = any($5)) limit 1`, [accountId, session, person, keys, but])
  return rows.length > 0
}

const STAYS = "state = 'handed' and exists (select 1 from runs_runs r where r.id = runs_waiting.run_id and r.messages_stay)"
const staysWithAgent = () => new HttpError(409, 'already_given', 'Legan’s agent already has this message, so it can’t be taken back.')
const alreadyGiven = () => new HttpError(409, 'already_given', 'Legan’s agent already has this message, so it can’t be changed. Take it back first, or write a new one.')

async function mustBeNewest(tx: Tx, accountId: AccountId, { person, session, requestId, insteadOf }: Placed): Promise<void> {
  if (await replaces(tx, accountId, person, session, [requestId], [requestId])) throw new HttpError(409, 'taken_back', 'You took this message back.')
  if (await replaces(tx, accountId, person, session, insteadOf, [requestId, ...insteadOf])) throw new HttpError(409, 'edited_elsewhere', 'You already changed this message in another window. This text wasn’t sent.')
  const { rows } = await tx.query<{ stays: boolean }>(`select ${STAYS} as stays from runs_waiting where account_id = $1 and session_id = $2 and person_id = $3 and from_session is null and request_key = any($4) and state in ('handed', 'read')`, [accountId, session, person, insteadOf])
  if (rows.some(row => row.stays)) throw staysWithAgent()
  if (rows.length) throw alreadyGiven()
}

export function createOwnLine({ platform: { db, clock, config }, hold, goesOn, show, hasLeft, member, hasChat, mayOpen, factorySession, issuesBehind, targetClosed, closed, costs, resolves, named, startGivesLess, wake, tellRefused }: Deps): OwnLine {
  const checkFactory = (tx: Tx, accountId: AccountId, row: Row) =>
    factorySession(tx, { workspace: accountId, person: row.person }, row.session, row.sent?.projectId, !!row.sent?.factory)

  const isClosed = async (tx: Tx, accountId: AccountId, words: Words) => quoteSpans(words.message, true).length > 0 && await closed(tx, accountId, words)

  const says = async (tx: Tx, accountId: AccountId, words: Words, { code, message }: Refusal): Promise<Refusal> =>
    (quoteSpans(words.message, true).length > 0 || words.sent?.quote?.length) && await closed(tx, accountId, words) ? QUOTE_CLOSED : { code, message }

  async function takeBack(tx: Tx, accountId: AccountId, person: AccountId, session: string, keys: readonly string[]): Promise<number | null> {
    if (!keys.length) return null
    const { rows } = await tx.query<{ place: string }>(
      `update runs_waiting set state = 'stopped', reason = 'taken_back', ended_at = coalesce(ended_at, $5), starts_after = null, message = '', sent = null, said = null
       where account_id = $1 and session_id = $2 and person_id = $3 and from_session is null and request_key = any($4) and state in ('own_waiting', 'refused', 'stopped', 'unclear') and reason is distinct from 'chat_deleted'
       returning coalesce(place, n) as place`, [accountId, session, person, keys, clock.now()])
    return rows.length ? Math.min(...rows.map(({ place }) => Number(place))) : null
  }

  async function textOf(tx: Tx, accountId: AccountId, row: Row): Promise<WaitingText> {
    const { costs: _costs, issues: _issues, quote, files, ...sent } = row.sent ?? {}
    const hides = await isClosed(tx, accountId, row)
    return { ...answerOf(row), text: hides ? withoutQuotes(row.message).text.trim() : row.message, ...(hides && { withoutQuotes: true as const }), sent: { ...sent, ...(files && { files }), ...(!hides && quote && { quote }) } as WaitingText['sent'] }
  }

  const withNames = async (accountId: AccountId, text: WaitingText): Promise<WaitingText> =>
    text.sent.files?.length ? { ...text, sent: { ...text.sent, files: await named(accountId, text.sent.files as { fileId: FileId }[]) } } : text

  const changed = async (tx: Tx, accountId: AccountId, row: Row): Promise<WaitingAnswer> => {
    await show(tx, accountId, row.session)
    return answerOf((await byKey(tx, accountId, row.key))!)
  }

  async function refuse(tx: Tx, accountId: AccountId, waiting: Waiting, error: Refusal, notify = true): Promise<void> {
    const { id, session } = waiting
    const { code, message } = await targetClosed(tx, accountId, waiting) ? TARGET_CLOSED : await says(tx, accountId, waiting, error)
    const now = clock.now()
    const fields = `reason = $3, said = $4, ${refusalTime('$5')}`
    const values = [accountId, id, code, message, now]
    const { rowCount } = await tx.query(
      `update runs_waiting set ${fields}, state = 'refused', starts_after = null, paused_at = null, run_id = null, leaves_at = null
       where account_id = $1 and id = $2 and state = 'own_waiting'`, values)
    if (!rowCount) {
      const updated = await tx.query(`update runs_waiting set ${fields} where account_id = $1 and id = $2 and state in ('refused', 'unclear') and reason is distinct from 'chat_deleted'`, values)
      if (updated.rowCount) await show(tx, accountId, session)
      return
    }
    await tx.query(
      `update runs_waiting set paused_at = ${nextChange('$3')}, reason = 'earlier_refused', starts_after = null
       where account_id = $1 and session_id = $2 and from_session is null and state = 'own_waiting' and paused_at is null
         and coalesce(place, n) > (select coalesce(place, n) from runs_waiting where account_id = $1 and id = $4)`, [accountId, session, now, id])
    await show(tx, accountId, session)
    if (notify) await tellRefused(tx, accountId, session, { id, says: message })
  }

  async function tryNow(tx: Tx, accountId: AccountId, row: Row, run: RunId): Promise<void> {
    const why = await whyNotNow(tx, config.messagesNow, accountId, run, row.message, row.sent, source => costs(tx, accountId, source)) ?? (await startGivesLess(tx, accountId, run) ? 'agent' : null)
    if (why) return void await tx.query('update runs_waiting set not_now = $3 where account_id = $1 and id = $2', [accountId, row.id, why])
    await handTo(tx, { clock }, accountId, row.id, run)
    await wake(tx, accountId)
  }

  return {
    refuse,

    async known(accountId, person, requestId) {
      const row = await byKey(db, accountId, requestId)
      if (!row) return null
      if (row.person !== person) throw notFound()
      await db.tx(tx => checkFactory(tx, accountId, row))
      return answerOf(row)
    },

    direct: (accountId, placed, waits) => async (tx, run) => {
      const { session, person, insteadOf } = placed
      if (await stoppedSince(tx, accountId, session, placed.duringRun)) throw new HttpError(409, 'session_busy', 'This message is already in the chat.')
      await mustBeNewest(tx, accountId, placed)
      const { rows: [next] } = waits ? await tx.query<{ key: string }>(
        `select request_key as key from runs_waiting where account_id = $1 and session_id = $2 and from_session is null and state = 'own_waiting' and paused_at is null and not (request_key = any($4))
           and (select state from runs_runs where account_id = $1 and session_id = $2 and turn is null and id <> $3 order by n desc limit 1) <> 'waiting_input' order by ${IN_ORDER} limit 1`,
        [accountId, session, run.id, insteadOf]) : { rows: [] }
      if (next) throw new HttpError(409, 'session_busy', 'An older message of yours starts first.')
      const replaced = await takeBack(tx, accountId, person, session, insteadOf)
      if (replaced !== null) await show(tx, accountId, session)
    },

    async put(accountId, { message, sent, now = false, ...placed }) {
      const { session, person, requestId, insteadOf } = placed
      const costsNow = await resolves(accountId, person, session, sent)
      return db.tx(async tx => {
        await member(tx, accountId, person)
        const last = await hold(tx, accountId, session)
        await factorySession(tx, { workspace: accountId, person }, session, sent.projectId, !!sent.factory)
        const known = await byKey(tx, accountId, requestId)
        if (known && known.person !== person) throw notFound()
        if (known) {
          await checkFactory(tx, accountId, known)
          return answerOf(known)
        }
        const paused = await stoppedSince(tx, accountId, session, placed.duringRun)
        if (!last || last.person !== person || last.work || (!paused && last.state === 'waiting_input') || !await hasChat(tx, accountId, session) || await runOf(tx, accountId, person, [requestId])) return null
        if (insteadOf.length && await runOf(tx, accountId, person, insteadOf)) throw new HttpError(409, 'start_arrived', 'Legan already has this message. This chat shows it in a moment.')
        await mustBeNewest(tx, accountId, placed)
        const place = await takeBack(tx, accountId, person, session, insteadOf)
        const { rows: [{ count } = { count: 0 }] } = await tx.query<{ count: number }>(`select count(*)::int as count from runs_waiting where account_id = $1 and session_id = $2 and ${LISTED}`, [accountId, session])
        if (count >= MOST_WAITING) throw new HttpError(409, 'line_full', `${MOST_WAITING} messages already wait in this chat. Remove one, or wait until one has started.`)
        const { rows: [row] } = await tx.query<Row>(
          `insert into runs_waiting (id, account_id, session_id, person_id, request_key, message, sent, place, sent_at, let_go_at, instead_of, state, paused_at, reason) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $9, $10, 'own_waiting', $11, $12) on conflict (account_id, request_key) do nothing returning ${FIELDS}`,
          [newId('wait', clock.now().getTime()), accountId, session, person, requestId, message, JSON.stringify({ ...sent, costs: costsNow, ...(quoteSpans(message, true).length > 0 && { issues: await issuesBehind(tx, accountId, sent) }) }), place, clock.now(), insteadOf, paused ? clock.now() : null, paused ? 'stopped' : null])
        if (!row) throw notFound()
        if (now && !paused) await tryNow(tx, accountId, row, last.id)
        await tellRun(tx, last.id)
        await goesOn(tx, accountId, session, last, true)
        return changed(tx, accountId, row)
      })
    },

    async send(accountId, person, id, seen) {
      const before = await own(db, accountId, person, id)
      await db.tx(tx => checkFactory(tx, accountId, before))
      const now = before.sent ? await resolves(accountId, person, before.session, before.sent).then(paid => ({ paid, no: null }), (error: unknown) => {
        if (!(error instanceof HttpError) || error.status >= 500) throw error
        return { paid: null, no: error }
      }) : { paid: null, no: null }
      return db.tx(async tx => {
        await member(tx, accountId, person)
        const last = await hold(tx, accountId, before.session)
        const row = await own(tx, accountId, person, id)
        await checkFactory(tx, accountId, row)
        if (unlisted(row) || !stillShown(answerOf(row), seen)) return changed(tx, accountId, row)
        if (row.reason === 'costs_now' && !seen) {
          await tx.query(`update runs_waiting set said = $3, ${refusalTime('$4')} where account_id = $1 and id = $2`, [accountId, id, RELOAD_FOR_PRICE, clock.now()])
          return changed(tx, accountId, row)
        }
        if (row.state === 'handed') return answerOf(row)
        if (last?.state === 'waiting_input') return { ...answerOf(row), state: 'question' as const }
        const refusal = now.no ?? (row.sent?.costs === false && now.paid && row.reason !== 'costs_now' ? COSTS_NOW : null)
        if (refusal) {
          await refuse(tx, accountId, row, refusal, false)
          return answerOf((await own(tx, accountId, person, id)))
        }
        const at = clock.now()
        const sent = { ...row.sent, costs: now.paid ?? row.sent?.costs }
        await tx.query(`update runs_waiting set state = 'own_waiting', paused_at = null, reason = null, said = null, ended_at = null, let_go_at = ${nextChange('$4')}, run_id = null, handed_at = null, told_at = null, taken_at = null, leaves_at = null, not_now = null, sent = $3 where account_id = $1 and id = $2`, [accountId, id, JSON.stringify(sent), at])
        await goesOn(tx, accountId, row.session, last, true)
        if (last) await tellRun(tx, last.id)
        return changed(tx, accountId, row)
      })
    },

    async now(accountId, person, id, seen) {
      const { session } = await own(db, accountId, person, id)
      return db.tx(async tx => {
        await member(tx, accountId, person)
        const last = await hold(tx, accountId, session)
        const row = await own(tx, accountId, person, id)
        await checkFactory(tx, accountId, row)
        if (unlisted(row) || !stillShown(answerOf(row), seen) || (row.paused && !seen)) return changed(tx, accountId, row)
        if (row.state !== 'waiting' || !last) return answerOf(row)
        await tryNow(tx, accountId, row, last.id)
        return changed(tx, accountId, row)
      })
    },

    async remove(accountId, person, id) {
      const { session } = await own(db, accountId, person, id)
      const mayRead = await mayOpen(accountId, person, session)
      const removed = await db.tx(async tx => {
        await member(tx, accountId, person)
        await hold(tx, accountId, session)
        const row = await own(tx, accountId, person, id)
        await checkFactory(tx, accountId, row)
        if (row.state === 'handed' && (await tx.query(`select 1 from runs_waiting where id = $1 and ${STAYS}`, [id])).rowCount) throw staysWithAgent()
        const { rowCount } = await tx.query("update runs_waiting set state = 'stopped', reason = 'taken_back', ended_at = $3, starts_after = null, run_id = null where account_id = $1 and id = $2 and (state in ('own_waiting', 'refused', 'unclear') or (state = 'handed' and told_at is null)) and reason is distinct from 'chat_deleted'", [accountId, id, clock.now()])
        if (!rowCount && (row.state === 'handed' || row.state === 'read')) {
          if (!row.leaving) await tx.query('update runs_waiting set leaves_at = $3 where account_id = $1 and id = $2', [accountId, id, clock.now()])
          if (row.state === 'read') await show(tx, accountId, session)
          if (row.state === 'read' || row.leaving) return { ...answerOf(row), text: '', sent: {} }
          await wake(tx, accountId)
          return { ...await changed(tx, accountId, row), text: '', sent: {} }
        }
        const text: WaitingText = mayRead ? await textOf(tx, accountId, row) : { ...answerOf(row), text: '', sent: {} }
        if (!rowCount) {
          if (unlisted(row)) await show(tx, accountId, session)
          return text
        }
        const { reason: _reason, says: _says, leaving: _leaving, ...kept } = text
        return { ...kept, ...await changed(tx, accountId, row) }
      })
      return withNames(accountId, removed)
    },

    async read(accountId, person, id) {
      const row = await own(db, accountId, person, id)
      if (!await mayOpen(accountId, person, row.session)) throw notFound()
      return withNames(accountId, await db.tx(async tx => {
        await checkFactory(tx, accountId, row)
        if (unlisted(row)) {
          await hold(tx, accountId, row.session)
          await show(tx, accountId, row.session)
        }
        return textOf(tx, accountId, row)
      }))
    },

    async mayBegin(tx, accountId, words, run) {
      if (await targetClosed(tx, accountId, words)) throw new HttpError(409, TARGET_CLOSED.code, TARGET_CLOSED.message)
      if (await isClosed(tx, accountId, words)) throw new HttpError(409, QUOTE_CLOSED.code, QUOTE_CLOSED.message)
      if (words.sent?.costs === false && await costs(tx, accountId, run.choice?.source ?? null)) throw new HttpError(409, COSTS_NOW.code, COSTS_NOW.message)
    },

    async leftInside() {
      const left = await leftInside(db, config.messagesNow)
      for (const { accountId, session, run, isOver } of left) await db.tx(async tx => {
        await hold(tx, accountId, session)
        if (isOver ? await noList(tx, { clock }, [run]) : await backUntold(tx, { clock }, run)) await show(tx, accountId, session)
      })
      return left.length
    },

    async tidy() {
      const { rowCount } = await db.query("update runs_waiting set message = '', sent = null, said = null where id in (select id from runs_waiting where from_session is null and sent is not null and state = 'stopped' and ended_at < $1 for update skip locked)", [new Date(clock.now().getTime() - KEPT_MS)])
      let erased = rowCount ?? 0
      const { rows: writers } = await db.query<{ accountId: AccountId; person: AccountId; session: string }>(
        `select account_id as "accountId", person_id as person, min(session_id) as session from runs_waiting where from_session is null and sent is not null group by account_id, person_id`)
      for (const { accountId, person, session } of writers) await db.tx(async tx => {
        if (!await hasLeft(tx, accountId, person)) return
        await hold(tx, accountId, session)
        await forgetPerson(tx, { clock }, show, accountId, person)
        erased++
      })
      for (let after = ''; ;) {
        const { rows } = await db.query<Row & { accountId: AccountId }>(`select ${FIELDS}, account_id as "accountId" from runs_waiting where id > $1 and from_session is null and sent is not null and strpos(message, '> **') > 0 order by id limit ${AT_ONCE}`, [after])
        for (const { accountId, ...row } of rows) {
          if (!await db.tx(tx => isClosed(tx, accountId, row))) continue
          erased += await db.tx(async tx => {
            await hold(tx, accountId, row.session)
            const current = await own(tx, accountId, row.person, row.id)
            if (!current.sent || !await isClosed(tx, accountId, current)) return 0
            const { rowCount: changes } = await tx.query("update runs_waiting set message = $3, sent = sent - 'quote' where account_id = $1 and id = $2", [accountId, current.id, withoutQuotes(current.message).text.trim()])
            if (changes) await refuse(tx, accountId, current, QUOTE_CLOSED)
            return changes ?? 0
          })
        }
        if (rows.length < AT_ONCE) return erased
        after = rows.at(-1)!.id
      }
    },
  }
}
