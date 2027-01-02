import type { AgentId, NotNow } from '../../../../shared/index.ts'
import { HttpError, type AccountId, type MachineId, type Platform, type Queryable, type RunId, type Tx } from '../../platform/index.ts'
import type { RunnerCommand } from '../machines/index.ts'
import { WRITER_CARRIES } from './laterMessages.ts'
import { quoteSpans } from './outsideText.ts'
import { saidByChat } from './prompt.ts'
import { nextChange } from './waitingSend.ts'
import type { Sent } from './ownLine.ts'
import type { RunRow } from './store.ts'

const TOLD_AGAIN_MS = 2000
const ASKED_BACK_AGAIN_MS = 10_000
const LOOK_AGAIN_MS = 250
const MOST_UNREAD = 10
const AT_ONCE = 200

export type SaidInside = { accountId: AccountId; runId: RunId; sessionId: string; startedBy: AccountId; agent: AgentId; outside: boolean; web: boolean; message: string }
export type CostsOf = (q: Queryable, accountId: AccountId, source: string | null) => Promise<boolean | null>
export type AddsInside = (tx: Tx, said: SaidInside) => Promise<string | null>

type Clock = Pick<Platform, 'clock'>
type Event = { type: string } & Record<string, unknown>
type Turn = Pick<RunRow, 'id' | 'state' | 'takes_messages' | 'agent' | 'model' | 'agent_model' | 'source' | 'machine_id' | 'claimed_by' | 'issue_id' | 'document_id' | 'project_id' | 'sources'>
type List = Record<'read' | 'unread' | 'unclear', ReadonlySet<string>> & { isWhole: boolean }

const IS_OWN = 'from_session is null'

const backInLineFields = (late = false) => {
  const ends = late ? `(leaves_at is not null or not (${IS_OWN}))` : 'leaves_at is not null'
  return `run_id = null, handed_at = null, told_at = null, taken_at = null, starts_after = null, leaves_at = null,
  state = case when ${ends} then 'stopped' when ${IS_OWN} then 'own_waiting' else 'waiting' end,
  reason = case when leaves_at is not null then case when ${IS_OWN} then 'taken_back' else coalesce(reason, 'taken_back') end ${late ? `when ${IS_OWN} then 'late_report' else 'turn_lost'` : ''} end, ended_at = case when ${ends} then $2::timestamptz end${late ? `, paused_at = case when ${IS_OWN} then ${nextChange('$2')} end` : ''}`
}

const BACK = backInLineFields()

const UNCLEAR = `state = 'unclear', ended_at = null, sent = coalesce(sent, '{}')`

export const mayTakeMessages = (row: Pick<RunRow, 'work' | 'factory' | 'turn' | 'ask' | 'tool' | 'mode' | 'agreed' | 'agent'>, agents: readonly { id: string; takesMessages?: true }[], startedFrom: string | null): boolean =>
  !row.work && !row.factory && !row.turn && !row.ask && !row.tool && row.mode !== 'chat' && !row.agreed && startedFrom === null && agents.some(agent => agent.id === row.agent && agent.takesMessages === true)

const isOther = (asked: string | null | undefined, now: string | null): boolean => !!asked && asked !== now

function bringsMore({ files, quote, tool, factory, documentId, issueId, projectId, sources = [], addedByHand = [], agent, model, pick, machineId }: Sent, message: string, turn: Turn): NotNow | null {
  if (files?.length) return 'file'
  if (quote?.some(from => from.run || from.document) || quoteSpans(message, true).length > 0) return 'quote'
  const has = new Set([...turn.sources, turn.issue_id, turn.document_id, turn.project_id])
  if (tool || factory || isOther(documentId, turn.document_id) || isOther(issueId, turn.issue_id) || isOther(projectId, turn.project_id) || [...sources, ...addedByHand].some(id => !has.has(id))) return 'document'
  if (isOther(agent, turn.agent) || isOther(pick?.agent, turn.agent) || isOther(pick?.source, turn.source) || isOther(machineId ?? pick?.machine, turn.claimed_by) || [model, pick?.model].some(name => !!name && name !== turn.model && name !== turn.agent_model)) return 'other_ai'
  return null
}

const isFull = async (tx: Tx, run: RunId): Promise<boolean> =>
  (await tx.query<{ count: number }>("select count(*)::int as count from runs_waiting where run_id = $1 and state = 'handed'", [run])).rows[0]!.count >= MOST_UNREAD

async function openTurn(tx: Tx, isOn: boolean, accountId: AccountId, run: RunId): Promise<Turn | NotNow> {
  const { rows: [turn] } = await tx.query<Turn>('select id, state, takes_messages, agent, model, agent_model, source, machine_id, claimed_by, issue_id, document_id, project_id, sources from runs_runs where account_id = $1 and id = $2', [accountId, run])
  if (!isOn || !turn?.takes_messages) return 'agent'
  return turn.state === 'running' ? turn : 'stopping'
}

export async function takesNow(tx: Tx, isOn: boolean, accountId: AccountId, run: RunId): Promise<boolean> {
  return typeof await openTurn(tx, isOn, accountId, run) !== 'string' && !await isFull(tx, run)
}

export async function whyNotNow(tx: Tx, isOn: boolean, accountId: AccountId, run: RunId, message: string, sent: Sent | null, costs: (source: string | null) => Promise<boolean | null>): Promise<NotNow | null> {
  const turn = await openTurn(tx, isOn, accountId, run)
  if (typeof turn === 'string') return turn
  const more = bringsMore(sent ?? {}, message, turn)
  if (more) return more
  if (sent?.costs === false && await costs(turn.source)) return 'costs'
  return await isFull(tx, run) ? 'full' : null
}

export async function handTo(tx: Tx, { clock }: Clock, accountId: AccountId, id: string, run: RunId): Promise<void> {
  await tx.query(
    `update runs_waiting set state = 'handed', run_id = $3, handed_at = $4, let_go_at = ${nextChange('$4')}, told_at = null, taken_at = null, leaves_at = null, not_now = null, reason = null, starts_after = null, paused_at = null
     where account_id = $1 and id = $2 and state = case when ${IS_OWN} then 'own_waiting' else 'waiting' end`, [accountId, id, run, clock.now()])
}

export type Giving = {
  adds: AddsInside
  givesLess(tx: Tx, run: RunId): Promise<boolean>
  costs(tx: Tx, run: RunId): Promise<boolean>
  may(tx: Tx, messageId: string): Promise<boolean>
  ended(tx: Tx, messageId: string): Promise<void>
  hold(tx: Tx): Promise<unknown>
  show(tx: Tx, session: string): Promise<void>
}

const IS_FREE = `${IS_OWN} and (sent->>'costs')::boolean is false`

const isDue = (before: string): string => `(told_at is null or told_at < leaves_at or told_at <= ${before}::timestamptz - case when taken_at is null then interval '0' else interval '${ASKED_BACK_AGAIN_MS - TOLD_AGAIN_MS} milliseconds' end)`

const TO_SAY = `run_id = any($1) and state = 'handed' and (taken_at is null or leaves_at is not null) and ${isDue('$2')} and ($3 or told_at is not null)`

async function guarded(tx: Tx, work: () => Promise<unknown>, failed: (error: unknown) => unknown): Promise<void> {
  await tx.query('savepoint giving')
  try {
    await work()
  } catch (error) {
    await tx.query('rollback to savepoint giving')
    await failed(error)
  }
  await tx.query('release savepoint giving')
}

async function checked(tx: Tx, { clock, log }: Clock & Pick<Platform, 'log'>, which: readonly [readonly RunId[], Date, boolean], { givesLess, costs, may, ended, hold, show }: Giving): Promise<string[]> {
  const { rowCount } = await tx.query(`select 1 from runs_waiting where ${TO_SAY} and taken_at is null limit 1`, [...which])
  if (!rowCount) return []
  await hold(tx)
  const { rows: toSay } = await tx.query<{ run: RunId; hasOwn: boolean; hasFree: boolean }>(`select run_id as run, bool_or(${IS_OWN}) as "hasOwn", bool_or(${IS_FREE}) as "hasFree" from runs_waiting where ${TO_SAY} and taken_at is null group by run_id order by run_id`, [...which])
  const [less, costly, unknown, shown] = [new Set<RunId>(), new Set<RunId>(), new Set<RunId>(), new Set<string>()]
  const warn = (about: object, error: unknown) => log.warn('runs.message_not_checked', { ...about, error: error instanceof Error ? error.message : String(error) })
  for (const { run, hasOwn, hasFree } of toSay) if (hasOwn) await guarded(tx, async () => {
    if (await givesLess(tx, run)) less.add(run)
    if (hasFree && await costs(tx, run)) costly.add(run)
  }, error => {
    unknown.add(run)
    warn({ run }, error)
  })
  const { rows } = await tx.query<{ id: string; run: RunId; session: string; isOwn: boolean; isFree: boolean; isNew: boolean }>(
    `select id, run_id as run, session_id as session, ${IS_OWN} as "isOwn", ${IS_FREE} as "isFree", told_at is null as "isNew" from runs_waiting where ${TO_SAY} and taken_at is null order by handed_at, n for update`, [...which])
  const left: string[] = []
  for (const { id, run, session, isOwn, isFree, isNew } of rows) {
    const why: NotNow | null = isFree && costly.has(run) ? 'costs' : less.has(run) ? 'agent' : null
    if (isOwn && unknown.has(run)) left.push(id)
    else await guarded(tx, async () => {
      if (isOwn ? !why : await may(tx, id)) return
      if (!isNew) return void left.push(id)
      await tx.query(`update runs_waiting set ${BACK}, not_now = $3 where id = $1`, [id, clock.now(), isOwn ? why : null])
      shown.add(session)
    }, async error => {
      const isRefused = error instanceof HttpError && error.status < 500
      if (isRefused && isNew) {
        await tx.query("update runs_waiting set state = 'stopped', reason = $2, ended_at = $3, run_id = null where id = $1", [id, error.code, clock.now()])
        shown.add(session)
        return ended(tx, id)
      }
      left.push(id)
      if (!isRefused) warn({ message: id }, error)
    })
  }
  for (const session of shown) await show(tx, session)
  return left
}

export async function sayTo(tx: Tx, platform: Clock & Pick<Platform, 'log'>, isOn: boolean, accountId: AccountId, machineId: MachineId, running: readonly RunId[], giving: Giving): Promise<{ commands: RunnerCommand[]; againMs: number }> {
  if (!running.length) return { commands: [], againMs: Infinity }
  const now = platform.clock.now()
  const { rows: waiting } = await tx.query<{ run: RunId; due: boolean; isOpen: boolean }>(
    `select w.run_id as run, bool_or(${isDue('$4')}) as due, bool_or(w.taken_at is null) as "isOpen" from runs_waiting w join runs_runs r on r.id = w.run_id
     where w.account_id = $1 and w.run_id = any($3) and w.state = 'handed' and (w.taken_at is null or w.leaves_at is not null) and r.claimed_by = $2 and r.state = 'running' group by w.run_id`,
    [accountId, machineId, running, new Date(now.getTime() - TOLD_AGAIN_MS)])
  const due = waiting.filter(one => one.due).map(one => one.run)
  const againMs = !waiting.length ? Infinity : waiting.some(one => one.isOpen) ? TOLD_AGAIN_MS : ASKED_BACK_AGAIN_MS
  if (!due.length) return { commands: [], againMs }
  const { rows: held } = await tx.query<Omit<SaidInside, 'accountId' | 'message'> & { id: RunId }>(
    `select id, id as "runId", session_id as "sessionId", coalesce(started_by, account_id) as "startedBy", agent, mode is distinct from 'work' as outside, web and read is null as web from runs_runs where id = any($1) and state = 'running' for update skip locked`, [due])
  const which = [held.map(one => one.id), new Date(now.getTime() - TOLD_AGAIN_MS), isOn] as const
  const left = await checked(tx, platform, which, giving)
  const { rows } = await tx.query<{ id: string; run: RunId; message: string; byChat: boolean; outside: boolean; keeps: boolean; leaves: boolean }>(
    `with told as (
       update runs_waiting set told_at = $4 where ${TO_SAY} and (leaves_at is not null or not (id = any($5)))
       returning id, run_id, message, taken_at, leaves_at, handed_at, n, not (${IS_OWN}) as by_chat, ${WRITER_CARRIES} as outside
     ) select id, run_id as run, message, by_chat as "byChat", outside, taken_at is not null or id = any($5) as keeps, leaves_at is not null as leaves from told order by handed_at, n`,
    [...which, now, left])
  const turns = new Map(held.map(({ id, ...turn }) => [id, turn]))
  const commands: RunnerCommand[] = []
  for (const { id, run, message, byChat, outside, keeps, leaves } of rows) {
    if (!keeps) commands.push({ type: 'say', runId: run, message: id, text: byChat ? saidByChat(message, outside) : [message, await giving.adds(tx, { accountId, message, ...turns.get(run)! })].filter(Boolean).join('\n\n') })
    if (leaves) commands.push({ type: 'unsay', runId: run, message: id })
  }
  return { commands, againMs: held.length < due.length ? LOOK_AGAIN_MS : againMs }
}

const wordsIn = (value: unknown): string[] => (Array.isArray(value) ? value.filter(id => typeof id === 'string') : [])

const listIn = (events: readonly Event[]): List | null => {
  const end = events.find(event => event.type === 'done' || event.type === 'failed' || event.type === 'stopped' || event.type === 'question')
  if (!end) return null
  const { read, unread, unclear } = (end['messages'] ?? {}) as Record<string, unknown>
  return { read: new Set(wordsIn(read)), unread: new Set(wordsIn(unread)), unclear: new Set(wordsIn(unclear)), isWhole: end['reason'] !== 'runner_restarted' }
}

const set = async (tx: Tx, run: RunId, ids: readonly string[], states: readonly string[], to: string, at: Date): Promise<number> =>
  (await tx.query(`update runs_waiting set ${to} where run_id = $1 and id = any($3) and state = any($4) and $2::timestamptz is not null`, [run, at, ids, states])).rowCount ?? 0

const READ = "state = 'read', reason = null, ended_at = coalesce(ended_at, $2)"

async function byList(tx: Tx, run: RunId, list: List, now: Date, isLate: boolean): Promise<number> {
  const { rows } = await tx.query<{ id: string; state: string }>("select id, state from runs_waiting where run_id = $1 and state in ('handed', 'read', 'unclear')", [run])
  const ids = rows.map(({ id }) => id)
  const unread = rows.flatMap(({ id, state }) => (list.unread.has(id) || (list.isWhole && state !== 'read' && !list.read.has(id) && !list.unclear.has(id)) ? [id] : []))
  const read = await set(tx, run, ids.filter(id => list.read.has(id)), ['handed', 'unclear'], READ.replace('$2', 'taken_at, told_at, $2'), now)
  const unclear = await set(tx, run, ids.filter(id => list.unclear.has(id)), ['handed', 'read'], UNCLEAR, now)
  return read + unclear + await set(tx, run, unread, ['handed', 'read', 'unclear'], backInLineFields(isLate), now)
}

export async function heardMessages(tx: Tx, { clock }: Clock, run: RunId, events: readonly Event[], isLate = false): Promise<boolean> {
  const now = clock.now()
  const justBefore = new Date(now.getTime() - 1)
  let changes = 0
  for (const { type, ...said } of events) {
    const { id, state } = said as Record<string, unknown>
    if (type !== 'message' || typeof id !== 'string') continue
    if (state === 'taken') await set(tx, run, [id], ['handed'], 'taken_at = coalesce(taken_at, $2)', now)
    if (state === 'read') changes += await set(tx, run, [id], ['handed', 'unclear'], READ, justBefore)
    if (state === 'late') changes += await set(tx, run, [id], ['handed'], `${BACK}, not_now = 'stopping'`, now)
    if (state === 'back') changes += await set(tx, run, [id], ['handed'], BACK, now)
  }
  const list = listIn(events)
  if (list) changes += await byList(tx, run, list, now, isLate)
  return changes > 0
}

export async function noList(tx: Tx, { clock }: Clock, runs: readonly RunId[]): Promise<boolean> {
  const { rowCount: unclear } = await tx.query(`update runs_waiting set ${UNCLEAR} where run_id = any($1) and state = 'handed' and told_at is not null`, [runs])
  const { rowCount: back } = await tx.query(`update runs_waiting set ${BACK} where run_id = any($1) and state = 'handed'`, [runs, clock.now()])
  await tx.query("update runs_waiting set sent = null where run_id = any($1) and state = 'read' and sent is not null", [runs])
  return !!unclear || !!back
}

export async function noListBefore(tx: Tx, platform: Clock, accountId: AccountId, session: string, run: RunId): Promise<boolean> {
  const { rows } = await tx.query<{ id: RunId }>("select distinct run_id as id from runs_waiting where account_id = $1 and session_id = $2 and state = 'handed' and run_id <> $3", [accountId, session, run])
  return rows.length > 0 && noList(tx, platform, rows.map(({ id }) => id))
}

const HAS_OLD_REASON = "account_id = $1 and session_id = $2 and from_session is null and state = 'own_waiting' and not_now not in ('file', 'quote')"

export async function hasOldReasons(tx: Tx, accountId: AccountId, session: string): Promise<boolean> {
  return !!(await tx.query(`select 1 from runs_waiting where ${HAS_OLD_REASON} limit 1`, [accountId, session])).rowCount
}

export async function forgetReasons(tx: Tx, accountId: AccountId, session: string): Promise<boolean> {
  return !!(await tx.query(`update runs_waiting set not_now = null where ${HAS_OLD_REASON}`, [accountId, session])).rowCount
}

export async function backInLine(tx: Tx, { clock }: Clock, run: RunId): Promise<boolean> {
  return !!(await tx.query(`update runs_waiting set ${BACK} where run_id = $1 and state = 'handed'`, [run, clock.now()])).rowCount
}

const IS_OVER = `(r.id is null or r.state not in ('queued', 'running', 'stopping', 'lost') or (r.state = 'lost' and (
  (r.lease_hash is null and r.late->>'lease' is null) or exists (select 1 from runs_runs newer where newer.account_id = r.account_id and newer.session_id = r.session_id and newer.turn is null and newer.n > r.n))))`

export async function leftInside(q: Queryable, isOn: boolean): Promise<{ accountId: AccountId; session: string; run: RunId; isOver: boolean }[]> {
  return (await q.query<{ accountId: AccountId; session: string; run: RunId; isOver: boolean }>(
    `select distinct w.account_id as "accountId", w.session_id as session, w.run_id as run, ${IS_OVER} as "isOver" from runs_waiting w left join runs_runs r on r.account_id = w.account_id and r.id = w.run_id
     where w.state = 'handed' and (${IS_OVER} or (not $1 and w.told_at is null)) limit ${AT_ONCE}`, [isOn])).rows
}

export async function backUntold(tx: Tx, { clock }: Clock, run: RunId): Promise<boolean> {
  return !!(await tx.query(`update runs_waiting set ${BACK} where run_id = $1 and state = 'handed' and told_at is null`, [run, clock.now()])).rowCount
}
