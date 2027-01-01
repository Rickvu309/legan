import { isDeepStrictEqual } from 'node:util'
import { newId, type AccountId, type RunId, type Tx } from '../../platform/index.ts'
import type { WorkAttempt, WorkHold } from '../../../../shared/index.ts'
import type { RunsHandle, RunView } from '../runs/index.ts'
import { attemptId } from './attempts.ts'
import type { Factory, Lane } from './context.ts'
import { idIn, notFound } from './store.ts'
import { createSwitch, requireOn } from './switch.ts'

const AFTER_RESET_MS = 2 * 60_000
const FAR_MS = 6 * 60 * 60_000
const STUCK_MS = 2 * 60_000

type Question = Parameters<RunsHandle['buildHold']>[0]
type Held = { id: string; press: string; source: string; window_name: string | null; resets_at: Date | null; start_at: Date | null; freed: string | null }
type Build = { run: string; model: string | null }

const HELD = 'id, press, source, window_name, resets_at, start_at, freed'

const ASK = `select a.id as attempt, a.press, h.source, h.window_name, h.freed, h.resets_at, h.start_at, h.ended_at from factory_attempts a
  left join factory_holds h on h.account_id = a.account_id and h.press = a.press
  where a.account_id = $1 and a.id = any($2) and a.press is not null order by h.window_name nulls first`

type Row = { attempt: string; press: string; source: string | null; window_name: string | null; freed: string | null; resets_at: Date | null; start_at: Date | null; ended_at: Date | null }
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

const openIn = async (tx: Tx, accountId: AccountId, { press, source }: Pick<Held, 'press' | 'source'>): Promise<Held[]> =>
  (await tx.query<Held>(`select ${HELD} from factory_holds where account_id = $1 and press = $2 and source = $3 and ended_at is null order by window_name nulls first`, [accountId, press, source])).rows

const buildOf = ({ run, target }: WorkAttempt): Build => ({ run, model: target.model })

export type Holds = { free(): Promise<void>; lane: Lane }

export function createHolds({ platform, requireAccount, records, machines, runs, store, orders }: Pick<Factory, 'platform' | 'requireAccount' | 'records' | 'machines' | 'runs' | 'store' | 'orders'>): Holds {
  const { db, clock, config, log } = platform
  const accounts = config.factoryLimitHold as ReadonlySet<AccountId>
  const told = new Set<RunId>()

  const ofOneModel = (window: string | null | undefined): string | null => (window && !machines.limits(window, null) ? window : null)
  const counts = (window: string | null, model: string | null): boolean => window === null || model === null || machines.limits(window, model)
  const keeps = (hold: Pick<Held, 'window_name' | 'freed'>, { run, model }: Build): boolean => hold.freed !== run && counts(hold.window_name, model)
  const isDue = ({ freed, start_at }: Held): boolean => !freed && start_at !== null && start_at <= clock.now()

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
    const stopOf = (press: string, { account: source, model }: (typeof waiting)[number]) => limited.findLast(one => {
      const window = ofOneModel(one.window)
      if (pressOf.get(keyOf(one)) !== press || one.account !== source || !counts(window, model)) return false
      return holds(press, source).every(row => row.window_name !== window || (row.ended_at !== null && row.ended_at < one.endedAt))
    })
    for (const build of waiting) {
      const press = pressOf.get(keyOf(build))
      if (!press) continue
      const open = holds(press, build.account).find(row => !row.ended_at && keeps(row, build))
      const stop = stopOf(press, build)
      if (open) answers.set(build.run, sentence(open))
      if (!stop) continue
      answers.set(build.run, sentence({ ...timesOf(stop.endedAt, stop.resetsAt), freed: null }))
      tellStuck(accountId, stop.run, stop.endedAt)
    }
    return answers
  }

  const queuedIn = async (tx: Tx, accountId: AccountId, { press, source }: Pick<Held, 'press' | 'source'>): Promise<WorkAttempt[]> => {
    const { rows } = await tx.query<{ id: string }>('select id from factory_attempts where account_id = $1 and press = $2', [accountId, press])
    const pressed = await tx.query<{ orders: string[] }>('select orders from factory_presses where account_id = $1 and id = $2', [accountId, press])
    const placeOf = (order: string) => pressed.rows[0]?.orders.indexOf(order) ?? 0
    const listed = await records.list(accountId, 'workAttempts', { tx, ids: rows.map(row => row.id) })
    return listed.flatMap(({ id, data }) => (data?.state === 'queued' && data.target.account === source ? [{ ...data, id } as WorkAttempt] : []))
      .toSorted((a, b) => a.startedAt.localeCompare(b.startedAt) || placeOf(a.order) - placeOf(b.order))
  }

  const show = async (tx: Tx, accountId: AccountId, attempt: WorkAttempt, hold: Held | undefined): Promise<void> => {
    const { hold: before, ...facts } = attempt
    const now: WorkHold | undefined = hold && { id: hold.id, waits: waitsFor(hold), resetsAt: hold.resets_at?.toISOString() ?? null }
    if (!isDeepStrictEqual(before, now)) await orders.record(tx, accountId, { attempt: { ...facts, ...(now && { hold: now }) } })
  }

  const showAll = async (tx: Tx, accountId: AccountId, of: Pick<Held, 'press' | 'source'>): Promise<void> => {
    const open = await openIn(tx, accountId, of)
    for (const attempt of await queuedIn(tx, accountId, of)) await show(tx, accountId, attempt, open.find(hold => keeps(hold, buildOf(attempt))))
  }

  const change = async (tx: Tx, accountId: AccountId, hold: Held, next: Partial<Pick<Held, 'resets_at' | 'start_at' | 'freed'>>): Promise<void> => {
    const changed = { ...hold, ...next }
    await tx.query('update factory_holds set resets_at = $3, start_at = $4, freed = $5 where account_id = $1 and id = $2', [accountId, hold.id, changed.resets_at, changed.start_at, changed.freed])
    await showAll(tx, accountId, hold)
  }

  const end = async (tx: Tx, accountId: AccountId, hold: Held): Promise<void> => {
    await tx.query('update factory_holds set ended_at = $3 where account_id = $1 and id = $2 and ended_at is null', [accountId, hold.id, clock.now()])
    await showAll(tx, accountId, hold)
  }

  const freeOne = async (tx: Tx, accountId: AccountId, hold: Held): Promise<void> => {
    const queued = (await queuedIn(tx, accountId, hold)).map(buildOf).filter(({ model }) => counts(hold.window_name, model))
    if (!queued.length) return end(tx, accountId, hold)
    const others = (await openIn(tx, accountId, hold)).filter(one => one.id !== hold.id && !isDue(one))
    const next = queued.find(build => !others.some(one => keeps(one, build)))
    return change(tx, accountId, hold, { freed: next?.run ?? null })
  }

  const noteLimit = async (tx: Tx, accountId: AccountId, of: Pick<Held, 'press' | 'source' | 'window_name'>, run: RunView & { endedAt: string }): Promise<void> => {
    const times = timesOf(new Date(run.endedAt), run.limit?.resetsAt)
    const open = (await openIn(tx, accountId, of)).find(hold => hold.window_name === of.window_name)
    if (open?.freed === run.id) return change(tx, accountId, open, { ...times, start_at: null, freed: null })
    if (open) {
      const isLater = !open.freed && open.start_at && times.resets_at && open.resets_at && times.resets_at > open.resets_at
      return isLater ? change(tx, accountId, open, times) : undefined
    }
    const { rowCount } = await tx.query('select 1 from factory_holds where account_id = $1 and press = $2 and source = $3 and window_name is not distinct from $4 and ended_at >= $5 limit 1', [accountId, of.press, of.source, of.window_name, run.endedAt])
    if (rowCount) return
    const now = clock.now()
    await tx.query('insert into factory_holds (account_id, id, press, source, window_name, resets_at, start_at, created_at) values ($1, $2, $3, $4, $5, $6, $7, $8)', [accountId, newId('hld', now.getTime()), of.press, of.source, of.window_name, times.resets_at, times.start_at, now])
    await showAll(tx, accountId, of)
  }

  const stopped = async (tx: Tx, accountId: AccountId, of: Pick<Held, 'press' | 'source' | 'window_name'>, run: RunView & { endedAt: string }): Promise<void> => {
    await noteLimit(tx, accountId, of, run)
    const open = await openIn(tx, accountId, of)
    const kept = open.find(hold => hold.window_name === of.window_name)
    const queued = (await queuedIn(tx, accountId, of)).map(buildOf)
    for (const hold of open) {
      if (hold === kept || !hold.freed) continue
      const trying = queued.find(build => build.run === hold.freed)
      if (hold.freed === run.id || (kept && trying && keeps(kept, trying))) await freeOne(tx, accountId, { ...hold, freed: null })
    }
  }

  const changed = async (accountId: AccountId, run: RunView): Promise<void> => {
    if (!accounts.has(accountId) || run.work?.action !== 'build') return
    const { order, attempt, account: source } = run.work
    await db.tx(async tx => {
      await store.lock(tx, accountId)
      const press = (await tx.query<{ press: string | null }>('select press from factory_attempts where account_id = $1 and id = $2', [accountId, attemptId(order, attempt)])).rows[0]?.press
      if (!press) return
      if (run.state === 'failed' && run.reason === 'plan_limit' && run.endedAt) return stopped(tx, accountId, { press, source, window_name: ofOneModel(run.limit?.window) }, { ...run, endedAt: run.endedAt })
      const open = await openIn(tx, accountId, { press, source })
      if (!open.length) return
      if (run.state === 'queued') return showAll(tx, accountId, { press, source })
      for (const hold of open) {
        if (hold.freed !== run.id) continue
        if (showedRoom(run)) await end(tx, accountId, hold)
        else if (isOver(run)) await freeOne(tx, accountId, { ...hold, freed: null })
      }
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
    lane: {
      changed,
      routes(app) {
        app.post('/factory/holds/:id/go-on', async c => {
          const accountId = await requireAccount(c)
          const id = idIn(c)
          const ended = await db.tx(async tx => {
            await store.lock(tx, accountId)
            await requireOn(createSwitch(records), tx, accountId)
            const { rows } = await tx.query<Held & { ended_at: Date | null }>(`select ${HELD}, ended_at from factory_holds where account_id = $1 and id = $2`, [accountId, id])
            const [hold] = rows
            if (!hold) throw notFound()
            if (!hold.ended_at) await end(tx, accountId, hold)
            return id
          })
          return c.json({ hold: ended })
        })
      },
    },
  }
}
