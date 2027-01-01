import type { AgentId } from '../../../../shared/index.ts'
import { can, isAgent, nameOf } from '../../platform/agents/agentList.ts'
import type { Holds } from '../../platform/holders/holders.ts'
import { HttpError, newId, type AccountId, type MachineId, type Platform, type Queryable, type RunId, type Tx } from '../../platform/index.ts'
import type { Computer, RunSpec } from '../machines/index.ts'
import { notedWith } from './watched.ts'
import { carriedBy } from './carried.ts'
import { choose, type Choice, type Known } from './choose.ts'
import type { OutsideNow } from './judged.ts'
import { modelLabel, withUsual } from './chosenModel.ts'
import { accountOf, markOf, type Marked } from './marks.ts'
import { nextModel } from './nextModel.ts'
import { LEASE_MS, type RunRow } from './store.ts'

export type AskWay = 'fork' | 'again' | 'saved'
export type AskOf = { way: AskWay; of: string; run: RunId; by: string; at: RunRow['state']; until?: string }
export type AskWhere = { of: string; seen: readonly RunId[]; hidden: readonly RunId[]; by: RunId; before: RunId | null; onlySaved: boolean; notOn?: MachineId | null; hasOutside?: boolean }
export type AskPlan = { way: AskWay; agent: AgentId; of: string; run: RunId; at: RunRow['state']; by: RunId; seen: readonly RunId[]; hidden: readonly RunId[]; machine: MachineId; resume: string | null; folder: string; outside: boolean; usedWeb: boolean; chosen: Choice; nextModel: string | null }
export type AskRefusal = { refused: { reason: 'empty' | 'not_ready' | 'not_held'; text: string } }
export type NewAsk = { talk: string; requestId: string; person: AccountId; bySession: string; message: string; prompt: string; documents?: readonly string[]; hasOutside?: boolean }
export type AskEnd = { state: RunRow['state']; way: AskWay; machine: MachineId | null; question: string; text: string | null; error: string | null; reason: string | null; resetsAt: string | null; outside: boolean; endedAt: Date | null; given: Date | null; wasTaken: boolean }

export type AskArriving = { run: RunId; of: string; by: string; person: AccountId; source: string | null; account: string | null; outside: boolean }
export type MayArrive = (tx: Tx, accountId: AccountId, ask: AskArriving) => Promise<{ reason: string; error: string } | 'stays' | null>

export type PersonWrote = 'inside' | 'in_line'

export type Asks = {
  plan(accountId: AccountId, person: AccountId, where: AskWhere): Promise<AskPlan | AskRefusal>
  mayArrive(check: MayArrive): void
  hold(tx: Tx, accountId: AccountId, talk: string): Promise<void>
  start(tx: Tx, accountId: AccountId, plan: AskPlan, ask: NewAsk): Promise<RunId | null>
  read(q: Queryable, accountId: AccountId, runs: readonly RunId[]): Promise<ReadonlyMap<RunId, AskEnd>>
  wait(accountId: AccountId, run: RunId, signal: AbortSignal): Promise<void>
  until<Found>(keys: readonly string[], signal: AbortSignal, look: () => Promise<Found | null>): Promise<Found | null>
  personWrites(accountId: AccountId, run: RunId, since: Date, signal: AbortSignal): Promise<PersonWrote | null>
  stop(tx: Tx, accountId: AccountId, runs: readonly RunId[], silentMs: number): Promise<void>
  endNotTaken(tx: Tx, accountId: AccountId, run: RunId, silentMs: number): Promise<void>
  endsFor(tx: Tx, accountId: AccountId, run: RunId, ending: { reason: string; error: string }, until: string | null): Promise<void>
  drop(tx: Tx, accountId: AccountId, runs: readonly RunId[], ending: { reason: string; error: string }): Promise<void>
  takeBack(tx: Tx, accountId: AccountId, run: RunId, silentMs: number): Promise<boolean>
  forget(tx: Tx, accountId: AccountId, talks: readonly string[]): Promise<void>
}

type Deps = {
  platform: Pick<Platform, 'db' | 'clock'>
  computers(accountId: AccountId): Promise<readonly Computer[]>
  computer(tx: Tx, accountId: AccountId, machine: MachineId): Promise<Pick<Computer, 'lastSeenAt'> | null>
  facts(accountId: AccountId, computers: readonly Computer[]): Promise<Known>
  holds(accountId: AccountId): Holds
  notClosed(tx: Tx, who: { accountId: AccountId; person: AccountId }, agent: string | null): Promise<void>
  givenTo(accountId: AccountId, runs: readonly string[], options: { tx: Tx }): Promise<string[]>
  watchedIn(accountId: AccountId, runs: readonly RunId[], tx: Tx): Promise<ReadonlySet<string>>
  closedRuns(accountId: AccountId, runs: readonly string[], options: { tx: Tx }): Promise<ReadonlySet<string>>
  openRuns(tx: Tx, reader: { workspace: AccountId; person: AccountId }, runs: readonly RunId[]): Promise<ReadonlySet<string>>
  outsideNow: OutsideNow
  folderFor(session: string): string
  lock(tx: Tx, accountId: AccountId, session: string): Promise<void>
  added(tx: Tx, accountId: AccountId): Promise<void>
  tail(run: string): { heard: Promise<void>; off(): void }
  tailReady(): Promise<boolean>
  heardOrDone(heard: Promise<void>, signal: AbortSignal): Promise<void>
  stopRun(tx: Tx, accountId: AccountId, run: RunId): Promise<void>
  locked(tx: Tx, accountId: AccountId, run: RunId): Promise<RunRow | null>
  endRun(tx: Tx, row: RunRow, ending: { reason: string; error: string }): Promise<void>
}

type Turn = Marked & { id: RunId; agent: string; source: string | null; model: string | null; reported: string | null; machine: MachineId | null; folder: string; talk: string | null; without: string[]; isWork: boolean; state: RunRow['state']; ask: AskOf | null }

const TURN = `id, agent, source, model, agent_model as reported, claimed_by as machine, folder, case when not coalesce(late ? 'end', false) then agent_session_id end as talk, without, work, work is not null as "isWork", bound, picked_account, state, ask`
const modelOf = (chosen: Choice, { source, model, reported }: Turn) => nextModel(chosen, { source, asked: model, reported })

const OVER: ReadonlySet<RunRow['state']> = new Set(['done', 'failed', 'stopped'])
const CHANGES: ReadonlySet<RunRow['state']> = new Set(['running', 'stopping', 'lost'])
const LOOK_AGAIN_MS = 1000
const LOOK_ANYWAY_MS = 5000
const TAKEN_MESSAGE_ENDS_WAITS_MS = 60_000
const LONGEST_WAIT_MS = 30 * 60_000

export const ASK_CLOSED = { reason: 'source_closed', error: 'Something in that chat was deleted or is private now, so it gave no answer.' }
export const ASK_TOO_LATE = { reason: 'ask_too_late', error: 'The computer of that chat was away for too long, so the question was dropped.' }
const LOST = { reason: 'ask_lost', error: 'The computer of that chat lost contact before it had an answer.' }

export const askSpec = (row: Pick<RunRow, 'ask' | 'mode'>): Partial<RunSpec> =>
  !row.ask ? {} : row.ask.way === 'saved' ? { mode: 'chat', web: false, streams: [] } : { mode: row.mode ?? 'outside', web: false, ask: row.ask.way, streams: [] }

export function endedAsk(row: RunRow): void {
  if (row.stop_requested_at) Object.assign(row, { state: 'stopped', result_text: null, error: null, reason: null })
  if (row.state === 'waiting_input') Object.assign(row, { state: 'done', result_text: row.question })
  if (row.state === 'lost') Object.assign(row, { state: 'failed', ...LOST })
  Object.assign(row, { question: null, prompt: '', streamed: false, shown_seq: row.last_seq, result_files: [], lost_while: null, lease_expires_at: null, queued_reason: null, queued_cause: null, held_since: null })
}

const LEASE_OF_GIVEN = `case when state in ('running', 'stopping') and confirmed_at is null and last_seq = 0 then lease_expires_at end as lease`
const givenAt = ({ lease }: { lease: Date | null }): Date | null => lease && new Date(lease.getTime() - LEASE_MS)

const refusal = (reason: AskRefusal['refused']['reason'], text: string): AskRefusal => ({ refused: { reason, text } })

const read: Asks['read'] = async (q, accountId, runs) => {
  if (!runs.length) return new Map()
  const { rows } = await q.query<Pick<RunRow, 'id' | 'message' | 'state' | 'ask' | 'machine_id' | 'result_text' | 'error' | 'reason' | 'plan_limit' | 'mode' | 'ended_at'> & { lease: Date | null; taken: boolean }>(`select id, message, state, ask, machine_id, result_text, error, reason, plan_limit, mode, ended_at, confirmed_at is not null as taken, ${LEASE_OF_GIVEN} from runs_runs where account_id = $1 and id = any($2) and ask is not null`, [accountId, runs])
  return new Map(rows.flatMap(row => (row.ask ? [[row.id, { state: row.state, way: row.ask.way, machine: row.machine_id, question: row.message, text: row.result_text, error: row.error, reason: row.reason, resetsAt: row.reason === 'plan_limit' ? row.plan_limit?.resetsAt ?? null : null, outside: row.mode !== 'work', endedAt: row.ended_at, given: givenAt(row), wasTaken: row.taken }] as const] : [])))
}

export function createAsks({ platform: { db, clock }, computers, computer, facts, holds, notClosed, givenTo, watchedIn, closedRuns, openRuns, outsideNow, folderFor, lock, added, tail, tailReady, heardOrDone, stopRun, locked, endRun }: Deps): Asks & { endingAtTake(tx: Tx, row: RunRow): ReturnType<MayArrive> } {
  const checks: MayArrive[] = []

  async function wasHeard(tx: Tx, accountId: AccountId, machine: MachineId, since: Date): Promise<boolean> {
    const asked = (await computer(tx, accountId, machine))?.lastSeenAt
    if (!asked || new Date(asked) > since) return true
    const { rowCount } = await tx.query(`select 1 from runs_runs where claimed_by = $1 and state in ('running', 'stopping') and confirmed_at is not null and lease_expires_at > $2 limit 1`, [machine, new Date(since.getTime() + LEASE_MS)])
    return !!rowCount
  }

  async function isSilent(tx: Tx, accountId: AccountId, { machine, lease }: { machine: MachineId | null; lease: Date | null }, silentMs: number): Promise<boolean> {
    const given = givenAt({ lease })
    return !!given && !!machine && clock.now().getTime() - given.getTime() >= silentMs && !await wasHeard(tx, accountId, machine, given)
  }

  async function endingAtTake(tx: Tx, row: RunRow): ReturnType<MayArrive> {
    if (!row.ask) return null
    if (clock.now().getTime() - row.created_at.getTime() > LONGEST_WAIT_MS) return ASK_TOO_LATE
    const isOpen = !(await closedRuns(row.account_id, [row.id], { tx })).size && (await openRuns(tx, { workspace: row.account_id, person: row.started_by }, [row.ask.run])).has(row.ask.run)
    if (!isOpen) return ASK_CLOSED
    const { account_id: accountId, started_by: person, source, ask: { of, by } } = row
    for (const check of checks) {
      const ending = await check(tx, accountId, { run: row.id, of, by, person, source, account: accountOf(row).account ?? null, outside: row.mode !== 'work' })
      if (ending) return ending
    }
    return null
  }

  async function endNotTaken(tx: Tx, accountId: AccountId, run: RunId, silentMs: number): Promise<void> {
    const row = await locked(tx, accountId, run)
    if (!row?.ask) return
    const isGiven = (row.state === 'running' || row.state === 'stopping') && !row.confirmed_at && row.last_seq === 0
    if (row.state !== 'queued' && !(isGiven && await isSilent(tx, accountId, { machine: row.claimed_by, lease: row.lease_expires_at }, silentMs))) return
    const ending = row.state === 'stopping' ? ASK_CLOSED : await endingAtTake(tx, row)
    if (ending && ending !== 'stays') await endRun(tx, row, ending)
  }

  async function turns(accountId: AccountId, ids: readonly RunId[]): Promise<Turn[]> {
    const { rows } = await db.query<Turn>(`select ${TURN} from runs_runs where account_id = $1 and id = any($2) order by n`, [accountId, ids])
    return rows
  }

  return {
    async plan(accountId, person, { of, seen, hidden, by, before, onlySaved, notOn = null, hasOutside = false }) {
      const all = await turns(accountId, seen)
      const last = all.at(-1)
      if (!last) return refusal('empty', 'Nothing in that chat can be read now, so it can’t answer.')
      const { agent } = last
      if (!isAgent(agent)) return refusal('not_ready', 'This version of Legan doesn’t know the AI of that chat. Read the chat with read_chat.')
      const { outside: carries, usedWeb } = await carriedBy(db, accountId, person, [last.id, by], ids => outsideNow(accountId, ids))
      const outside = carries || hasOutside
      if (outside && !holds(accountId)(agent)) return refusal('not_held', `${nameOf(agent)} can’t take text from someone else, and your question or that chat holds such text. Read the chat with read_chat.`)
      const list = (await computers(accountId)).filter(({ id }) => id !== notOn)
      const known = await facts(accountId, list)
      const placed = (pick: NonNullable<Parameters<typeof choose>[0]['pick']>, modes: boolean, turn?: Marked): Choice | null => {
        try {
          const found = choose({ kind: 'chat', starter: person, pick: { ...pick, ...withUsual(pick.model, !!pick.model && turn?.bound?.model === pick.model) }, modes, outside, ...(turn && { mark: markOf(turn) }) }, known)
          return found.waiting || !found.machine || found.agent !== agent ? null : found
        } catch (error) {
          if (error instanceof HttpError) return null
          throw error
        }
      }
      const staying = (found: Choice | null): Choice | null =>
        found && placed({ ...(found.source ? { source: found.source, ...accountOf(found) } : { agent }), model: found.model, ...(notOn && { machine: found.machine }) }, true, { bound: found.bound, picked_account: found.picked })
      const about = { agent, of, run: last.id, at: last.state, by, seen, hidden, outside, usedWeb }
      const copied = (turn: Turn, way: 'fork' | 'again'): AskPlan | null => {
        const { machine, talk, source, model, folder } = turn
        if (!machine || !talk || !list.some(one => one.id === machine && one.agents.some(({ id, forks, problem }) => id === agent && forks && !problem))) return null
        const chosen = placed({ ...(source ? { source, ...accountOf(turn) } : { agent }), model, machine }, outside, turn)
        return chosen?.machine === machine ? { ...about, way, machine, resume: talk, folder, chosen, nextModel: modelOf(chosen, turn) } : null
      }
      if (!onlySaved) {
        const [earlier] = before ? await turns(accountId, [before]) : []
        const goesOn = earlier?.ask && earlier.ask.way !== 'saved' && earlier.ask.run === last.id && earlier.ask.at === last.state && earlier.state === 'done' && !CHANGES.has(last.state) ? copied(earlier, 'again') : null
        const turn = all.findLast(one => one.talk !== null && one.agent === agent && one.folder === last.folder && !one.isWork && hidden.every(id => one.without.includes(id)))
        const copy = goesOn ?? (turn ? copied(turn, 'fork') : null)
        if (copy) return copy
      }
      const chosen = can(agent, 'botConversation') ? (last.source && !notOn ? placed({ source: last.source, ...accountOf(last), model: last.model }, true, last) : null) ?? staying(placed({ agent }, true)) : null
      if (chosen?.machine) return { ...about, way: 'saved', machine: chosen.machine as MachineId, resume: null, folder: '', chosen, nextModel: modelOf(chosen, last) }
      const lost = last.bound?.model
      const isReady = (model: string | null) => !!placed({ agent, model }, outside, { bound: model === null ? null : last.bound, picked_account: null })
      if (lost !== undefined && !isReady(lost) && isReady(null)) return refusal('not_ready', `That chat uses ${modelLabel(lost)}, and no computer that can answer now has this model. Read the chat with read_chat.`)
      return refusal('not_ready', `${nameOf(agent)}, the AI of that chat, isn’t ready on a computer that can answer now. Read the chat with read_chat.`)
    },

    mayArrive(check) {
      checks.push(check)
    },

    hold: lock,

    async start(tx, accountId, plan, { talk, requestId, person, bySession, message, prompt, documents = [], hasOutside = false }) {
      await lock(tx, accountId, talk)
      const { rows: [sent] } = await tx.query<{ id: RunId }>('select id from runs_runs where account_id = $1 and request_id = $2', [accountId, requestId])
      if (sent) return sent.id
      const { rows: [newest] } = await tx.query<{ id: RunId }>('select id from runs_runs where account_id = $1 and session_id = $2 and turn is null order by n desc limit 1', [accountId, plan.of])
      if (!newest || (newest.id !== plan.run && !plan.hidden.includes(newest.id)) || (await closedRuns(accountId, plan.seen, { tx })).size || (await openRuns(tx, { workspace: accountId, person }, plan.seen)).size < plan.seen.length) return null
      const now = await carriedBy(tx, accountId, person, [newest.id, plan.by], ids => outsideNow(accountId, ids, { tx }))
      if ((now.outside || hasOutside) !== plan.outside) return null
      await notClosed(tx, { accountId, person }, plan.agent)
      const { chosen } = plan
      const given = [...new Set([...await givenTo(accountId, [plan.run, plan.by], { tx }), ...documents])]
      const watched = await watchedIn(accountId, [plan.run, plan.by], tx)
      const kinds = notedWith({ given: [], kinds: null }, { ids: given, watched: new Set([...watched].filter(source => !documents.includes(source))) })
      const id = newId('run', clock.now().getTime())
      const ask: AskOf = { way: plan.way, of: plan.of, run: plan.run, by: bySession, at: plan.at }
      await tx.query(
        `insert into runs_runs (id, account_id, session_id, request_id, turn, ask, agent, model, message, prompt, inputs, resume_session_id, folder, machine_id, state, created_at, mode, web, kind,
           source, source_label, source_reason, computer_reason, bound, started_by, given, used_web, saw_chats, read_runs, picked_account, kinds)
         values ($1, $2, $3, $4, $3, $5, $6, $7, $8, $9, '[]', $10, $11, $12, 'queued', $13, $14, $15, 'chat', $16, $17, $18, $19, $20, $21, $22, $23, true, array(
           select unnest($24::text[]) union select unnest(r.read_runs) from runs_runs r where r.account_id = $2 and r.id = any($24)
           union select unnest(e.read_runs) from runs_runs f join runs_runs e on e.account_id = f.account_id and e.session_id = f.session_id and e.n <= f.n where f.account_id = $2 and f.id = $25), $26, $27)`,
        [id, accountId, talk, requestId, JSON.stringify(ask), plan.agent, chosen.model, message, prompt, plan.resume, plan.folder || folderFor(id), plan.machine, clock.now(), plan.outside ? 'outside' : 'work', !plan.outside,
          chosen.source, chosen.label, chosen.reason, chosen.because, JSON.stringify(chosen.bound), person, given, plan.usedWeb || now.usedWeb ? true : null, plan.seen, plan.by, chosen.picked && JSON.stringify(chosen.picked), kinds && JSON.stringify(kinds)],
      )
      await added(tx, accountId)
      return id
    },

    read,

    async wait(accountId, run, signal) {
      const isLive = await tailReady()
      while (!signal.aborted) {
        const listener = tail(run)
        try {
          const ask = (await read(db, accountId, [run])).get(run)
          if (!ask || OVER.has(ask.state)) return
          await heardOrDone(listener.heard, isLive ? signal : AbortSignal.any([signal, AbortSignal.timeout(LOOK_AGAIN_MS)]))
        } finally {
          listener.off()
        }
      }
    },

    async until(keys, signal, look) {
      const isLive = await tailReady()
      while (!signal.aborted) {
        const listeners = keys.map(tail)
        try {
          const found = await look()
          if (found !== null) return found
          await heardOrDone(Promise.race(listeners.map(({ heard }) => heard)), AbortSignal.any([signal, AbortSignal.timeout(isLive ? LOOK_ANYWAY_MS : LOOK_AGAIN_MS)]))
        } finally {
          for (const { off } of listeners) off()
        }
      }
      return null
    },

    async personWrites(accountId, run, since, signal) {
      const isLive = await tailReady()
      while (!signal.aborted) {
        const listener = tail(run)
        try {
          const { rows: [message] } = await db.query<{ isInside: boolean }>(
            `select state = 'handed' as "isInside" from runs_waiting where account_id = $1 and session_id = (select session_id from runs_runs where account_id = $1 and id = $2) and from_session is null
               and ((state = 'handed' and run_id = $2 and taken_at > $4 and leaves_at is null) or (state = 'own_waiting' and paused_at is null and coalesce(let_go_at, sent_at) > $3)) order by 1 desc limit 1`, [accountId, run, since, new Date(clock.now().getTime() - TAKEN_MESSAGE_ENDS_WAITS_MS)])
          if (message) return message.isInside ? 'inside' : 'in_line'
          await heardOrDone(listener.heard, isLive ? signal : AbortSignal.any([signal, AbortSignal.timeout(LOOK_AGAIN_MS)]))
        } finally {
          listener.off()
        }
      }
      return null
    },

    async stop(tx, accountId, runs, silentMs) {
      const { rows } = await tx.query<{ id: RunId }>(`select id from runs_runs where account_id = $1 and id = any($2) and ask is not null and state in ('queued', 'running') order by n for update`, [accountId, runs])
      for (const { id } of rows) {
        await stopRun(tx, accountId, id)
        await endNotTaken(tx, accountId, id, silentMs)
      }
    },

    endNotTaken,

    async endsFor(tx, accountId, run, { reason, error }, until) {
      await tx.query("update runs_runs set reason = $3, error = $4, ask = case when $5::text is null then ask else ask || jsonb_build_object('until', $5::text) end where account_id = $1 and id = $2 and ask is not null and state = 'failed'", [accountId, run, reason, error, until])
    },

    async drop(tx, accountId, runs, ending) {
      const { rows } = await tx.query<{ id: RunId }>(`select id from runs_runs where account_id = $1 and id = any($2) and ask is not null and state in ('queued', 'running') order by n for update`, [accountId, runs])
      for (const { id } of rows) {
        const row = await locked(tx, accountId, id)
        if (row) await endRun(tx, row, ending)
      }
    },

    async takeBack(tx, accountId, run, silentMs) {
      const { rows: [row] } = await tx.query<{ state: RunRow['state']; machine: MachineId | null; lease: Date | null }>(`select state, claimed_by as machine, ${LEASE_OF_GIVEN} from runs_runs where account_id = $1 and id = $2 and ask is not null and state in ('queued', 'running') for update`, [accountId, run])
      if (!row) return false
      if (row.state === 'running') {
        if (!await isSilent(tx, accountId, row, silentMs)) return false
        await tx.query(`update runs_runs set state = 'queued', lease_hash = null, lease_expires_at = null where id = $1`, [run])
      }
      await stopRun(tx, accountId, run)
      return true
    },

    async forget(tx, accountId, talks) {
      await tx.query(`update runs_runs set message = '', prompt = '', result_text = null, error = null where account_id = $1 and session_id = any($2) and ask is not null`, [accountId, talks])
    },

    endingAtTake,
  }
}
