import { isDeepStrictEqual } from 'node:util'
import type { SourcePick, WorkUnfinished, WorkSpec } from '../../../../shared/index.ts'
import type { AccountId, Queryable, RunId, Tx } from '../../platform/index.ts'
import { STARTS_AGAIN } from './answered.ts'
import { closed, mayStop, noteMove, refused, samePlace, type MoveWait, type Moving, type MovingRow, type Place } from './moves.ts'

export const BUILD_MOVE_TOPIC = 'runs.build_moves'
const TOLD_AFTER_MS = 5 * 60_000

type Row = MovingRow & { account_id: AccountId; session_id: string; last_seq: number; work: WorkSpec | null; unfinished: WorkUnfinished | null }
export type BuildPlace = Omit<Place, 'waiting'> & { account: string; model: string | null }

export type BuildMove = Pick<Moving, 'pick' | 'person' | 'machine' | 'account' | 'picked' | 'cut' | 'fresh'> & {
  session: string
  order: string
  attempt: number
  initial: Pick<Extract<WorkSpec, { action: 'build' }>, 'code' | 'from'>
  taken: boolean
  began: boolean
  unfinished: WorkUnfinished | null
  endedAt: Date
}

type Asked = { accountId: AccountId; runId: RunId }
type Stood = Pick<BuildMove, 'began' | 'cut' | 'unfinished' | 'initial'>

export type BuildMoves<View> = {
  begin(tx: Tx, asked: Asked & { person: AccountId; pick: SourcePick | null }, place: BuildPlace, beforeStop: () => Promise<void>): Promise<View>
  find(tx: Tx, asked: Asked & { lock?: true }): Promise<BuildMove | null>
  wait(tx: Tx, asked: Asked, waits: MoveWait | null): Promise<void>
  fresh(tx: Tx, asked: Asked & { person: AccountId }): Promise<View>
  moved(tx: Tx, asked: Asked, stood: Stood, next: RunId): Promise<'moved' | 'over' | 'changed'>
  refuse(tx: Tx, asked: Asked, text: string): Promise<void>
  remind(tx: Tx, asked: Asked): Promise<void>
  waiting(): Promise<Asked[]>
}

type Deps<R extends Row, View> = {
  db: Queryable
  now(): Date
  read(tx: Tx, accountId: AccountId, runId: RunId): Promise<R | null>
  build(tx: Tx, accountId: AccountId, runId: RunId): Promise<R>
  asked(tx: Tx, row: R): Promise<R | null>
  mayMove(row: R, person: AccountId): void
  endQueued(tx: Tx, row: R): Promise<void>
  settle(tx: Tx, row: R): Promise<void>
  show(tx: Tx, row: R): Promise<void>
  wake(tx: Tx, accountId: AccountId): Promise<void>
  ask(tx: Tx, row: R, key: string): Promise<void>
  tell(tx: Tx, row: R, key: string, says: string, detail: string | null): Promise<void>
  view(row: R): View
}

const stoodOn = ({ last_seq, moving, unfinished, work }: Row): Stood => ({
  began: last_seq > 0,
  ...(moving?.cut && { cut: moving.cut }),
  unfinished,
  initial: work?.action === 'build' ? { from: work.from, ...(work.code && { code: work.code }) } : { from: null },
})

export async function currentBuild<R extends Row & { started_by: AccountId; reason: string | null }>(q: Queryable, columns: string, first: R, lock: boolean, runs: RunId[] = [first.id]): Promise<R | null> {
  let row = first
  const seen = new Set(runs)
  while (row.work?.action === 'build' && (row.moving?.next || row.state === 'waiting_input' || row.reason === STARTS_AGAIN.reason)) {
    const next = row.moving?.next
    const match = next ? 'id = $2' : `session_id = $2 and work->>'order' = $3 and work->>'attempt' = $4 and n > (select n from runs_runs where id = $5)`
    const { rows } = await q.query<R>(
      `select ${columns} from runs_runs where account_id = $1 and turn is null and work->>'action' = 'build' and ${match} order by n limit 1${lock ? ' for update' : ''}`,
      next ? [row.account_id, next] : [row.account_id, row.session_id, row.work.order, String(row.work.attempt), row.id],
    )
    const found = rows[0]
    if (!found) return next ? null : row
    if (found.started_by !== first.started_by || seen.has(found.id)) return null
    seen.add(found.id)
    runs.push(found.id)
    row = found
  }
  return row
}

export function createBuildMoves<R extends Row, View>({ db, now, read, build, asked: askedBy, mayMove, endQueued, settle, show, wake, ask, tell, view }: Deps<R, View>): BuildMoves<View> {
  const waitingRow = async (tx: Tx, { accountId, runId }: Asked): Promise<(R & { moving: Moving }) | null> => {
    const row = await build(tx, accountId, runId)
    return row.moving?.state === 'starting' ? row as R & { moving: Moving } : null
  }

  const standing = async (tx: Tx, row: R) => {
    const asked = await askedBy(tx, row)
    const from = asked ? { ...asked, moving: row.moving } : row
    return { taken: from.claimed_by !== null, endedAt: from.ended_at ?? now(), stood: stoodOn(from) }
  }

  return {
    async begin(tx, { accountId, runId, person, pick }, { account, ...place }, beforeStop) {
      const row = await build(tx, accountId, runId)
      mayMove(row, person)
      const to: SourcePick = { ...(pick ?? { agent: place.agent! }), machine: place.machine!, model: place.model }
      const { moving } = row
      if (moving && !['canceled', 'refused'].includes(moving.state) && moving.account === account && samePlace(moving.pick, to)) return view(row)
      if (row.state === 'done') throw refused('already_done', 'This build is done, so there is nothing to move.')
      if ((row.state === 'stopped' || row.state === 'failed') && moving?.state !== 'starting') throw refused('already_ended', 'This build has ended, so there is nothing to move.')
      if (row.state === 'lost' && (!row.lease_hash || row.stop_requested_at)) throw refused('already_ended', 'This build has ended, so there is nothing to move.')
      mayStop(row)
      if (row.state === 'waiting_input') throw refused('answer_first', 'The agent asks you something. Answer it first, or stop the build and go on from its code.')
      const uses = row.work && 'account' in row.work ? row.work.account : null
      if (row.claimed_by === place.machine && uses === account && row.model === place.model) throw refused('works_there', `This build already runs on ${place.computer}.`)
      const isQueued = row.state === 'queued'
      if (!isQueued) await beforeStop()
      noteMove(row, to, person, { ...place, waiting: null }, now(), { account, ...(pick && { picked: true }) })
      if (isQueued) await endQueued(tx, row)
      else if (row.state === 'stopped') await settle(tx, row)
      else {
        await show(tx, row)
        await wake(tx, accountId)
      }
      return view(row)
    },

    async find(tx, { accountId, runId, lock }) {
      const row = lock ? await build(tx, accountId, runId) : await read(tx, accountId, runId)
      if (row?.moving?.state !== 'starting' || row.work?.action !== 'build') return null
      const { pick, person, machine, account, picked, fresh } = row.moving
      const { taken, endedAt, stood } = await standing(tx, row)
      return {
        session: row.session_id, order: row.work.order, attempt: row.work.attempt, pick, person, machine, ...(account && { account }), ...(picked && { picked }), ...(fresh && { fresh }),
        taken, ...stood, endedAt,
      }
    },

    async wait(tx, asked, waits) {
      const row = await waitingRow(tx, asked)
      if (!row || (row.moving.waits?.text ?? null) === (waits?.text ?? null)) return
      const { waits: _before, ...moving } = row.moving
      row.moving = { ...moving, ...(waits && { waits }) }
      await show(tx, row)
    },

    async fresh(tx, { person, ...asked }) {
      const row = await build(tx, asked.accountId, asked.runId)
      mayMove(row, person)
      if (row.moving?.state !== 'starting') throw refused('too_late', 'This build doesn’t wait to move any more.')
      if (!row.moving.fresh) {
        row.moving = { ...row.moving, fresh: true }
        await show(tx, row)
        await ask(tx, row, 'fresh')
      }
      return view(row)
    },

    async moved(tx, asked, { began, cut, unfinished, initial }, next) {
      const row = await waitingRow(tx, asked)
      if (!row) return 'over'
      if (!isDeepStrictEqual((await standing(tx, row)).stood, { began, ...(cut && { cut }), unfinished, initial })) return 'changed'
      row.moving = closed(row.moving, 'moved', { next })
      await show(tx, row)
      return 'moved'
    },

    async refuse(tx, asked, text) {
      const row = await waitingRow(tx, asked)
      if (!row) return
      row.moving = closed(row.moving, 'refused', { text })
      await settle(tx, row)
      await tell(tx, row, 'move-refused', `This build didn’t move to ${row.moving.computer}`, text)
    },

    async remind(tx, asked) {
      const row = await waitingRow(tx, asked)
      if (!row || row.moving.told || !row.ended_at || now().getTime() - row.ended_at.getTime() < TOLD_AFTER_MS) return
      row.moving = { ...row.moving, told: true }
      await show(tx, row)
      await tell(tx, row, 'move-waits', `This build waits to move to ${row.moving.computer}`, row.moving.waits?.text ?? null)
    },

    async waiting() {
      const { rows } = await db.query<Asked>(`select account_id as "accountId", id as "runId" from runs_runs where moving->>'state' = 'starting' and work is not null order by id`)
      return rows
    },
  }
}
