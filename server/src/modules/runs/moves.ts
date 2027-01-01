import { randomUUID } from 'node:crypto'
import type { AgentId, RunMove, SourcePick, WorkSpec } from '../../../../shared/index.ts'
import { HttpError, type AccountId, type RunId, type Tx } from '../../platform/index.ts'
import type { Mark } from './accountOrder.ts'
import { namedModel } from './chosenModel.ts'
import type { Choice } from './choose.ts'
import { accountOf, markOf, type Marked } from './marks.ts'
import { partialAnswer, savedDraft } from './moveContext.ts'
import type { RunFile } from './context.ts'
import type { RunState } from './states.ts'

export const MOVE_TOPIC = 'runs.moves'
export type MoveAsked = { accountId: AccountId; runId: RunId }

export type MoveWait = NonNullable<RunMove['waits']>

export type Moving = {
  id?: string
  state: 'stopping' | 'starting' | 'moved' | 'finished' | 'canceled' | 'refused'
  pick: SourcePick
  person: AccountId
  machine: string
  computer: string
  agent: AgentId
  at: string
  wrote?: string
  next?: RunId
  text?: string
  account?: string
  picked?: true
  cut?: true
  fresh?: true
  told?: true
  sent?: true
  waits?: MoveWait
}

export type MovingRow = Marked & {
  id: RunId
  state: RunState
  draft?: RunFile | null
  lost_while: 'running' | 'stopping' | null
  claimed_by: string | null
  stop_requested_at: Date | null
  stop_sent_at: Date | null
  lease_hash: string | null
  lease_expires_at: Date | null
  ended_at: Date | null
  work: WorkSpec | null
  source: string | null
  model: string | null
  moving: Moving | null
}

export type Place = Pick<Choice, 'machine' | 'agent' | 'waiting'> & { computer: string | null }

export const LATE_MS = 60 * 60_000

const TOO_LATE = 'More than an hour had passed, so Legan didn’t start it there by itself. What it had written is kept.'
const WENT_ON = 'This chat went on with a newer message, so Legan didn’t start the older work again. What it had written is kept.'

export const isMoving = ({ moving }: Pick<MovingRow, 'moving'>): boolean => moving?.state === 'stopping' || moving?.state === 'starting'
export const isMovingIn = (column: string): string => `coalesce(${column}->>'state' in ('stopping', 'starting'), false)`

export const LEFT_MOVING = "moving->>'state' = 'stopping' and state in ('stopped', 'failed', 'done', 'waiting_input', 'lost')"

export const shownMove = (moving: Moving | null) =>
  moving && { id: moving.id ?? moving.at, state: moving.state, machine: moving.machine, computer: moving.computer, agent: moving.agent, ...(moving.next && { next: moving.next }), ...(moving.text && { text: moving.text }), ...(moving.sent && { sent: true as const }), ...(moving.waits && { waits: moving.waits }) }

const accountIn = (pick: SourcePick): string | undefined => (pick.source ? pick.account : undefined)

export const samePlace = (a: SourcePick, b: SourcePick): boolean =>
  accountIn(a) === accountIn(b) && (['source', 'agent', 'machine', 'model'] as const).every(name => (a[name] ?? null) === (b[name] ?? null))

export function withAccount(row: Marked & Pick<MovingRow, 'source'>, pick: SourcePick): SourcePick {
  if (!pick.source) return pick
  const { account } = accountOf(row)
  if (pick.source !== row.source || (pick.account !== undefined && pick.account !== account)) return { ...pick, pickedAccount: true }
  return { ...pick, ...(account !== undefined && { account }) }
}

export const markIn = (row: Marked, pick: SourcePick): { mark?: Mark } => {
  if (!pick.source || pick.pickedAccount) return {}
  const model = namedModel(pick)
  return { mark: { ...markOf(row), ...(model !== undefined && { named: { source: pick.source, model } }) } }
}

export const shownState = (row: { state: RunState; moving: { state: Moving['state'] } | null }): RunState => row.moving?.state === 'starting' ? 'stopping' : row.state
export const stateIn = (row: string): string => `case when ${isMovingIn(`${row}.moving`)} then 'stopping' else ${row}.state end`

export function closed(moving: Moving, state: Moving['state'], more: Partial<Moving> = {}): Moving {
  const left = { ...moving, state, ...more }
  delete left.wrote
  delete left.waits
  delete left.sent
  return left
}

export const refused = (code: string, text: string) => new HttpError(409, code, text)

export function beginMove(row: MovingRow, pick: SourcePick, person: AccountId, place: Place, now: Date): void {
  const { machine, computer } = place
  mayStop(row)
  if (machine && computer && machine === row.claimed_by && (!pick.source || (pick.source === row.source && pick.account === accountOf(row).account)) && (pick.model === undefined || pick.model === row.model)) throw refused('works_there', `This already works on ${computer}.`)
  noteMove(row, pick, person, place, now)
}

export function mayStop(row: MovingRow): void {
  if (row.moving && isMoving(row)) throw refused('already_moving', `This is already moving to ${row.moving.computer}. Cancel that first.`)
  if (row.state === 'stopping' || row.stop_requested_at) throw refused('already_stopped', 'This is being stopped, so it can’t move.')
}

export function noteMove(row: MovingRow, pick: SourcePick, person: AccountId, { machine, agent, computer, waiting }: Place, now: Date, more: Pick<Moving, 'account' | 'picked'> = {}): void {
  mayStop(row)
  if (waiting && waiting.cause !== 'computer_full') throw refused(waiting.cause, waiting.text)
  if (!machine || !agent || !computer) throw refused('cannot_move', 'None of your other computers can take this now.')
  row.moving = { ...(!row.work && { id: randomUUID() }), state: 'stopping', pick: { ...pick, machine }, person, machine, computer, agent, at: now.toISOString(), ...more }
  row.stop_requested_at = now
  if (row.state === 'lost') endMoved(row, now)
  else row.state = 'stopping'
}

const endOf = ({ work, lease_expires_at: until }: MovingRow, now: Date): Date =>
  !work && until && until < now ? until : now

export function endMoved(row: MovingRow, now: Date): void {
  Object.assign(row, { state: 'stopped', lost_while: null, lease_hash: null, lease_expires_at: null, ended_at: endOf(row, now), moving: row.moving && { ...row.moving, cut: true } })
}

export function afterEnd(row: MovingRow, wrote: string): boolean {
  if (row.moving?.state !== 'stopping') return false
  if (row.state !== 'stopped' && row.state !== 'failed') {
    Object.assign(row, { stop_requested_at: null, moving: closed(row.moving, 'finished') })
    return false
  }
  if (!row.work) Object.assign(row, savedDraft(row.draft))
  row.moving = { ...closed(row.moving, 'starting'), ...(wrote.trim() && { wrote: partialAnswer(wrote.trim()) }) }
  return true
}

export function hearsStop(row: MovingRow): boolean {
  if (row.moving?.state !== 'stopping' || row.state !== 'stopping' || row.moving.sent) return false
  row.moving = { ...row.moving, sent: true }
  return true
}

export function cancelMove(row: MovingRow): void {
  if (row.moving?.state !== 'stopping' || row.state !== 'stopping' || row.stop_sent_at) throw refused('too_late', isMoving(row) ? `It’s too late to cancel. This is already being stopped, and the move to ${row.moving!.computer} goes on.` : 'This isn’t moving any more.')
  Object.assign(row, { state: 'running', stop_requested_at: null, moving: closed(row.moving, 'canceled') })
}

export const stopsMove = (row: MovingRow): boolean => {
  if (!row.moving || !isMoving(row)) return false
  row.moving = closed(row.moving, 'canceled')
  return true
}

export const saysMoved = (wrote: string | null, moved: boolean): string => [
  moved ? 'This request moved here from another computer while an agent was working on it.' : 'Earlier attempts at this request ended before the work was done.',
  wrote && `This much of the answer was written, and it may be cut off:\n<begun_answer>\n${wrote.replaceAll('</begun_answer', '<\\/begun_answer')}\n</begun_answer>\nGo on from there.`,
  moved ? 'Its own notes and its steps did not come along. If it may have sent, posted or changed something outside this folder, check before you do it again.' : 'If an earlier attempt may have sent, posted or changed something outside this folder, check before you do it again.',
].filter(Boolean).join(' ')

export class MoveOver extends Error {}

type Row = MovingRow & { account_id: AccountId }
type Deps<R extends Row> = {
  now(): Date
  inTx<T>(work: (tx: Tx) => Promise<T>): Promise<T>
  hold(tx: Tx, accountId: AccountId, runId: RunId): Promise<R | null>
  settle(tx: Tx, row: R): Promise<void>
  show(tx: Tx, row: R): Promise<void>
}
export type StartMoved = (move: { accountId: AccountId; runId: RunId; pick: SourcePick; mark?: Mark; person: AccountId; begun: string | null; started(tx: Tx, next: RunId): Promise<void> }) => Promise<unknown>

async function whyNot(tx: Tx, { id, account_id: accountId, ended_at: endedAt }: Row, { at }: Moving, now: Date): Promise<string | null> {
  const { rowCount } = await tx.query('select 1 from runs_runs next join runs_runs old on old.account_id = next.account_id and old.session_id = next.session_id where old.account_id = $1 and old.id = $2 and next.n > old.n and next.turn is null limit 1', [accountId, id])
  if (rowCount) return WENT_ON
  return now.getTime() - Math.max(endedAt?.getTime() ?? 0, Date.parse(at)) > LATE_MS ? TOO_LATE : null
}

export const createMoved = <R extends Row>({ now, inTx, hold, settle, show }: Deps<R>) => async ({ accountId, runId }: MoveAsked, start: StartMoved): Promise<void> => {
  const asked = await inTx(async tx => {
    const row = await hold(tx, accountId, runId)
    if (row?.moving?.state !== 'starting') return null
    const text = await whyNot(tx, row, row.moving, now())
    if (!text) return row
    row.moving = closed(row.moving, 'refused', { text })
    await settle(tx, row)
    return null
  })
  if (!asked?.moving) return
  const move = asked.moving
  await start({
    accountId, runId, pick: move.pick, ...markIn(asked, move.pick), person: move.person, begun: move.wrote ?? null,
    async started(tx, next) {
      const row = await hold(tx, accountId, runId)
      if (row?.moving?.state !== 'starting') throw new MoveOver()
      row.moving = closed(row.moving, 'moved', { next })
      await show(tx, row)
    },
  }).catch(async (error: unknown) => {
    if (error instanceof MoveOver) return
    if (!(error instanceof HttpError) || error.status >= 500) throw error
    await inTx(async tx => {
      const row = await hold(tx, accountId, runId)
      if (row?.moving?.state !== 'starting') return
      row.moving = closed(row.moving, 'refused', { text: error.message })
      await settle(tx, row)
    })
  })
}
