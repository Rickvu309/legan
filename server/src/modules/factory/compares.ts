import { createHash } from 'node:crypto'
import { HttpError, newId, type AccountId, type MachineId, type RunId, type Tx } from '../../platform/index.ts'
import type { ComparedPair, ComparedResult, FitsWait, OtherFits, WorkSpec } from '../../../../shared/index.ts'
import type { RunView } from '../runs/index.ts'
import type { Factory, Lane } from './context.ts'
import { keepFits, lacksPair, openResults, ownFits, pairWith, sayWait, type OpenResult } from './fits.ts'
import { createSwitch } from './switch.ts'

const LOOK_EVERY_MS = 60_000
const AGAIN_MS = 5 * 60_000
const LONGEST_MS = 6 * 60 * 60_000
const MOST_MISSES = 8
const MOST_RESULTS = 20

type Row = { account_id: AccountId; repository: string; machine: string; due_at: Date | null; merges: number; asked: number; run: RunId | null; misses: number }
type Place = Pick<Row, 'repository' | 'machine'>
type Computer = Awaited<ReturnType<Factory['machines']['list']>>[number]

const LIVE: ReadonlySet<RunView['state']> = new Set(['queued', 'running', 'stopping'])

const NOT_ITS_FAULT: ReadonlySet<string> = new Set(['machine_paused', 'machine_offline', 'factory_off', 'build_not_open'])

const idOf = ({ machine, repository }: Place): string => `fits-${createHash('sha256').update(JSON.stringify([machine, repository])).digest('hex').slice(0, 24)}`

function workOf(repository: string, results: readonly OpenResult[]): WorkSpec {
  return {
    action: 'compare', order: null, key: null, attempt: null, repository, quiet: true,
    results: results.map((one, i) => {
      const others = results.slice(i + 1).filter(other => lacksPair(one, other)).map(other => other.key)
      return { order: one.order, key: one.key, attempt: one.n, commit: one.head, ...(others.length && { with: others }) }
    }),
  }
}

const asksPairs = (work: WorkSpec): boolean => work.action === 'compare' && work.results.some(one => one.with)

type Answers = ReadonlyMap<string, ComparedResult>

function pairIn(answers: Answers, one: OpenResult, other: OpenResult): OtherFits | null {
  const [own, its] = [one, other].map(({ order, n, head }) => {
    const found = answers.get(order)
    return found?.attempt === n && found.commit === head ? found : undefined
  })
  if (!own || !its) return null
  const found = own.others?.find(({ key }) => key === other.key) ?? its.others?.find(({ key }) => key === one.key)
  if (!found) return null
  const { key: _key, ...said }: ComparedPair = found
  return { ...said, order: other.order, attempt: other.attempt, head: other.head }
}

const rowOf = async (tx: Tx, accountId: AccountId, { repository, machine }: Place): Promise<Row | null> =>
  (await tx.query<Row>('select * from factory_compares where account_id = $1 and repository = $2 and machine = $3 for update', [accountId, repository, machine])).rows[0] ?? null

const keep = (tx: Tx, row: Row, change: Partial<Pick<Row, 'due_at' | 'asked' | 'run' | 'misses'>>) => {
  const { due_at: due, asked, run, misses } = { ...row, ...change }
  return tx.query('update factory_compares set due_at = $4, asked = $5, run = $6, misses = $7 where account_id = $1 and repository = $2 and machine = $3', [row.account_id, row.repository, row.machine, due, asked, run, misses])
}

export function createCompares(factory: Factory): Lane {
  const { platform, records, machines, runs, store, buildGate } = factory
  const { db, clock, config, log } = platform
  const off = createSwitch(records)
  const later = (ms: number): Date => new Date(clock.now().getTime() + ms)

  const resultsOn = async (tx: Tx, { account_id: accountId, repository, machine }: Row) =>
    (await openResults({ records }, tx, accountId, repository)).filter(one => one.machine === machine)

  const ask = (accountId: AccountId, place: Place, computer: Computer | undefined) => db.tx(async tx => {
    await store.lock(tx, accountId)
    const row = await rowOf(tx, accountId, place)
    if (!row?.due_at || row.due_at > clock.now() || row.run) return
    if ((await off(tx, accountId)) || (await buildGate(tx, accountId))) return
    const results = await resultsOn(tx, row)
    const starters = await runs.buildStarters(tx, accountId, results.map(one => one.attempt))
    const owned = (one: OpenResult) => (starters.get(one.attempt) ?? accountId) === computer?.owner
    const open = results.filter(owned)
    if (!computer || !open.length) {
      await sayWait({ store }, tx, accountId, results, 'machine_revoked')
      await keep(tx, row, { due_at: null })
      return
    }
    if (computer.status !== 'online' || computer.pausedAt) return
    const known = open.filter(one => !one.moved)
    const sayLeftOut = async () => {
      await sayWait({ store }, tx, accountId, results.filter(one => !owned(one)), 'machine_revoked')
      await sayWait({ store }, tx, accountId, open.filter(one => one.moved), 'branch_moved')
      await sayWait({ store }, tx, accountId, known.slice(MOST_RESULTS), 'too_many')
    }
    const asked = known.slice(0, MOST_RESULTS)
    const work = workOf(row.repository, asked)
    if (!asksPairs(work) && !asked.some(one => ownFits(one).old)) {
      await sayLeftOut()
      await keep(tx, row, { due_at: null })
      return
    }
    if (machines.tooOldFor(computer, work, [], [])) {
      await sayLeftOut()
      await sayWait({ store }, tx, accountId, asked, 'runner_outdated')
      await keep(tx, row, { due_at: later(AGAIN_MS) })
      return
    }
    const id = idOf(row)
    const run = await runs.start(accountId, { startedBy: computer.owner, sessionId: id, requestId: newId('req', clock.now().getTime()), message: 'Compare the open results', machineId: row.machine as MachineId, work }, { tx })
    await sayLeftOut()
    await keep(tx, row, { run: run.id, asked: row.merges, due_at: null })
  })

  const missed = async (tx: Tx, row: Row, why: FitsWait): Promise<void> => {
    const misses = row.misses + 1
    const again = misses <= MOST_MISSES
    if (why !== 'failed' || !again) await sayWait({ store }, tx, row.account_id, await resultsOn(tx, row), again ? why : 'failed')
    await keep(tx, row, { run: null, misses, due_at: row.due_at ?? (again ? later(Math.min(AGAIN_MS * 2 ** (misses - 1), LONGEST_MS)) : null) })
  }

  const settle = (accountId: AccountId, runId: RunId) => db.tx(async tx => {
    await store.lock(tx, accountId)
    const row = (await tx.query<Row>('select * from factory_compares where account_id = $1 and run = $2 for update', [accountId, runId])).rows[0]
    if (!row) return
    const run = await runs.get(accountId, runId, { tx })
    if (run && LIVE.has(run.state)) return
    if (run?.state !== 'done' || !run.compared) {
      if (run?.reason === 'machine_revoked') {
        await sayWait({ store }, tx, accountId, await resultsOn(tx, row), 'machine_revoked')
        await keep(tx, row, { run: null, due_at: null })
        return
      }
      if (!NOT_ITS_FAULT.has(run?.reason ?? '')) return missed(tx, row, 'failed')
      await keep(tx, row, { run: null, due_at: row.due_at ?? later(AGAIN_MS) })
      return
    }
    const answers = new Map(run.compared.map(one => [one.order, one]))
    const noMain = run.compared.some(({ fits }) => fits.answer === 'unknown' && fits.why === 'not_fetched')
    const open = await resultsOn(tx, row)
    for (const one of open) {
      const answer = answers.get(one.order)
      if (answer?.attempt !== one.n || answer.commit !== one.head) continue
      const { attempt, head, main, old } = ownFits(one)
      const others = open.filter(other => other !== one && !other.moved).flatMap(other => pairIn(answers, one, other) ?? pairWith(one, other) ?? [])
      await keepFits({ store }, tx, accountId, one.order, { attempt, head, main: noMain || (!old && answer.fits.answer === 'unknown') ? main : answer.fits, ...(old && (noMain || row.merges > row.asked) && { old }), ...(others.length && { others }) })
    }
    if (noMain && open.some(one => ownFits(one).old)) return missed(tx, row, 'not_fetched')
    await keep(tx, row, { run: null, misses: 0 })
  })

  const lookAt = async (accountId: AccountId, rows: readonly Row[]): Promise<void> => {
    const computers = new Map((await machines.list(accountId)).map(one => [String(one.id), one]))
    for (const row of rows) {
      if (platform.shutdown.aborted) return
      try {
        if (row.run) {
          await settle(accountId, row.run)
          continue
        }
        const computer = computers.get(row.machine)
        await ask(accountId, row, computer)
      } catch (error) {
        if (!(error instanceof HttpError)) log.warn('factory.compare_not_asked', { accountId, error })
        await db.query('update factory_compares set due_at = $4 where account_id = $1 and repository = $2 and machine = $3 and run is null and due_at is not null', [accountId, row.repository, row.machine, later(AGAIN_MS)])
      }
    }
  }

  let looking = false
  platform.every(LOOK_EVERY_MS, async () => {
    if (looking || platform.shutdown.aborted) return
    looking = true
    try {
      const { rows } = await db.query<Row>('select * from factory_compares where account_id = any($1) and (run is not null or due_at <= $2) order by due_at, repository, machine', [[...config.factoryBuilders], clock.now()])
      for (const [accountId, due] of Map.groupBy(rows, row => row.account_id)) await lookAt(accountId, due)
    } catch (error) {
      log.warn('factory.compares_failed', { error })
    } finally {
      looking = false
    }
  })

  return {
    async changed(accountId, run) {
      if (run.work?.action === 'compare' && !LIVE.has(run.state)) await settle(accountId, run.id)
    },
    routes() {},
  }
}
