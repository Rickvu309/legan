import { mayUseComputer, sharedRuns } from '../machines/index.ts'
import { createHash } from 'node:crypto'
import { HttpError, newId, type AccountId, type MachineId, type RunId, type Tx } from '../../platform/index.ts'
import type { ComparedPair, ComparedResult, FitsWait, OtherFits, WorkSpec } from '../../../../shared/index.ts'
import { FACTORY_ACCESS_LOST, type RunView } from '../runs/index.ts'
import { workStillOpen } from './access.ts'
import type { Factory, Lane } from './context.ts'
import { keepFits, lacksPair, openResults, ownFits, pairWith, sayWait, type OpenResult } from './fits.ts'
import { buildersOrAll, createSwitch } from './switch.ts'

const LOOK_EVERY_MS = 60_000
const AGAIN_MS = 5 * 60_000
const LONGEST_MS = 6 * 60 * 60_000
const MOST_MISSES = 8
const MOST_RESULTS = 20

type Row = { account_id: AccountId; repository: string; machine: string; due_at: Date | null; merges: number; asked: number; run: RunId | null; misses: number; shared_wait: boolean }
type Place = Pick<Row, 'repository' | 'machine'>
type Placed = OpenResult & { starter: AccountId }
type ResultsOn = (machine: string) => Promise<Placed[]>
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

const keep = (tx: Tx, row: Row, change: Partial<Pick<Row, 'due_at' | 'asked' | 'run' | 'misses' | 'shared_wait'>>) => {
  const { due_at: due, asked, run, misses, shared_wait: shared } = { ...row, ...change }
  return tx.query('update factory_compares set due_at = $4, asked = $5, run = $6, misses = $7, shared_wait = $8 where account_id = $1 and repository = $2 and machine = $3', [row.account_id, row.repository, row.machine, due, asked, run, misses, shared])
}

export function createCompares(factory: Factory): Lane {
  const { platform, records, machines, runs, store, buildGate } = factory
  const { db, clock, config, log } = platform
  const off = createSwitch(records)
  const later = (ms: number): Date => new Date(clock.now().getTime() + ms)
  const AUDIENCE_TOPIC = 'factory.compare_personal_computer'
  type PersonComputer = { accountId: AccountId; machine: MachineId }
  machines.onAudienceChange(async (tx, accountId, machine, audience) => {
    if (audience === 'person') await platform.outbox.add(tx, AUDIENCE_TOPIC, newId('req'), { accountId, machine } satisfies PersonComputer)
  })
  platform.outbox.on<PersonComputer>(AUDIENCE_TOPIC, ({ payload: { accountId, machine } }) => db.tx(async tx => {
    await store.lock(tx, accountId)
    const computer = await machines.get(accountId, machine, tx)
    if (computer && !sharedRuns.sharedComputer(computer)) await tx.query(
      'update factory_compares set due_at = $3, misses = 0, shared_wait = false where account_id = $1 and machine = $2 and shared_wait',
      [accountId, machine, clock.now()],
    )
  }))

  const waitForPersonal = async (tx: Tx, row: Row, results: readonly OpenResult[]): Promise<void> => {
    await sayWait({ store }, tx, row.account_id, results, 'shared_compare')
    await keep(tx, row, { run: null, due_at: null, shared_wait: true })
  }

  const resultsIn = async (tx: Tx, accountId: AccountId, repository: string): Promise<ResultsOn> => {
    const found = await openResults({ records }, tx, accountId, repository)
    const starters = await runs.buildStarters(tx, accountId, found.map(one => one.attempt))
    const entries = new Map<string, string>()
    const access = new Map<string, boolean>()
    const present = async (person: AccountId, machine: string): Promise<string> => {
      const key = `${person} ${machine}`
      if (!entries.has(key)) entries.set(key, (await machines.followed(tx, accountId, person, { machine })).machine)
      return entries.get(key) ?? machine
    }
    const pending = found.some(one => starters.get(one.attempt) && starters.get(one.attempt) !== accountId)
      ? await records.factoryWorkEnded.has(tx, accountId, found.map(one => one.attempt))
      : new Set<string>()
    const results: Placed[] = []
    for (const one of found) {
      const starter = starters.get(one.attempt) ?? accountId
      const key = JSON.stringify([starter, one.project])
      if (pending.has(one.attempt) || ownFits(one).wait === FACTORY_ACCESS_LOST.reason) continue
      if (!access.has(key)) access.set(key, await workStillOpen(records, tx, accountId, starter, one.project))
      if (!access.get(key)) {
        await sayWait({ store }, tx, accountId, [one], FACTORY_ACCESS_LOST.reason)
        continue
      }
      results.push({ ...one, starter, machine: await present(starter, one.machine) })
    }
    return async machine => {
      const same: Placed[] = []
      for (const one of results) if (one.machine === await present(one.starter, machine)) same.push(one)
      return same
    }
  }

  const ACCESS_TOPIC = 'factory.compare_access_lost'
  type Revoked = { accountId: AccountId; results: OpenResult[] }
  records.onFactoryAccessLost(async (tx, accountId, losses) => {
    const { rows } = await tx.query<{ repository: string }>(
      'select distinct repository from factory_compares where account_id = $1 and (due_at is not null or run is not null)', [accountId],
    )
    const found: OpenResult[] = []
    for (const { repository } of rows) found.push(...await openResults({ records }, tx, accountId, repository))
    const starters = await runs.buildStarters(tx, accountId, found.map(one => one.attempt))
    const results = found.filter(one => losses.some(loss => starters.get(one.attempt) === loss.person && (!loss.projects || loss.projects.includes(one.project))))
    if (results.length) {
      await records.factoryWorkEnded.mark(tx, accountId, results.map(one => one.attempt))
      await platform.outbox.add(tx, ACCESS_TOPIC, newId('req'), { accountId, results } satisfies Revoked)
    }
  })
  platform.outbox.on<Revoked>(ACCESS_TOPIC, ({ payload: { accountId, results } }) => db.tx(async tx => {
    await store.lock(tx, accountId)
    const current = new Map((await records.list(accountId, 'workOrders', {
      tx, ids: results.map(one => one.order), fields: ['acceptedAttempt', 'latestAttempt', 'fits'],
    })).map(row => [row.id, row.data]))
    const same = results.flatMap(one => {
      const order = current.get(one.order)
      return (order?.acceptedAttempt ?? order?.latestAttempt) === one.attempt ? [{ ...one, fits: order?.fits ?? null }] : []
    })
    await sayWait({ store }, tx, accountId, same, FACTORY_ACCESS_LOST.reason)
    await records.factoryWorkEnded.clear(tx, accountId, results.map(one => one.attempt))
  }))

  const handOn = async (tx: Tx, accountId: AccountId, repository: string, on: ResultsOn): Promise<Place[]> => {
    const handed: Place[] = []
    for (const row of (await tx.query<Row>('select * from factory_compares where account_id = $1 and repository = $2 and due_at is not null and run is null order by machine for update', [accountId, repository])).rows) {
      const results = await on(row.machine)
      const machine = results.find(one => one.machine !== row.machine)?.machine
      if (!machine) continue
      await sayWait({ store }, tx, accountId, results.filter(one => one.machine === row.machine), 'machine_revoked')
      await tx.query(
        `insert into factory_compares (account_id, repository, machine, due_at, merges) values ($1, $2, $3, $4, 1)
         on conflict (account_id, repository, machine) do update set merges = factory_compares.merges + 1, misses = 0, due_at = least(factory_compares.due_at, excluded.due_at)`,
        [accountId, repository, machine, row.due_at],
      )
      await keep(tx, row, { due_at: null })
      handed.push({ repository, machine })
    }
    return handed
  }

  const ask = (accountId: AccountId, place: Place, computer: Computer | undefined): Promise<Place[]> => db.tx(async tx => {
    await store.lock(tx, accountId)
    if ((await off(tx, accountId)) || (await buildGate(tx, accountId))) return []
    const on = await resultsIn(tx, accountId, place.repository)
    const handed = await handOn(tx, accountId, place.repository, on)
    await askOn(tx, accountId, place, computer, on)
    return handed
  })

  const askOn = async (tx: Tx, accountId: AccountId, place: Place, computer: Computer | undefined, on: ResultsOn): Promise<void> => {
    const row = await rowOf(tx, accountId, place)
    if (!row?.due_at || row.due_at > clock.now() || row.run) return
    const results = await on(row.machine)
    const usable = (one: Placed) => !!computer && mayUseComputer(computer, one.starter)
    const open = results.filter(usable)
    if (!computer || !open.length) {
      await sayWait({ store }, tx, accountId, results, 'machine_revoked')
      await keep(tx, row, { due_at: null })
      return
    }
    const unavailable = computer.status !== 'online' || computer.pausedAt
    const shared = sharedRuns.sharedComputer(computer)
    if (unavailable && !shared) return
    const groups = [...Map.groupBy(open.filter(one => !one.moved), one => one.starter).values()]
    const ready = groups.map(known => {
      const asked = known.slice(0, MOST_RESULTS)
      return { asked, work: workOf(row.repository, asked) }
    }).filter(({ asked, work }) => asksPairs(work) || asked.some(one => ownFits(one).old))
    const sayLeftOut = async () => {
      await sayWait({ store }, tx, accountId, results.filter(one => !usable(one)), 'machine_revoked')
      await sayWait({ store }, tx, accountId, open.filter(one => one.moved), 'branch_moved')
      await sayWait({ store }, tx, accountId, groups.flatMap(known => known.slice(MOST_RESULTS)), 'too_many')
    }
    const next = ready[0]
    const starter = next?.asked[0]?.starter
    if (!next || !starter) {
      await sayLeftOut()
      await keep(tx, row, { due_at: null })
      return
    }
    const { asked, work } = next
    if (shared) {
      const current = await machines.get(accountId, computer.id, tx)
      if (current && sharedRuns.sharedWorkBlock(current, { kind: 'delivery', addresses: machines.addresses.inUse(accountId), ...sharedRuns.sharedJob(work) })) {
        await sayLeftOut()
        await waitForPersonal(tx, row, ready.flatMap(one => one.asked))
        return
      }
    }
    if (unavailable) return
    if (machines.tooOldFor(computer, work, [], [])) {
      await sayLeftOut()
      await sayWait({ store }, tx, accountId, asked, 'runner_outdated')
      await keep(tx, row, { due_at: later(AGAIN_MS) })
      return
    }
    const id = idOf(row)
    const run = await runs.start(accountId, { startedBy: starter, sessionId: starter === computer.owner ? id : `${id}:${starter}`, requestId: newId('req', clock.now().getTime()), message: 'Compare the open results', machineId: row.machine as MachineId, work }, { tx, background: true }).catch(async (error: unknown) => {
      if (!(error instanceof HttpError && error.code === 'shared_work')) throw error
      await waitForPersonal(tx, row, ready.flatMap(one => one.asked))
      return null
    })
    await sayLeftOut()
    if (run) await keep(tx, row, { run: run.id, asked: row.merges, due_at: ready.length > 1 ? clock.now() : null, shared_wait: false })
  }

  const missed = async (tx: Tx, row: Row, why: FitsWait): Promise<void> => {
    const misses = row.misses + 1
    const again = misses <= MOST_MISSES
    if (why !== 'failed' || !again) await sayWait({ store }, tx, row.account_id, await (await resultsIn(tx, row.account_id, row.repository))(row.machine), again ? why : 'failed')
    await keep(tx, row, { run: null, misses, due_at: row.due_at ?? (again ? later(Math.min(AGAIN_MS * 2 ** (misses - 1), LONGEST_MS)) : null) })
  }

  const settle = (accountId: AccountId, runId: RunId) => db.tx(async tx => {
    await store.lock(tx, accountId)
    const place = (await tx.query<Row>('select * from factory_compares where account_id = $1 and run = $2 for update', [accountId, runId])).rows[0]
    if (!place) return
    const run = await runs.get(accountId, runId, { tx })
    if (run && LIVE.has(run.state)) return
    const on = await resultsIn(tx, accountId, place.repository)
    await handOn(tx, accountId, place.repository, on)
    const row = await rowOf(tx, accountId, place) ?? place
    const open = await on(row.machine)
    if (run?.reason === 'shared_work') {
      const computer = await machines.get(accountId, row.machine as MachineId, tx)
      if (computer && !sharedRuns.sharedComputer(computer)) await keep(tx, row, { run: null, shared_wait: false, due_at: open.length ? clock.now() : null })
      else await waitForPersonal(tx, row, open.filter(one => !one.moved))
      return
    }
    if (run?.reason === FACTORY_ACCESS_LOST.reason) {
      await keep(tx, row, { run: null, due_at: open.length ? clock.now() : null })
      return
    }
    if (run?.state !== 'done' || !run.compared) {
      if (run?.reason === 'machine_revoked') {
        const left = open.filter(one => one.machine === row.machine)
        await sayWait({ store }, tx, accountId, left, 'machine_revoked')
        await keep(tx, row, { run: null, due_at: left.length < open.length ? clock.now() : null })
        return
      }
      if (!NOT_ITS_FAULT.has(run?.reason ?? '')) return missed(tx, row, 'failed')
      await keep(tx, row, { run: null, due_at: row.due_at ?? later(AGAIN_MS) })
      return
    }
    const answers = new Map(run.compared.map(one => [one.order, one]))
    const noMain = run.compared.some(({ fits }) => fits.answer === 'unknown' && fits.why === 'not_fetched')
    for (const one of open) {
      const answer = answers.get(one.order)
      if (answer?.attempt !== one.n || answer.commit !== one.head) continue
      const { attempt, head, main, old } = ownFits(one)
      const others = open.filter(other => other !== one && other.starter === one.starter && !other.moved).flatMap(other => pairIn(answers, one, other) ?? pairWith(one, other) ?? [])
      await keepFits({ store }, tx, accountId, one.order, { attempt, head, main: noMain || (!old && answer.fits.answer === 'unknown') ? main : answer.fits, ...(old && (noMain || row.merges > row.asked) && { old }), ...(others.length && { others }) })
    }
    if (noMain && open.some(one => ownFits(one).old)) return missed(tx, row, 'not_fetched')
    await keep(tx, row, { run: null, misses: 0 })
  })

  const lookAt = async (accountId: AccountId, rows: readonly Row[]): Promise<void> => {
    const listed = async () => new Map((await machines.list(accountId)).map(one => [String(one.id), one]))
    let computers = await listed()
    const places: (Place & Partial<Row>)[] = [...rows]
    for (const row of places) {
      if (platform.shutdown.aborted) return
      try {
        if (row.run) {
          await settle(accountId, row.run)
          continue
        }
        const computer = computers.get(row.machine)
        const handed = await ask(accountId, row, computer)
        if (!handed.length) continue
        computers = await listed()
        places.push(...handed)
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
      const { rows } = await db.query<Row>('select * from factory_compares where ($1::text[] is null or account_id = any($1)) and (run is not null or due_at <= $2) order by due_at, repository, machine', [buildersOrAll(config), clock.now()])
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
