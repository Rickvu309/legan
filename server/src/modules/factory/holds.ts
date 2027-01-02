import type { Reader } from '../workspace/index.ts'
import { requireFactory, workStillOpen } from './access.ts'
import { isDeepStrictEqual } from 'node:util'
import { newId, type AccountId, type RunId, type Tx } from '../../platform/index.ts'
import type { WorkAttempt, WorkHold } from '../../../../shared/index.ts'
import type { RunsHandle, RunView } from '../runs/index.ts'
import { attemptId } from './attempts.ts'
import type { Factory, Lane } from './context.ts'
import { changesOf, createHoldRules, type Build, type Hold, type Times, type World } from './holdRules.ts'
import { notFound } from './store.ts'

const AFTER_RESET_MS = 2 * 60_000
const FAR_MS = 6 * 60 * 60_000
const STUCK_MS = 2 * 60_000
const UNTOLD_MS = 60_000

type Question = Parameters<RunsHandle['buildHold']>[0]
type Place = { press: string; source: string }
type Held = Hold & Place

const HELD = 'id, window_name, resets_at, start_at, freed'

const ASK = `select a.id as attempt, a.press, h.source, h.window_name, h.freed, h.resets_at, h.start_at, h.ended_at from factory_attempts a
  left join factory_holds h on h.account_id = a.account_id and h.press = a.press
  where a.account_id = $1 and a.id = any($2) and a.press is not null order by h.window_name nulls first`

type Row = { attempt: string; press: string; source: string | null; window_name: string | null; freed: string | null; resets_at: Date | null; start_at: Date | null; ended_at: Date | null }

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

const openIn = async (tx: Tx, accountId: AccountId, { press, source }: Place): Promise<Hold[]> =>
  (await tx.query<Hold>(`select ${HELD} from factory_holds where account_id = $1 and press = $2 and source = $3 and ended_at is null order by window_name nulls first`, [accountId, press, source])).rows

const buildOf = ({ run, target }: WorkAttempt): Build => ({ run, model: target.model })


const pressIn = async (tx: Tx, accountId: AccountId, press: string) =>
  (await tx.query<{ who: AccountId; project: string }>('select who, project from factory_presses where account_id = $1 and id = $2', [accountId, press])).rows[0]

export type Holds = { free(): Promise<void>; behind(tx: Tx, accountId: AccountId, id: string): Promise<WorkAttempt[]>; goOn(tx: Tx, reader: Reader, id: string): Promise<void>; lane: Pick<Lane, 'changed'> }

export function createHolds({ platform, records, machines, runs, store, orders }: Pick<Factory, 'platform' | 'records' | 'machines' | 'runs' | 'store' | 'orders'>): Holds {
  const { db, clock, config, log } = platform
  const accounts = config.factoryLimitHold as ReadonlySet<AccountId>
  const told = new Set<RunId>()

  const rules = createHoldRules(machines.limits)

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
      const window = rules.windowOf(one.window)
      if (pressOf.get(keyOf(one)) !== press || one.account !== source || !rules.counts(window, model)) return false
      return holds(press, source).every(row => row.window_name !== window || (row.ended_at !== null && row.ended_at < one.endedAt))
    })
    for (const build of waiting) {
      const press = pressOf.get(keyOf(build))
      if (!press) continue
      const open = rules.keeperOf(holds(press, build.account).filter(row => !row.ended_at), build, clock.now())
      const stop = stopOf(press, build)
      if (open) answers.set(build.run, sentence(open))
      if (!stop) continue
      answers.set(build.run, sentence({ ...timesOf(stop.endedAt, stop.resetsAt), freed: null }))
      tellStuck(accountId, stop.run, stop.endedAt)
    }
    return answers
  }

  const pressedIn = async (tx: Tx, accountId: AccountId, { press, source }: Place): Promise<WorkAttempt[]> => {
    const { rows } = await tx.query<{ id: string }>('select id from factory_attempts where account_id = $1 and press = $2', [accountId, press])
    const pressed = await tx.query<{ orders: string[] }>('select orders from factory_presses where account_id = $1 and id = $2', [accountId, press])
    const placeOf = (order: string) => pressed.rows[0]?.orders.indexOf(order) ?? 0
    const listed = await records.list(accountId, 'workAttempts', { tx, ids: rows.map(row => row.id) })
    return listed.flatMap(({ id, data }) => (data?.target.account === source ? [{ ...data, id } as WorkAttempt] : []))
      .toSorted((a, b) => a.startedAt.localeCompare(b.startedAt) || placeOf(a.order) - placeOf(b.order))
  }

  const queuedIn = async (...asked: Parameters<typeof pressedIn>): Promise<WorkAttempt[]> => (await pressedIn(...asked)).filter(one => one.state === 'queued')

  const show = async (tx: Tx, accountId: AccountId, attempt: WorkAttempt, hold: Hold | undefined): Promise<void> => {
    const { hold: before, ...facts } = attempt
    const now: WorkHold | undefined = hold && { id: hold.id, waits: waitsFor(hold), resetsAt: hold.resets_at?.toISOString() ?? null }
    if (!isDeepStrictEqual(before, now)) await orders.record(tx, accountId, { attempt: { ...facts, ...(now && { hold: now }) } })
  }

  const step = async (tx: Tx, accountId: AccountId, of: Place, next: (world: World) => readonly Hold[] | Promise<readonly Hold[]>): Promise<void> => {
    const holds = await openIn(tx, accountId, of)
    const attempts = await queuedIn(tx, accountId, of)
    const now = clock.now()
    const press = await pressIn(tx, accountId, of.press)
    const after = press && await workStillOpen(records, tx, accountId, press.who, press.project, of.press, true) ? await next({ holds, queued: attempts.map(buildOf), now }) : []
    const { opened, changed, ended } = changesOf(holds, after)
    if (ended.length) await tx.query('update factory_holds set ended_at = $3 where account_id = $1 and id = any($2)', [accountId, ended.map(({ id }) => id), now])
    for (const hold of changed) await tx.query('update factory_holds set resets_at = $3, start_at = $4, freed = $5 where account_id = $1 and id = $2', [accountId, hold.id, hold.resets_at, hold.start_at, hold.freed])
    for (const hold of opened) await tx.query('insert into factory_holds (account_id, id, press, source, window_name, resets_at, start_at, freed, created_at) values ($1, $2, $3, $4, $5, $6, $7, $8, $9)', [accountId, hold.id, of.press, of.source, hold.window_name, hold.resets_at, hold.start_at, hold.freed, now])
    for (const attempt of attempts) await show(tx, accountId, attempt, rules.keeperOf(after, buildOf(attempt), now))
  }

  const atLimit = (tx: Tx, accountId: AccountId, of: Place, run: RunView & { endedAt: string }): Promise<void> => step(tx, accountId, of, async world => {
    const window = rules.windowOf(run.limit?.window)
    const { rowCount } = await tx.query('select 1 from factory_holds where account_id = $1 and press = $2 and source = $3 and window_name is not distinct from $4 and ended_at >= $5 limit 1', [accountId, of.press, of.source, window, run.endedAt])
    return rules.limit(world, { run: run.id, window, times: timesOf(new Date(run.endedAt), run.limit?.resetsAt), newId: rowCount ? null : newId('hld', world.now.getTime()) })
  })

  const hear = async (tx: Tx, accountId: AccountId, of: Place, run: RunView): Promise<void> => {
    if (run.state === 'failed' && run.reason === 'plan_limit' && run.endedAt) return atLimit(tx, accountId, of, { ...run, endedAt: run.endedAt })
    if (run.state !== 'queued' && !showedRoom(run) && !isOver(run)) return
    if (!(await openIn(tx, accountId, of)).length) return
    await step(tx, accountId, of, world => (showedRoom(run) ? rules.room(world, run.id) : isOver(run) ? rules.over(world, run.id) : rules.look(world)))
  }

  const inPress = (accountId: AccountId, act: (tx: Tx) => Promise<void>): Promise<void> => db.tx(async tx => {
    await store.lock(tx, accountId)
    await act(tx)
  }).catch((error: unknown) => log.warn('factory.hold_not_freed', { accountId, error }))

  const changed = async (accountId: AccountId, run: RunView): Promise<void> => {
    if (!accounts.has(accountId) || run.work?.action !== 'build') return
    const { order, attempt, account: source } = run.work
    await db.tx(async tx => {
      await store.lock(tx, accountId)
      const press = (await tx.query<{ press: string | null }>('select press from factory_attempts where account_id = $1 and id = $2', [accountId, attemptId(order, attempt)])).rows[0]?.press
      if (!press) return
      const of = { press, source }
      await hear(tx, accountId, of, run)
    })
  }

  const isUntold = (run: RunView): boolean => {
    const at = run.endedAt ?? run.lostAt
    return (showedRoom(run) || isOver(run)) && at !== null && clock.now().getTime() - new Date(at).getTime() > UNTOLD_MS
  }

  const hearUntold = async (): Promise<void> => {
    const { rows } = await db.query<Place & { account_id: AccountId; freed: RunId }>('select distinct account_id, press, source, freed from factory_holds where ended_at is null and freed is not null and account_id = any($1)', [[...accounts]])
    for (const { account_id: accountId, freed, ...of } of rows) {
      const run = await runs.get(accountId, freed)
      if (run && !isUntold(run)) continue
      await inPress(accountId, tx => (run ? hear(tx, accountId, of, run) : step(tx, accountId, of, world => rules.over(world, freed))))
    }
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
      await hearUntold()
      const { rows } = await db.query<Place & { account_id: AccountId }>('select account_id, press, source from factory_holds where ended_at is null and freed is null and start_at <= $1 and account_id = any($2) group by account_id, press, source order by min(start_at), press, source', [clock.now(), [...accounts]])
      for (const { account_id: accountId, ...of } of rows) await inPress(accountId, tx => step(tx, accountId, of, rules.look))
    },
    async behind(tx, accountId, id) {
      const { rows: [hold] } = await tx.query<Place>('select press, source from factory_holds where account_id = $1 and id = $2', [accountId, id])
      return hold ? pressedIn(tx, accountId, hold) : []
    },
    async goOn(tx, reader, id) {
      const accountId = reader.workspace
      const { rows: [hold] } = await tx.query<Place & { ended_at: Date | null }>('select press, source, ended_at from factory_holds where account_id = $1 and id = $2', [accountId, id])
      if (!hold) throw notFound()
      const press = await pressIn(tx, accountId, hold.press)
      if (!press) throw notFound()
      await requireFactory(records, tx, reader, [press.project])
      if (!hold.ended_at) await step(tx, accountId, hold, world => rules.goOn(world, id))
    },
    lane: { changed },
  }
}
