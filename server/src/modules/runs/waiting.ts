import { HttpError, newId, type AccountId, type Platform, type Queryable, type RunId, type Tx } from '../../platform/index.ts'
import type { PlanLimit } from '../../../../shared/index.ts'
import { LOOK_TOPIC, WITHDRAWN, type SubagentsLook } from './brings.ts'
import type { WrittenBy } from './carried.ts'
import type { FromChat } from './fromChat.ts'
import { handTo, takesNow } from './insideTurn.ts'
import { LATE_MS, stateIn } from './moves.ts'
import { AWAY, holdForStop, IN_ORDER, IN_TURN, pauseBeforeStop, pauseOwn, STATE, WAITS, type OwnLine, type Sent, type ShowLine } from './ownLine.ts'
import { nextChange } from './waitingSend.ts'
import type { RunRow, RunView, StartInput } from './store.ts'

export type Stops = boolean | 'keeps_messages'
export type WaitingState = 'waiting' | 'handed' | 'read' | 'unclear' | 'started' | 'refused' | 'stopped'
export type WaitingMessage = {
  id: string; session: string; person: AccountId; from: string | null; writtenBy: WrittenBy | null; key: string; countsFor: string | null
  message: string; carries: RunId[]; sentAt: Date; state: WaitingState; run: RunId | null; reason: string | null; endedAt: Date | null; startsAfter: RunId | null
}
export type NewWaiting = Pick<WaitingMessage, 'session' | 'person' | 'from' | 'writtenBy' | 'key' | 'countsFor' | 'message' | 'carries'>
export type StartNext = { order: 'none'; owner: AccountId; session: string; after: RunId | null }

export type HeldBy = { run: RunId; state: 'failed' | 'stopped' | 'waiting_input' | 'lost'; since: Date; at: Date; resetsAt: string | null; isOwn: boolean }
export type MayStart = (tx: Tx, accountId: AccountId, message: WaitingMessage, run: RunView) => Promise<void>

export type StartsAt = (accountId: AccountId, message: WaitingMessage, after: RunId) => Promise<Pick<StartInput, 'pick' | 'mark'> | null>

export type Line = {
  put(tx: Tx, accountId: AccountId, message: NewWaiting, options?: { besideLost?: boolean; now?: boolean }): Promise<{ message: WaitingMessage; isNew: boolean; isInside: boolean }>
  held(q: Queryable, accountId: AccountId, sessions: readonly string[]): Promise<ReadonlyMap<string, HeldBy>>
  ownWaits(q: Queryable, accountId: AccountId, session: string): Promise<'goes' | 'held' | null>
  mayStart(check: MayStart): void
  startsAt(place: StartsAt): void
  of(q: Queryable, accountId: AccountId, from: string): Promise<WaitingMessage[]>
  stop(tx: Tx, accountId: AccountId, ids: readonly string[], reason: string): Promise<string[]>
  stopInside(tx: Tx, accountId: AccountId, ids: readonly string[], reason: string): Promise<string[]>
  countFor(q: Queryable, accountId: AccountId, countsFor: string, prefix: string): Promise<number>
  hold(tx: Tx, accountId: AccountId, session: string): Promise<unknown>
  lockChats(tx: Tx, accountId: AccountId, sessions: readonly string[]): Promise<void>
  begin(next: StartNext): Promise<void>
  startsLeft(): Promise<number>
}

type Start = (accountId: AccountId, input: StartInput, options: { fromLine: string; still(tx: Tx): Promise<void>; also(tx: Tx, run: RunView): Promise<void> }) => Promise<unknown>
type Inside = { take: FromChat['take']; mayRead: MayRead; wake(tx: Tx, accountId: AccountId): Promise<unknown> }
type Deps = { platform: Pick<Platform, 'db' | 'clock' | 'config' | 'outbox' | 'log'>; inside: Inside; show: ShowLine; own(line: { hold: Hold; goesOn: GoesOn }): OwnLine; input(accountId: AccountId, sent: Sent, insteadOf: readonly string[]): Promise<Partial<StartInput>>; lock(tx: Tx, accountId: AccountId, session: string): Promise<unknown>; holdWorkspace(tx: Tx, accountId: AccountId): Promise<unknown>; hasChat(tx: Tx, accountId: AccountId, session: string): Promise<boolean>; start: Start }

export const NEXT_TOPIC = 'runs.line.next'

const FIELDS = `id, session_id as session, person_id as person, from_session as "from", written_by as "writtenBy", request_key as key, counts_for as "countsFor", message, carries, sent_at as "sentAt", ${STATE} as state, run_id as run, reason, ended_at as "endedAt", starts_after as "startsAfter"`
const FREE: ReadonlySet<RunRow['state']> = new Set(['done', 'failed', 'stopped'])
const WITHDRAWN_MS = 60_000
const AT_ONCE = 200

export type Hold = (tx: Tx, accountId: AccountId, session: string) => Promise<Newest | null>
export type GoesOn = (tx: Tx, accountId: AccountId, session: string, last: Newest | null, besideLost?: boolean) => Promise<void>

class NotNow extends Error {}

export type MayRead = (tx: Tx, accountId: AccountId, message: WaitingMessage, run: RunId) => Promise<void>

export const messageOf = async (q: Queryable, accountId: AccountId, id: string): Promise<WaitingMessage | null> =>
  (await q.query<WaitingMessage>(`select ${FIELDS} from runs_waiting where account_id = $1 and id = $2`, [accountId, id])).rows[0] ?? null

type Head = WaitingMessage & { letGoAt: Date; sent: Sent | null; insteadOf: string[] }

async function head(q: Queryable, accountId: AccountId, session: string): Promise<Head | null> {
  const { rows } = await q.query<Head>(`select ${FIELDS}, coalesce(let_go_at, sent_at) as "letGoAt", sent, instead_of as "insteadOf" from runs_waiting where account_id = $1 and session_id = $2 and ${WAITS} and paused_at is null order by ${IN_ORDER} limit 1`, [accountId, session])
  return rows[0] ?? null
}

export const HAS_WAITING = `exists(select 1 from runs_waiting where account_id = $1 and session_id = $2 and from_session is null and state = 'own_waiting' and paused_at is null)`

export async function pauseLate(tx: Tx, { clock }: Pick<Platform, 'clock'>, accountId: AccountId, session: string, ended?: Date | null): Promise<boolean> {
  const now = clock.now()
  const cutoff = new Date(now.getTime() - LATE_MS)
  if (ended && ended >= cutoff) return false
  const { rowCount } = await tx.query(
    `update runs_waiting set paused_at = ${nextChange('$3')}, starts_after = null, reason = '${AWAY}' where account_id = $1 and session_id = $2 and from_session is null and state = 'own_waiting' and paused_at is null and coalesce(let_go_at, sent_at) < $4
       ${ended === undefined ? `and not exists (select 1 from (select ended_at from runs_runs where account_id = $1 and session_id = $2 and turn is null order by n desc limit 1) last where last.ended_at >= $4)` : ''}`,
    [accountId, session, now, cutoff])
  return !!rowCount
}

async function addNext(tx: Tx, { outbox, clock }: Pick<Platform, 'outbox' | 'clock'>, show: ShowLine, accountId: AccountId, session: string, after: RunId | null): Promise<void> {
  const isStopped = await pauseBeforeStop(tx, { clock }, accountId, session)
  const isLate = await pauseLate(tx, { clock }, accountId, session)
  if (isStopped || isLate) await show(tx, accountId, session)
  if (!await head(tx, accountId, session)) return
  await tx.query(`update runs_waiting set starts_after = $3 where account_id = $1 and session_id = $2 and ${WAITS} and paused_at is null`, [accountId, session, after])
  await outbox.add(tx, NEXT_TOPIC, newId('next', clock.now().getTime()), { order: 'none', owner: accountId, session, after } satisfies StartNext)
}

type Ended = Pick<RunRow, 'id' | 'state' | 'rev' | 'account_id' | 'session_id' | 'reason' | 'moving' | 'stop_requested_at'>
type Told = Pick<Platform, 'outbox' | 'clock'>

async function tell(tx: Tx, { outbox }: Pick<Told, 'outbox'>, accountId: AccountId, key: string, rows: readonly { from: string | null }[]): Promise<void> {
  for (const from of new Set(rows.flatMap(row => row.from ?? []))) await outbox.add(tx, LOOK_TOPIC, `${key}:${from}`, { accountId, sessionId: from } satisfies SubagentsLook)
}

export async function tellWriterOf(tx: Tx, platform: Told, accountId: AccountId, id: string): Promise<void> {
  const message = await messageOf(tx, accountId, id)
  if (message) await tell(tx, platform, accountId, `${id}:ended`, [message])
}

export async function tellWriters(tx: Tx, platform: Told, { id, rev, account_id: accountId, session_id: session }: Pick<Ended, 'id' | 'rev' | 'account_id' | 'session_id'>): Promise<void> {
  const { rows } = await tx.query<{ from: string | null }>(
    `select from_session as "from" from runs_waiting where account_id = $1 and session_id = $2 and state = 'waiting'
     union (select from_session from runs_waiting where account_id = $1 and session_id = $2 and state = 'started' order by n desc limit 1)`, [accountId, session])
  await tell(tx, platform, accountId, `${id}:${rev}`, rows)
}

const wasStopped = ({ state, reason, moving, stop_requested_at: asked }: Ended): boolean =>
  state === 'stopped' && (reason === WITHDRAWN || (asked !== null && moving?.state !== 'refused' && reason !== 'source_closed'))

const ENDS_INSIDE = `reason = $3, state = case when told_at is null then 'stopped' else state end, run_id = case when told_at is null then null else run_id end,
  ended_at = case when told_at is null then $4::timestamptz end, leaves_at = case when told_at is null then leaves_at else coalesce(leaves_at, $4) end`

async function endInside(tx: Tx, { clock }: Pick<Told, 'clock'>, which: string, [accountId, one, reason]: [AccountId, string | readonly string[], string]): Promise<{ id: string; session: string; isOver: boolean }[]> {
  const { rows } = await tx.query<{ id: string; session: string; isOver: boolean }>(
    `update runs_waiting set ${ENDS_INSIDE} where ${which} and state = 'handed' and from_session is not null returning id, session_id as session, state = 'stopped' as "isOver"`, [accountId, one, reason, clock.now()])
  return rows
}

async function endAgents(tx: Tx, platform: Told, show: ShowLine, { id, account_id: accountId, session_id: session }: Pick<Ended, 'id' | 'account_id' | 'session_id'>, reason: string): Promise<void> {
  const { rows } = await tx.query<{ from: string | null }>(
    `update runs_waiting set state = 'stopped', reason = $4, ended_at = $3 where account_id = $1 and session_id = $2 and state = 'waiting' and from_session is not null returning from_session as "from"`, [accountId, session, platform.clock.now(), reason])
  const inside = await endInside(tx, platform, `account_id = $1 and session_id = $2`, [accountId, session, reason])
  if (rows.length || inside.length) await show(tx, accountId, session, true)
  await tell(tx, platform, accountId, `${id}:stopped`, rows)
}

export async function lineAfter(tx: Tx, platform: Told, show: ShowLine, row: Ended, unread: string | null): Promise<void> {
  if (row.state === 'done' || wasStopped(row)) await addNext(tx, platform, show, row.account_id, row.session_id, row.id)
  else if (unread) await endAgents(tx, platform, show, row, unread)
  await tellWriters(tx, platform, row)
}

async function leaveLine(tx: Tx, platform: Told, accountId: AccountId, session: string): Promise<void> {
  const { rows } = await tx.query<{ from: string | null }>(`update runs_waiting set starts_after = null where account_id = $1 and session_id = $2 and ${WAITS} returning from_session as "from"`, [accountId, session])
  await tell(tx, platform, accountId, newId('left', platform.clock.now().getTime()), rows)
}

export async function takeOut(tx: Tx, { clock }: Pick<Platform, 'clock'>, { id, account_id: accountId }: Pick<Ended, 'id' | 'account_id'>): Promise<void> {
  await tx.query("update runs_waiting set state = 'stopped', reason = 'with_main', run_id = null, ended_at = $3 where account_id = $1 and run_id = $2 and state = 'started' and from_session is not null", [accountId, id, clock.now()])
}

export async function stopLine(tx: Tx, platform: Told, show: ShowLine, row: Pick<Ended, 'id' | 'account_id' | 'session_id'>, keepsMessages: boolean, at: Date): Promise<void> {
  await holdForStop(tx, row.account_id, row.session_id, at)
  if (!keepsMessages) await endAgents(tx, platform, show, row, 'chat_stopped')
  if (await pauseOwn(tx, platform, row.account_id, row.session_id)) await show(tx, row.account_id, row.session_id)
}

export async function forgetLine(tx: Tx, platform: Told, show: ShowLine, accountId: AccountId, sessions: readonly string[]): Promise<void> {
  const { rows } = await tx.query<{ id: string; session: string; from: string | null }>(
    `update runs_waiting set message = case when state = 'read' then message else '' end, sent = null, said = null, reason = case when ${WAITS} or ${IN_TURN} or (session_id = any($2) and state <> 'read') then 'chat_deleted' else reason end, ended_at = coalesce(ended_at, $3),
       state = case when not (${WAITS} or ${IN_TURN}) then state when session_id = any($2) then 'refused' else 'stopped' end
     where account_id = $1 and (session_id = any($2) or from_session = any($2)) returning id, session_id as session, from_session as "from"`,
    [accountId, sessions, platform.clock.now()],
  )
  for (const session of new Set(rows.map(row => row.session))) if (!sessions.includes(session)) await show(tx, accountId, session, true)
  if (rows[0]) await tell(tx, platform, accountId, `${rows[0].id}:gone`, rows.filter(({ from }) => from && !sessions.includes(from)))
}

type Newest = Pick<RunRow, 'id' | 'state' | 'kind' | 'issue_id' | 'document_id' | 'project_id'> & { endedAt: Date | null; chosen: string[]; person: AccountId; work: boolean }

async function newest(q: Queryable, accountId: AccountId, session: string, { not = null, held = false }: { not?: RunId | null; held?: boolean } = {}): Promise<Newest | null> {
  const { rows } = await q.query<Newest>(
    `select id, ${stateIn('runs_runs')} as state, ended_at as "endedAt", kind, issue_id, document_id, project_id, coalesce(chosen, '[]') as chosen, coalesce(started_by, account_id) as person, work is not null as work from runs_runs where account_id = $1 and session_id = $2 and turn is null and id is distinct from $3 order by n desc limit 1${held ? ' for update' : ''}`, [accountId, session, not])
  return rows[0] ?? null
}

const isLate = ({ from, letGoAt }: Head, last: Newest | null, now: Date): boolean =>
  from === null && Math.max(letGoAt.getTime(), last?.endedAt?.getTime() ?? 0) < now.getTime() - LATE_MS

const mayBegin = (before: Newest | null, after: RunId | null): boolean => (before?.id ?? null) === after && (!before || before.state === 'lost' || FREE.has(before.state))

export function createLine({ platform, inside, show, own: ownWith, input, lock, holdWorkspace, hasChat, start }: Deps): Line & { own: OwnLine } {
  const { db, clock, log } = platform

  const checks: MayStart[] = []
  const places: StartsAt[] = []

  async function became(tx: Tx, accountId: AccountId, { id, session }: WaitingMessage, run: RunId, after: RunId | null): Promise<void> {
    const first = await head(tx, accountId, session)
    if (first?.id !== id || first.startsAfter !== after) throw new NotNow()
    const before = await newest(tx, accountId, session, { not: run })
    if (!mayBegin(before, after) || isLate(first, before, clock.now())) throw new NotNow()
    await tx.query("update runs_waiting set state = 'started', run_id = $3, ended_at = $4, sent = null, message = case when from_session is null then '' else message end where account_id = $1 and id = $2", [accountId, id, run, clock.now()])
  }

  const bothMayChange = async (accountId: AccountId, writer: RunId, these: readonly string[]): Promise<string[]> => {
    const { rows } = await db.query<{ chosen: string[] }>("select coalesce(chosen, '[]') as chosen from runs_runs where account_id = $1 and id = $2", [accountId, writer])
    return these.filter(id => rows[0]?.chosen.includes(id))
  }

  async function hold(tx: Tx, accountId: AccountId, session: string): Promise<Newest | null> {
    await lock(tx, accountId, session)
    const last = await newest(tx, accountId, session, { held: true })
    await holdWorkspace(tx, accountId)
    return last
  }

  async function goneOf(tx: Tx, accountId: AccountId, { session, from }: Pick<WaitingMessage, 'session' | 'from'>): Promise<string[]> {
    const gone: string[] = []
    for (const id of from === null ? [session] : [session, from]) if (!await hasChat(tx, accountId, id)) gone.push(id)
    return gone
  }

  const goesOn: GoesOn = async (tx, accountId, session, last, besideLost = false) => {
    if (!last || FREE.has(last.state) || (besideLost && last.state === 'lost')) await addNext(tx, platform, show, accountId, session, last?.id ?? null)
  }

  async function giveNow(tx: Tx, accountId: AccountId, message: WaitingMessage, turn: Newest | null): Promise<boolean> {
    const { id, session, from, person, writtenBy } = message
    if (!turn || from === null || writtenBy?.by !== 'agent' || !await takesNow(tx, platform.config.messagesNow, accountId, turn.id)) return false
    if ((await tx.query(`select 1 from runs_waiting where account_id = $1 and session_id = $2 and ${WAITS} and id <> $3 limit 1`, [accountId, session, id])).rowCount) return false
    const pass = await inside.take(tx, accountId, { turn: turn.id, from, person, writer: writtenBy.run })
    if (!pass) return false
    try {
      await inside.mayRead(tx, accountId, message, turn.id)
    } catch (error) {
      if (error instanceof HttpError && error.status < 500) return false
      throw error
    }
    await pass()
    await handTo(tx, platform, accountId, id, turn.id)
    await inside.wake(tx, accountId)
    return true
  }

  const own = ownWith({ hold, goesOn })

  return {
    own,
    hold,

    async put(tx, accountId, { session, person, from, writtenBy, key, countsFor, message, carries }, { besideLost = false, now = false } = {}) {
      const last = await hold(tx, accountId, session)
      if ((await goneOf(tx, accountId, { session, from })).length) throw new HttpError(404, 'chat_deleted', 'That chat was deleted.')
      const { rows: [added] } = await tx.query<WaitingMessage>(
        `insert into runs_waiting (id, account_id, session_id, person_id, from_session, written_by, request_key, counts_for, message, carries, sent_at)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) on conflict (account_id, request_key) do nothing returning ${FIELDS}`,
        [newId('wait', clock.now().getTime()), accountId, session, person, from, writtenBy && JSON.stringify(writtenBy), key, countsFor, message, carries, clock.now()],
      )
      const { rows: [known] } = added ? { rows: [added] } : await tx.query<WaitingMessage>(`select ${FIELDS} from runs_waiting where account_id = $1 and request_key = $2`, [accountId, key])
      if (!known || known.person !== person || known.session !== session) throw new HttpError(404, 'not_found', 'Not found.')
      if (known.state === 'waiting') await goesOn(tx, accountId, session, last, besideLost)
      const isInside = now && !!added && await giveNow(tx, accountId, added, last)
      if (added) await show(tx, accountId, session, true)
      return { message: known, isNew: !!added, isInside }
    },

    async held(q, accountId, sessions) {
      if (!sessions.length) return new Map()
      const { rows } = await q.query<{ session: string; run: RunId; state: HeldBy['state']; since: Date; at: Date; reason: string | null; limit: PlanLimit | null; isOwn: boolean }>(
        `select first.session_id as session, first.own as "isOwn", r.id as run, r.state, r.created_at as since, case when r.state = 'lost' then r.lease_expires_at else coalesce(r.ended_at, r.created_at) end as at, r.reason, r.plan_limit as "limit"
         from (select distinct on (session_id) session_id, starts_after, from_session is null as own from runs_waiting where account_id = $1 and session_id = any($2) and ${WAITS} and paused_at is null order by session_id, ${IN_ORDER}) first
         cross join lateral (select id, ${stateIn('runs_runs')} as state, lease_expires_at, ended_at, created_at, reason, plan_limit from runs_runs where account_id = $1 and session_id = first.session_id and turn is null order by n desc limit 1) r
         where r.state in ('failed', 'stopped', 'waiting_input', 'lost') and r.id is distinct from first.starts_after`,
        [accountId, sessions],
      )
      return new Map(rows.map(({ session, run, state, since, at, reason, limit, isOwn }) => [session, { run, state, since, isOwn, at: reason === WITHDRAWN ? new Date(at.getTime() + WITHDRAWN_MS) : at, resetsAt: reason === 'plan_limit' ? limit?.resetsAt ?? null : null }]))
    },

    async ownWaits(q, accountId, session) {
      const { rows } = await q.query<{ paused: boolean }>("select paused_at is not null as paused from runs_waiting where account_id = $1 and session_id = $2 and state = 'own_waiting'", [accountId, session])
      if (!rows.length) return null
      const last = await newest(q, accountId, session)
      return rows.some(({ paused }) => paused) || (last && (last.state === 'failed' || last.state === 'stopped' || last.state === 'lost')) ? 'held' : 'goes'
    },

    mayStart(check) {
      checks.push(check)
    },

    startsAt(place) {
      places.push(place)
    },

    async of(q, accountId, from) {
      return (await q.query<WaitingMessage>(`select ${FIELDS} from runs_waiting where account_id = $1 and from_session = $2 order by n`, [accountId, from])).rows
    },

    async countFor(q, accountId, countsFor, prefix) {
      const { rows } = await q.query<{ n: number }>('select count(*)::int as n from runs_waiting where account_id = $1 and counts_for = $2 and starts_with(request_key, $3)', [accountId, countsFor, prefix])
      return rows[0]!.n
    },

    async lockChats(tx, accountId, sessions) {
      const { rows } = await tx.query<{ session: string }>('select distinct session from unnest($1::text[]) as chat(session) order by session', [sessions])
      for (const { session } of rows) await lock(tx, accountId, session)
    },

    async stop(tx, accountId, ids, reason) {
      const { rows: sessions } = await tx.query<{ session: string }>("select distinct session_id as session from runs_waiting where account_id = $1 and id = any($2) and state = 'waiting' order by session_id", [accountId, ids])
      if (!sessions.length) return []
      for (const { session } of sessions) await lock(tx, accountId, session)
      await holdWorkspace(tx, accountId)
      const { rows } = await tx.query<{ id: string }>("update runs_waiting set state = 'stopped', reason = $3, ended_at = $4 where account_id = $1 and id = any($2) and state = 'waiting' returning id", [accountId, ids, reason, clock.now()])
      for (const { session } of sessions) await show(tx, accountId, session, true)
      return rows.map(({ id }) => id)
    },

    async stopInside(tx, accountId, ids, reason) {
      if (!ids.length) return []
      await holdWorkspace(tx, accountId)
      const ended = await endInside(tx, platform, 'account_id = $1 and id = any($2)', [accountId, ids, reason])
      for (const session of new Set(ended.map(one => one.session))) await show(tx, accountId, session, true)
      return ended.flatMap(({ id, isOver }) => (isOver ? [id] : []))
    },

    async startsLeft() {
      const { rows } = await db.query<{ accountId: AccountId; session: string }>(
        `select line.account_id as "accountId", line.session_id as session
         from (select distinct on (account_id, session_id) account_id, session_id, starts_after from runs_waiting where ${WAITS} and paused_at is null order by account_id, session_id, ${IN_ORDER}) line
         cross join lateral (select id, ${stateIn('runs_runs')} as state from runs_runs where account_id = line.account_id and session_id = line.session_id and turn is null order by n desc limit 1) last
         where last.state = 'done' and line.starts_after is distinct from last.id limit ${AT_ONCE}`)
      for (const { accountId, session } of rows) await db.tx(async tx => {
        const last = await hold(tx, accountId, session)
        if (last?.state === 'done' && (await head(tx, accountId, session))?.startsAfter !== last.id) await addNext(tx, platform, show, accountId, session, last.id)
      })
      return rows.length
    },

    async begin({ owner: accountId, session, after }) {
      const one = await head(db, accountId, session)
      const last = await newest(db, accountId, session)
      if (!one || one.startsAfter !== after || (last?.id ?? null) !== after) return
      const lookAgain = (act?: (tx: Tx) => Promise<unknown>) => db.tx(async tx => {
        const now = await hold(tx, accountId, session)
        await act?.(tx)
        if ((now?.id ?? null) !== after) return
        const first = await head(tx, accountId, session)
        if (first?.startsAfter === after && mayBegin(now, after)) await addNext(tx, platform, show, accountId, session, after)
        else await leaveLine(tx, platform, accountId, session)
      })
      if (!mayBegin(last, after) || isLate(one, last, clock.now())) return lookAgain()
      const chosen = last?.chosen.length && one.writtenBy?.by === 'agent' ? await bothMayChange(accountId, one.writtenBy.run, last.chosen) : []
      const at = one.from === null || after === null ? [] : await Promise.all(places.map(place => place(accountId, one, after)))
      try {
        await start(accountId, one.sent ? { ...await input(accountId, one.sent, one.insteadOf), sessionId: session, requestId: one.key, message: one.message, startedBy: one.person } : {
          sessionId: session, requestId: one.key, message: one.message, startedBy: one.person, carries: one.carries, ...(one.writtenBy && { writtenBy: one.writtenBy }),
          ...(last && { kind: last.kind === 'document' ? 'document' : 'chat', issueId: last.issue_id, documentId: last.document_id, projectId: last.project_id }), ...(chosen.length > 0 && { sources: chosen, chosen }), ...at.find(Boolean),
        }, {
          fromLine: one.id,
          async still(tx) {
            if (!mayBegin(await newest(tx, accountId, session), after)) throw new NotNow()
          },
          async also(tx, run) {
            await became(tx, accountId, one, run.id, after)
            if (one.from === null) {
              await own.mayBegin(tx, accountId, one, run)
              return show(tx, accountId, session)
            }
            for (const check of checks) await check(tx, accountId, one, run)
            await show(tx, accountId, session, true)
          },
        })
      } catch (error) {
        if (error instanceof NotNow) return lookAgain()
        if (!(error instanceof HttpError) || error.status >= 500) throw error
        if (error.code === 'session_busy') {
          const now = await newest(db, accountId, session)
          if (mayBegin(now, after)) throw error
          return lookAgain()
        }
        await lookAgain(async tx => {
          const gone = await goneOf(tx, accountId, one)
          if (gone.length) return forgetLine(tx, platform, show, accountId, gone)
          if (one.from === null) return (await head(tx, accountId, session))?.id === one.id ? own.refuse(tx, accountId, one, error) : undefined
          await tx.query("update runs_waiting set state = 'refused', reason = $3, ended_at = $4 where account_id = $1 and id = $2 and state = 'waiting'", [accountId, one.id, error.code, clock.now()])
          await show(tx, accountId, session, true)
          await tell(tx, platform, accountId, `${one.id}:refused`, [one])
        })
        log.warn('runs.line_not_started', { message: one.id, code: error.code })
      }
    },
  }
}
