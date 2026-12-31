import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'
import { describe, test, type TestContext } from 'node:test'
import type { HubPlan, WorkSpec } from '../../../../shared/index.ts'
import type { Module, Platform, Tx } from '../../platform/index.ts'
import { NO_MIGRATIONS } from '../../platform/testing/index.ts'
import { files } from '../files/index.ts'
import { testSignIn } from '../identity/index.ts'
import { machines, type MachinesHandle } from '../machines/index.ts'
import { by, setup, type Bench, type Runner } from '../machines/testing/hubPlan.ts'
import { runs, type RunsHandle } from './index.ts'
import { account, AGENTS, MARK, REPO, RUNNER } from './testing/router.ts'

type Server = { app: Bench['app']; platform: Bench['platform'] }
type Handles = { machines: MachinesHandle; runs: RunsHandle }
type State = Awaited<ReturnType<typeof busy>>
type Road = { name: string; planned?: true; run(s: State, on: Server): Promise<{ status: number }> }

const TABLES = /\b(?:from|join|into|update) ([a-z]+_[a-z_]+)/g
const IDS = /\b(?:mach|acct)_\w+/g
const TAKES = /for (no key |key )?(update|share)|^\s*(insert into|update|delete from)|with [^]*(insert into|update|delete from) |advisory/
const ANNA = { id: 'guest_anna', by: 'code' as const, name: 'Anna', computer: null, lastUsedAt: null, limit: null, used: { tokens: 0, until: null }, reached: false }
const SHARDS = 4

async function busy(t: TestContext, planned: boolean) {
  const handles = new Map<Platform['db'], Handles>()
  const gates: Module = {
    name: 'gates', migrations: NO_MIGRATIONS,
    start(platform, use) {
      const own = { machines: use(machines), runs: use(runs) }
      own.machines.workSwitch(async () => null)
      own.machines.buildGate(async () => null)
      own.runs.buildGate(async () => null)
      own.runs.workGrants(own.machines.grants)
      handles.set(platform.db, own)
      return {}
    },
  }
  const s = await setup(t, { hub: { mode: 'on' } }, [files, runs, gates])
  const first: Server = { app: s.app, platform: s.platform }
  const { desktop, laptop, studio, all } = await s.three()
  const [mini, attic, cellar, barn] = [await s.pair('Mini'), await s.pair('Attic'), await s.pair('Cellar'), await s.pair('Barn')]
  laptop.more = { ...RUNNER, agents: AGENTS, accounts: [account('claude', MARK), account('codex', null)] }
  studio.on = true
  const every = [...all, mini, attic, cellar, barn]
  await s.go(every, 1)
  const mira = await testSignIn(s.app, s.platform)
  desktop.on = true
  await s.go(every, 1)
  await s.started(desktop, [laptop])
  for (const one of [desktop, laptop, desktop]) await s.beat(one)
  studio.tailscale = 'signed_out'
  await s.beat(studio)
  assert.ok(await s.started(desktop, [laptop, studio, mini, cellar, barn], [attic]))
  s.away(20 * 60_000)
  const twin = await s.pair('Laptop')
  await s.poll(twin)
  s.away(20 * 60_000)
  for (const one of [desktop, studio, mini, cellar, attic, barn, twin]) await s.poll(one)
  await s.beat(mini)
  assert.equal((await s.call('PUT', `/machines/${barn.machineId}/paused`, s.person.headers, { paused: true })).status, 200)
  const work = { action: 'deliver', order: 'wor_1', key: 'WO-1', attempt: 1, repository: REPO, branch: 'legan/wo-1', base: 'a'.repeat(40), head: 'b'.repeat(40), title: 'Add it', body: '', pullRequest: 7 } as WorkSpec
  await handles.get(first.platform.db)!.runs.start(s.person.accountId, { sessionId: 'wo-1', requestId: 'refresh:1', message: 'Do it', startedBy: s.person.accountId, machineId: laptop.machineId, work })
  const [inLaptop, inMini, inCellar] = [await s.joinOf(laptop), await s.joinOf(mini), await s.joinOf(cellar)]
  assert.deepEqual([inLaptop, inMini, inCellar].map(join => join?.state), ['joined', 'offered', 'asked'])
  assert.equal(await s.sameAs(twin), laptop.machineId)
  const plan = await s.plan()
  assert.ok(plan)
  const codes: string[] = []
  for (const owner of [s.person.accountId, mira.accountId]) codes.push((await s.handle.createPairingCode(s.person.accountId, owner)).code)
  await s.poll(desktop)
  const guest = { rev: null, on: true, state: { address: '100.64.0.9:47820', version: RUNNER.version, accounts: [], callers: [], guests: [ANNA] } }
  assert.equal((await s.call('POST', '/runner/poll', by(desktop), { agents: [], running: [], version: desktop.version, hub: guest })).status, 200)
  const signIn = (await s.records.snapshot(s.person.accountId)).records.find(({ collection, data }) => collection === 'agentAccounts' && data?.['machine'] === laptop.machineId)
  assert.ok(signIn)
  if (!planned) await s.withoutPlan()
  const second = await s.secondServer()
  await s.platform.outbox.drain()
  return { ...s, planned, first, second, handles, desktop, laptop, studio, mini, attic, cellar, barn, twin, plan: plan as HubPlan, code: codes[0]!, theirCode: codes[1]!, joinIds: { laptop: inLaptop?.id, mini: inMini?.id, cellar: inCellar?.id }, signIn: signIn.id }
}

const person = (name: string, method: string, path: (s: State) => string, body?: (s: State) => unknown): Road =>
  ({ name, run: (s, { app }) => s.call(method, path(s), s.person.headers, body?.(s), app) })
const runner = (name: string, who: (s: State) => Runner, method: string, path: string, body?: (s: State) => unknown): Road =>
  ({ name, run: (s, { app }) => s.call(method, path, by(who(s)), body?.(s), app) })
const report = (name: string, who: (s: State) => Runner, over: Partial<Runner> = {}): Road =>
  ({ name, run: (s, { app }) => s.report({ ...who(s), ...over }, app) })
const pick = (name: string, hub: (s: State) => Runner, computers: (s: State) => Runner[], leftOut: (s: State) => Runner[] = () => []) =>
  person(name, 'PUT', () => '/hub-plan', s => ({ ...(s.planned && { plan: s.plan.id }), hub: hub(s).machineId, computers: computers(s).map(({ machineId }) => machineId), leftOut: leftOut(s).map(({ machineId }) => machineId) }))
const connect = (name: string, who: (s: State) => Runner, theirs = false): Road =>
  ({ name, run: (s, { app }) => s.call('POST', '/runner/pair', {}, { code: theirs ? s.theirCode : s.code, name: who(s).name, os: 'Linux', previousToken: who(s).token }, app) })

const ROADS: Road[] = [
  report('a report of the hub', s => s.desktop, { on: false }),
  report('a report that settles a computer of the same name', s => s.laptop),
  report('a report of a computer whose network is back', s => s.studio, { tailscale: 'running' }),
  report('a report of a new computer of the same name', s => s.twin),
  person('pause the hub', 'PUT', s => `/machines/${s.desktop.machineId}/paused`, () => ({ paused: true })),
  person('pause a computer with waiting work', 'PUT', s => `/machines/${s.laptop.machineId}/paused`, () => ({ paused: true })),
  person('resume', 'PUT', s => `/machines/${s.barn.machineId}/paused`, () => ({ paused: false })),
  person('remove the hub', 'DELETE', s => `/machines/${s.desktop.machineId}`),
  person('remove a computer with waiting work', 'DELETE', s => `/machines/${s.laptop.machineId}`),
  runner('a computer takes itself out of Legan', s => s.mini, 'DELETE', '/runner/me'),
  connect('connect the hub again', s => s.desktop),
  connect('connect a computer again', s => s.laptop),
  connect('connect a computer again for somebody else', s => s.laptop, true),
  person('the same computer', 'POST', s => `/machines/${s.twin.machineId}/same`, s => ({ earlier: s.laptop.machineId, same: true })),
  person('another computer', 'POST', s => `/machines/${s.twin.machineId}/same`, s => ({ earlier: s.laptop.machineId, same: false })),
  person('jobs at once', 'PUT', s => `/machines/${s.laptop.machineId}/at-once`, () => ({ atOnce: 2 })),
  pick('the same pick', s => s.desktop, s => [s.laptop, s.studio, s.mini, s.cellar]),
  pick('a pick that leaves out', s => s.desktop, s => [s.laptop], s => [s.studio, s.mini, s.cellar]),
  pick('another hub', s => s.studio, s => [s.desktop, s.laptop, s.mini, s.attic]),
  { ...person('try everything again', 'POST', s => `/hub-plan/${s.plan.id}/again`, () => ({})), planned: true },
  { ...person('try the hub again', 'POST', s => `/hub-plan/${s.plan.id}/again`, s => ({ machine: s.desktop.machineId })), planned: true },
  { ...person('try a computer again', 'POST', s => `/hub-plan/${s.plan.id}/again`, s => ({ machine: s.cellar.machineId })), planned: true },
  { ...person('cancel', 'DELETE', s => `/hub-plan/${s.plan.id}`), planned: true },
  person('a hub today', 'PUT', s => `/machines/${s.attic.machineId}/hub`, s => ({ hub: s.desktop.machineId })),
  person('no hub today', 'DELETE', s => `/machines/${s.laptop.machineId}/hub`),
  person('no hub today for an open join', 'DELETE', s => `/machines/${s.cellar.machineId}/hub`),
  person('turn off today', 'POST', s => `/machines/${s.desktop.machineId}/hub/requests`, () => ({ action: 'hub_off' })),
  person('restart today', 'POST', s => `/machines/${s.desktop.machineId}/hub/requests`, () => ({ action: 'hub_restart' })),
  runner('an offer', s => s.cellar, 'POST', '/runner/hub/offer', s => ({ join: s.joinIds.cellar, hash: createHash('sha256').update('cellar').digest('hex'), address: '100.64.0.8' })),
  runner('a hub lets a computer in', s => s.desktop, 'POST', '/runner/hub/answer', s => ({ join: s.joinIds.mini, joined: true })),
  runner('a hub takes a computer out', s => s.desktop, 'POST', '/runner/hub/answer', s => ({ join: s.joinIds.laptop, refused: 'removed_on_hub' })),
  person('remove a teammate', 'DELETE', s => `/machines/${s.desktop.machineId}/hub/guests/${ANNA.id}`),
  person('limit a teammate', 'PUT', s => `/machines/${s.desktop.machineId}/hub/guests/${ANNA.id}/limit`, () => ({ limit: { tokens: null, requests: 2 } })),
  person('turn an account off', 'DELETE', s => `/machines/${s.laptop.machineId}/accounts/${s.signIn}`),
  { name: 'the sweep', run: async (s, { platform }) => { await s.handles.get(platform.db)!.machines.sweep(); return { status: 200 } } },
]

type Kept = { restore(): Promise<void> }

async function keep({ platform }: Server): Promise<Kept> {
  const { rows } = await platform.db.query<{ name: string; columns: string }>(
    `select c.relname as name, string_agg(quote_ident(a.attname), ', ' order by a.attnum) as columns
     from pg_class c join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped and a.attgenerated = ''
     where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' group by c.relname`)
  await platform.db.query('create schema kept')
  for (const { name } of rows) await platform.db.query(`create table kept.${name} as table public.${name}`)
  const steps = rows.map(({ name, columns }) => `delete from public.${name}; insert into public.${name} (${columns}) overriding system value select ${columns} from kept.${name};`)
  await platform.db.query(`create function kept.restore() returns void language plpgsql as $$ begin ${steps.join('\n')} end $$`)
  return {
    restore: () => platform.db.tx(async tx => {
      await tx.query("set local session_replication_role = 'replica'")
      await tx.query('select kept.restore()')
    }),
  }
}

type Stop = { at: number; transaction: number }
type Halt = { at: number; seen: number; transactions: number; before: Stop[]; reached: PromiseWithResolvers<void>; goes: PromiseWithResolvers<void> }

function watch(server: Server, broken: string[]) {
  const { db } = server.platform
  const real = db.tx
  let halt: Halt | null = null
  db.tx = ((fn: (tx: Tx) => Promise<unknown>, limits?: Parameters<typeof real>[1]) => {
    const mine = halt
    const taken = new Set<string>()
    const transaction = mine ? ++mine.transactions : 0
    return real.call(db, tx => fn({
      ...tx,
      query: (async (sql: string, params?: readonly unknown[]) => {
        if (!mine || !TAKES.test(sql)) return tx.query(sql, params)
        const at = ++mine.seen
        const locks = [...sql.matchAll(TABLES)].map(([, table]) => table).join() + String(JSON.stringify(params ?? []).match(IDS))
        if (taken.size && !taken.has(locks)) mine.before.push({ at, transaction })
        taken.add(locks)
        if (at === mine.at) {
          mine.reached.resolve()
          await mine.goes.promise
        }
        return tx.query(sql, params)
      }) as typeof tx.query,
    }), limits).catch((error: unknown) => {
      if ((error as { code?: string }).code === '40P01' || (error as { kind?: string }).kind) broken.push(String((error as Error).message))
      throw error
    })
  }) as typeof real
  return (at: number) => {
    halt = { at, seen: 0, transactions: 0, before: [], reached: Promise.withResolvers(), goes: Promise.withResolvers() }
    return halt
  }
}

const waits = async ({ platform }: Server) =>
  (await platform.db.query("select 1 from pg_locks where not granted and pid in (select pid from pg_stat_activity where datname = current_database())")).rowCount > 0

async function isBlocked(server: Server, work: Promise<unknown>): Promise<boolean> {
  const ended = work.then(() => true, () => true)
  for (let seen = 0; seen < 2;) {
    if (await Promise.race([ended, sleep(2, false)])) return false
    seen = await waits(server) ? seen + 1 : 0
  }
  return true
}

async function pairs(t: TestContext, planned: boolean, shard: number) {
  const s = await busy(t, planned)
  const roads = ROADS.filter(road => planned || !road.planned)
  const { first, second } = s
  const broken: string[] = []
  const stop = watch(first, broken)
  watch(second, broken)
  const { restore } = await keep(first)
  const stops: Stop[][] = []
  for (const road of roads) {
    await restore()
    const alone = stop(0)
    const { status } = await road.run(s, first)
    assert.ok(status < 300, `${road.name}: ${status}`)
    assert.ok(alone.before.length > 0, road.name)
    stops.push(alone.before)
  }
  const found = new Set<string>()
  let ran = 0
  let waited = 0
  const order = roads.map((road, i) => ({ road, stops: stops[i]! })).toSorted((a, b) => a.stops.length - b.stops.length)
  const both = order.flatMap((one, i) => order.slice(i).map(({ road }) => ({ ...one, other: road })))
  for (const { road, other, stops: at } of both.filter((_, i) => i % SHARDS === shard)) {
    let isBehind = 0
    for (const next of at) {
      if (next.transaction === isBehind) continue
      await restore()
      broken.length = 0
      const halt = stop(next.at)
      const one = road.run(s, first)
      await Promise.race([halt.reached.promise, one.catch(() => {})])
      const two = other.run(s, second)
      if (await isBlocked(first, two)) {
        waited++
        isBehind = next.transaction
      }
      halt.goes.resolve()
      const answers = await Promise.allSettled([one, two])
      ran++
      const failed = answers.some(answer => answer.status === 'rejected' || answer.value.status >= 500)
      if (failed || broken.length) found.add(`${road.name} + ${other.name}: ${broken[0] ?? 'an answer of 500'}`)
    }
  }
  assert.deepEqual([...found], [])
  assert.ok(waited > ran / 4, `${waited} of ${ran} waited`)
}

describe('any two roads to a hub at the same moment end without blocking each other', { concurrency: SHARDS }, () => {
  for (const planned of [true, false]) for (let shard = 0; shard < SHARDS; shard++) test(`${planned ? 'with' : 'without'} a plan, part ${shard + 1} of ${SHARDS}`, t => pairs(t, planned, shard))
})
