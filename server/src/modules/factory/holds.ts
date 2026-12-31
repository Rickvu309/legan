import { isDeepStrictEqual } from 'node:util'
import { newId, type AccountId, type RunId, type Tx } from '../../platform/index.ts'
import type { WorkAttempt, WorkHold } from '../../../../shared/index.ts'
import type { RunsHandle, RunView } from '../runs/index.ts'
import { attemptId } from './attempts.ts'
import type { Factory, Lane } from './context.ts'
import { notFound } from './store.ts'

const AFTER_RESET_MS = 2 * 60_000
const FAR_MS = 6 * 60 * 60_000
const STUCK_MS = 2 * 60_000

type Question = Parameters<RunsHandle['buildHold']>[0]
type Held = { id: string; press: string; source: string; resets_at: Date | null; start_at: Date | null; freed: string | null }

const HELD = 'id, press, source, resets_at, start_at, freed'

const ASK = `select a.id as attempt, a.press, h.source, h.freed, h.resets_at, h.start_at, h.ended_at from factory_attempts a
  left join factory_holds h on h.account_id = a.account_id and h.press = a.press
  where a.account_id = $1 and a.id = any($2) and a.press is not null`

type Row = { attempt: string; press: string; source: string | null; freed: string | null; resets_at: Date | null; start_at: Date | null; ended_at: Date | null }
type Times = Pick<Held, 'resets_at' | 'start_at'>

function timesOf(endedAt: Date, resetsAt: string | null | undefined): Times {
  const reset = resetsAt ? new Date(resetsAt) : null
  if (!reset || Number.isNaN(reset.getTime())) return { resets_at: null, start_at: null }
  return { resets_at: reset, start_at: reset.getTime() - endedAt.getTime() > FAR_MS ? null : new Date(reset.getTime() + AFTER_RESET_MS) }
}

const waitsFor = ({ freed, start_at }: Pick<Held, 'freed' | 'start_at'>): WorkHold['waits'] => (freed ? 'trial' : start_at ? 'reset' : 'go_on')

function sentence(hold: Times & Pick<Held, 'freed'>): string {
  const waits = waitsFor(hold)
  if (waits === 'trial') return 'One build goes first, to see if the account has room again.'
  if (waits === 'reset') return 'Waiting for the account’s limit to reset.'
  return `The account’s limit was reached${hold.resets_at ? '' : ', and Legan doesn’t know when it ends'}. Select Go on to start.`
}

const showedRoom = ({ state, reason, tokens }: RunView): boolean => state === 'done' || state === 'waiting_input' || (state === 'failed' && reason !== 'plan_limit' && !!tokens?.length)

const isOver = ({ state }: RunView): boolean => state === 'failed' || state === 'stopped' || state === 'lost'

const keyOf = ({ order, attempt }: { order: string; attempt: number }): string => attemptId(order, attempt)

const openOf = async (tx: Tx, accountId: AccountId, press: string, source: string): Promise<Held | null> =>
  (await tx.query<Held>(`select ${HELD} from factory_holds where account_id = $1 and press = $2 and source = $3 and ended_at is null`, [accountId, press, source])).rows[0] ?? null

export type Holds = { free(): Promise<void>; behind(tx: Tx, accountId: AccountId, id: string): Promise<WorkAttempt[]>; goOn(tx: Tx, accountId: AccountId, id: string): Promise<void>; lane: Pick<Lane, 'changed'> }

export function createHolds({ platform, records, runs, store, orders }: Pick<Factory, 'platform' | 'records' | 'runs' | 'store' | 'orders'>): Holds {
  const { db, clock, config, log } = platform
  const accounts = config.factoryLimitHold as ReadonlySet<AccountId>
  const told = new Set<RunId>()

  const tellStuck = (accountId: AccountId, run: RunId, endedAt: Date) => {
    if (told.has(run) || clock.now().getTime() - endedAt.getTime() < STUCK_MS) return
    told.add(run)
    log.warn('factory.limit_without_hold', { accountId, run })
  }

  const question: Question = async (tx, accountId, { waiting, limited }) => {
    const answers = new Map<RunId, string>()
    const { rows } = await tx.query<Row>(ASK, [accountId, [...waiting, ...limited].map(keyOf)])
    const pressOf = new Map(rows.map(row => [row.attempt, row.press]))
    const holds = (press: string, source: string) => rows.filter(row => row.press === press && row.source === source)
    const stopOf = (press: string, source: string) => {
      const ended = Math.max(...holds(press, source).map(row => row.ended_at?.getTime() ?? 0), 0)
      return limited.findLast(one => pressOf.get(keyOf(one)) === press && one.account === source && one.endedAt.getTime() > ended)
    }
    for (const build of waiting) {
      const press = pressOf.get(keyOf(build))
      if (!press) continue
      const open = holds(press, build.account).find(row => !row.ended_at)
      const stop = open ? undefined : stopOf(press, build.account)
      if (open && open.freed !== build.run) answers.set(build.run, sentence(open))
      if (!stop) continue
      answers.set(build.run, sentence({ ...timesOf(stop.endedAt, stop.resetsAt), freed: null }))
      tellStuck(accountId, stop.run, stop.endedAt)
    }
    return answers
  }

  const pressedIn = async (tx: Tx, accountId: AccountId, press: string, source: string): Promise<WorkAttempt[]> => {
    const { rows } = await tx.query<{ id: string }>('select id from factory_attempts where account_id = $1 and press = $2', [accountId, press])
    const pressed = await tx.query<{ orders: string[] }>('select orders from factory_presses where account_id = $1 and id = $2', [accountId, press])
    const placeOf = (order: string) => pressed.rows[0]?.orders.indexOf(order) ?? 0
    const listed = await records.list(accountId, 'workAttempts', { tx, ids: rows.map(row => row.id) })
    return listed.flatMap(({ id, data }) => (data?.target.account === source ? [{ ...data, id } as WorkAttempt] : []))
      .toSorted((a, b) => a.startedAt.localeCompare(b.startedAt) || placeOf(a.order) - placeOf(b.order))
  }

  const queuedIn = async (...asked: Parameters<typeof pressedIn>): Promise<WorkAttempt[]> => (await pressedIn(...asked)).filter(one => one.state === 'queued')

  const show = async (tx: Tx, accountId: AccountId, attempt: WorkAttempt, hold: Held | null): Promise<void> => {
    const { hold: before, ...facts } = attempt
    const now: WorkHold | undefined = hold && hold.freed !== attempt.run ? { id: hold.id, waits: waitsFor(hold), resetsAt: hold.resets_at?.toISOString() ?? null } : undefined
    if (!isDeepStrictEqual(before, now)) await orders.record(tx, accountId, { attempt: { ...facts, ...(now && { hold: now }) } })
  }

  const showAll = async (tx: Tx, accountId: AccountId, of: Pick<Held, 'press' | 'source'>, hold: Held | null): Promise<void> => {
    for (const attempt of await queuedIn(tx, accountId, of.press, of.source)) await show(tx, accountId, attempt, hold)
  }

  const change = async (tx: Tx, accountId: AccountId, hold: Held, next: Partial<Pick<Held, 'resets_at' | 'start_at' | 'freed'>>): Promise<void> => {
    const changed = { ...hold, ...next }
    await tx.query('update factory_holds set resets_at = $3, start_at = $4, freed = $5 where account_id = $1 and id = $2', [accountId, hold.id, changed.resets_at, changed.start_at, changed.freed])
    await showAll(tx, accountId, hold, changed)
  }

  const end = async (tx: Tx, accountId: AccountId, hold: Held): Promise<void> => {
    await tx.query('update factory_holds set ended_at = $3 where account_id = $1 and id = $2 and ended_at is null', [accountId, hold.id, clock.now()])
    await showAll(tx, accountId, hold, null)
  }

  const freeOne = async (tx: Tx, accountId: AccountId, hold: Held): Promise<void> => {
    const [next] = await queuedIn(tx, accountId, hold.press, hold.source)
    return next ? change(tx, accountId, hold, { freed: next.run }) : end(tx, accountId, hold)
  }

  const stopped = async (tx: Tx, accountId: AccountId, press: string, run: RunView & { endedAt: string }, open: Held | null, source: string): Promise<void> => {
    const times = timesOf(new Date(run.endedAt), run.limit?.resetsAt)
    if (open?.freed === run.id) return change(tx, accountId, open, { ...times, start_at: null, freed: null })
    if (open) {
      const isLater = !open.freed && open.start_at && times.resets_at && open.resets_at && times.resets_at > open.resets_at
      return isLater ? change(tx, accountId, open, times) : undefined
    }
    const { rowCount } = await tx.query('select 1 from factory_holds where account_id = $1 and press = $2 and source = $3 and ended_at >= $4 limit 1', [accountId, press, source, run.endedAt])
    if (rowCount) return
    const now = clock.now()
    const hold: Held = { id: newId('hld', now.getTime()), press, source, ...times, freed: null }
    await tx.query('insert into factory_holds (account_id, id, press, source, resets_at, start_at, created_at) values ($1, $2, $3, $4, $5, $6, $7)', [accountId, hold.id, press, source, hold.resets_at, hold.start_at, now])
    await showAll(tx, accountId, hold, hold)
  }

  const changed = async (accountId: AccountId, run: RunView): Promise<void> => {
    if (!accounts.has(accountId) || run.work?.action !== 'build') return
    const { order, attempt, account: source } = run.work
    await db.tx(async tx => {
      await store.lock(tx, accountId)
      const press = (await tx.query<{ press: string | null }>('select press from factory_attempts where account_id = $1 and id = $2', [accountId, attemptId(order, attempt)])).rows[0]?.press
      if (!press) return
      const open = await openOf(tx, accountId, press, source)
      if (run.state === 'failed' && run.reason === 'plan_limit' && run.endedAt) return stopped(tx, accountId, press, { ...run, endedAt: run.endedAt }, open, source)
      if (!open) return
      if (run.state === 'queued') return showAll(tx, accountId, open, open)
      if (open.freed !== run.id) return
      if (showedRoom(run)) return end(tx, accountId, open)
      if (isOver(run)) await freeOne(tx, accountId, { ...open, freed: null })
    })
  }

  let left = false
  const leaveOthers = async (): Promise<void> => {
    if (left) return
    await db.query('update factory_holds set ended_at = $2 where ended_at is null and not (account_id = any($1))', [[...accounts], clock.now()])
    left = true
  }

  runs.buildHold(question, accounts)

  return {
    async free() {
      await leaveOthers()
      if (!accounts.size) return
      const { rows } = await db.query<{ account_id: AccountId; id: string }>('select account_id, id from factory_holds where ended_at is null and freed is null and start_at <= $1 and account_id = any($2) order by start_at, id', [clock.now(), [...accounts]])
      for (const { account_id: accountId, id } of rows) {
        await db.tx(async tx => {
          await store.lock(tx, accountId)
          const due = await tx.query<Held>(`select ${HELD} from factory_holds where account_id = $1 and id = $2 and ended_at is null and freed is null and start_at <= $3`, [accountId, id, clock.now()])
          if (due.rows[0]) await freeOne(tx, accountId, due.rows[0])
        }).catch((error: unknown) => log.warn('factory.hold_not_freed', { accountId, error }))
      }
    },
    async behind(tx, accountId, id) {
      const { rows: [hold] } = await tx.query<Pick<Held, 'press' | 'source'>>('select press, source from factory_holds where account_id = $1 and id = $2', [accountId, id])
      return hold ? pressedIn(tx, accountId, hold.press, hold.source) : []
    },
    async goOn(tx, accountId, id) {
      const { rows: [hold] } = await tx.query<Held & { ended_at: Date | null }>(`select ${HELD}, ended_at from factory_holds where account_id = $1 and id = $2`, [accountId, id])
      if (!hold) throw notFound()
      if (!hold.ended_at) await end(tx, accountId, hold)
    },
    lane: { changed },
  }
}
