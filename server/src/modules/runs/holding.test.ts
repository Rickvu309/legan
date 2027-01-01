import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { WorkSpec } from '../../../../shared/index.ts'
import type { MachineId, Tx } from '../../platform/index.ts'
import { HUB_JOBS_FROM, ownedBy } from '../machines/testing/install.ts'
import { computerLocks, isHeld } from '../machines/testing/locks.ts'
import type { StartInput } from './index.ts'
import { LOCK_ORDER } from './testing/locks.ts'
import { account, bench, REPO, SHARED, type Paired } from './testing/router.ts'
import { newAccount } from './testing/setup.ts'

const REPORT = { address: '100.64.0.9:47820', version: '9.0.0', accounts: [{ id: 'acc-1', label: 'Work key', kind: 'key', form: 'anthropic', on: true }], callers: [] }

const FREE = {
  conversation: "select pg_try_advisory_xact_lock(hashtextextended('runs:' || $1 || ':' || $2, 0)) as free",
  job: 'select id from runs_runs where id = $1 for update skip locked',
  workspace: "select pg_try_advisory_xact_lock(hashtextextended('workspace:' || $1, 0)) as free",
}

type Bench = Awaited<ReturnType<typeof bench>>

const taken = ({ platform }: Bench, computers: readonly { machineId: string }[]) => platform.db.tx(async other => {
  const held: boolean[] = []
  for (const { machineId } of computers) held.push(await isHeld(other, 'computer', machineId))
  return held
})

const build = (s: Bench, n: number, machineId: string, source: string, id: string) => ({
  startedBy: s.person.accountId, sessionId: `wo-${n}`, requestId: `build-${n}`, message: 'Build it.', prompt: 'Build it.', machineId, pick: { source, machine: machineId },
  work: { action: 'build', order: `wor_${n}`, key: `WO-${n}`, attempt: 1, title: 'Add it', repository: REPO, branch: `legan/wo-${n}`, from: null, account: id, proxy: null } as WorkSpec,
}) as StartInput

const usual = (s: Bench, machine: string) => s.records.mutate(s.person.accountId, 'browser', [{ mutationId: `usual-${machine}`, op: 'put', collection: 'settings', id: 'computer', data: { agent: 'claude', models: {}, machine } }])

const between = (tx: Tx, change: (look: number) => Promise<unknown>): Tx => {
  let looks = 0
  return { ...tx, query: async (sql, params) => {
    if (computerLocks.sql.test(sql)) await change(++looks)
    return tx.query(sql, params)
  } }
}

const rounds = ({ platform }: Bench) => platform.logs.filter(line => line['event'] === 'runs.builds_held_again').map(line => line['rounds'])

test('work that goes back to a savepoint gives back the computers, conversations, jobs and the workspace it took since', async () => {
  const s = await bench()
  const me = s.person.accountId
  const laptop = await s.computer('Laptop')
  const job = await s.start({ sessionId: 'ses-1' })
  const [spec] = await s.claim(laptop)
  await s.finish(laptop, job.id, spec!.leaseToken)
  const { db } = s.platform
  const free = () => db.tx(async other => [
    !(await isHeld(other, 'computer', laptop.machineId)),
    (await other.query<{ free: boolean }>(FREE.conversation, [me, 'ses-1'])).rows[0]?.free,
    (await other.query(FREE.job, [job.id])).rowCount === 1,
    (await other.query<{ free: boolean }>(FREE.workspace, [me])).rows[0]?.free,
  ])
  const hold = (tx: Tx) => s.runs.holdBuilds(tx, me, me, ['ses-1'], async () => [{ sessionId: 'ses-1', repository: REPO, pick: null }])
  const seen: Awaited<ReturnType<typeof free>>[] = []
  const stop = s.platform.recordLocks(LOCK_ORDER)
  await db.tx(async tx => {
    await tx.query('savepoint again')
    await hold(tx)
    seen.push(await free())
    await tx.query('rollback to savepoint again')
    seen.push(await free())
    await hold(tx)
    seen.push(await free())
  })
  const [first] = stop()
  const [none, all] = [[false, false, false, false], [true, true, true, true]]
  assert.deepEqual(seen, [none, all, none])
  assert.deepEqual(first?.locks, first?.sorted)
  assert.deepEqual(first?.kinds, ['computers', 'conversations', 'runs', 'workspace'])
})

test('builds hold the computer they go to and the one whose AI account they use, and no other', async () => {
  const s = await bench()
  const [desk, laptop, other] = [await s.computer('Desk', [account('claude', null)]), await s.computer('Laptop', []), await s.computer('Other')]
  const { source } = await s.keyOf(desk, 'claude')
  await s.platform.db.tx(async tx => {
    await s.runs.holdBuilds(tx, s.person.accountId, s.person.accountId, ['wo-1', 'wo-2'], async () => [1, 2].map(n => ({ sessionId: `wo-${n}`, repository: REPO, pick: { source, machine: laptop.machineId } })))
    assert.deepEqual(await taken(s, [desk, laptop, other]), [true, true, false])
  })
  assert.deepEqual(rounds(s), [])
})

test('builds hold and use only the computers of the person who starts them, also when one is paired again, and are refused otherwise', async () => {
  const s = await bench()
  await s.computer('Desk')
  const colleague = newAccount()
  const first = await s.computer('Theirs', undefined, undefined, colleague)
  s.platform.clock.advance(1)
  const { code } = await s.machines.createPairingCode(s.person.accountId, colleague)
  const res = await s.request('POST', '/api/runner/pair', { body: { code, name: 'Theirs', os: 'Ubuntu 24.04', previousToken: first.token } })
  assert.equal(res.status, 200)
  const again = (await res.json()) as Paired
  await s.poll(again)
  const sessions = ['wo-1', 'wo-2']
  const asks = sessions.map(sessionId => ({ sessionId, repository: REPO, pick: { source: SHARED, machine: first.machineId } }))
  await s.platform.db.tx(async tx => {
    const builds = await s.runs.holdBuilds(tx, s.person.accountId, s.person.accountId, sessions, async () => asks)
    const [held] = await taken(s, [again])
    const reasons = []
    for (const ask of asks) reasons.push((await builds.resolve(ask)).refused?.reason)
    assert.deepEqual({ held, reasons }, { held: false, reasons: ['machine_unknown', 'machine_unknown'] })
  })
})

async function joined(...names: string[]) {
  const open = new Set<string>()
  const s = await bench({ hub: { mode: 'list', accounts: open } })
  const me = s.person.accountId
  open.add(me)
  const hub = await s.computer('Hub', [])
  await s.poll(hub, [], [], undefined, { version: HUB_JOBS_FROM, hub: { rev: null, state: REPORT } })
  const callers: { machineId: MachineId; join: string }[] = []
  for (const name of names) {
    const caller = await s.computer(name, [])
    await s.poll(caller, [], [], undefined, { version: HUB_JOBS_FROM, hub: { rev: null, state: null } })
    const { join: { id } } = await (await s.request('PUT', `/api/machines/${caller.machineId}/hub`, { headers: s.person.headers, body: { hub: hub.machineId } })).json() as { join: { id: string } }
    assert.ok((await s.request('POST', '/api/runner/hub/offer', { token: caller.token, body: { join: id, hash: 'a'.repeat(64), address: '100.64.0.7' } })).ok)
    assert.ok((await s.request('POST', '/api/runner/hub/answer', { token: hub.token, body: { join: id, joined: true } })).ok)
    callers.push({ machineId: caller.machineId, join: id })
  }
  const other = await s.computer('Other')
  const held = (...on: { machineId: string }[]) => s.platform.db.tx(async tx => {
    await s.runs.holdBuilds(tx, me, me, on.map((_, i) => `wo-${i + 1}`), async () => on.map(({ machineId }, i) => ({ sessionId: `wo-${i + 1}`, repository: REPO, pick: { source: `claude/hub/${hub.machineId}`, machine: machineId } })))
    const joins: boolean[] = []
    for (const { join } of callers) joins.push(await isHeld(s.platform.db, 'join', join))
    return { computers: await taken(s, [hub, ...callers, other]), joins }
  })
  const offered = async () => (await s.machines.hubs.places(s.platform.db, me, await s.machines.list(me))).map(place => place.machine).toSorted()
  return { s, callers, held, offered }
}

test('builds through a hub hold their computer, the hub and the join between them, and no other', async () => {
  const { callers: [laptop], held } = await joined('Laptop')
  assert.deepEqual(await held(laptop!), { computers: [true, true, false], joins: [true] })
})

test('builds of two computers through one hub hold both computers, the hub and both joins, and no other', async () => {
  const { callers: [laptop, tower], held } = await joined('Laptop', 'Tower', 'Third')
  assert.deepEqual(await held(laptop!, tower!), { computers: [true, true, true, false, false], joins: [true, true, false] })
})

test('a join between a computer and a hub of another person is neither offered nor held', async () => {
  const { s, callers: [laptop, tower], held, offered } = await joined('Laptop', 'Tower')
  assert.deepEqual(await offered(), [laptop!.machineId, tower!.machineId].toSorted())
  await ownedBy(s.platform.db, laptop!.machineId, newAccount())
  assert.deepEqual({ offered: await offered(), joins: (await held(laptop!, tower!)).joins }, { offered: [tower!.machineId], joins: [false, true] })
})

test('builds hold the computers of all the lost jobs in their conversations too', async () => {
  const s = await bench()
  const [first, second, laptop, other] = [await s.computer('First'), await s.computer('Second'), await s.computer('Laptop'), await s.computer('Other')]
  const lost: string[] = []
  for (const [at, on] of [first, second].entries()) {
    const { id, source } = await s.keyOf(on, 'claude')
    const run = await s.runs.start(s.person.accountId, build(s, at + 1, on.machineId, source, id))
    const [spec] = await s.claim(on)
    assert.equal(spec?.id, run.id)
    await s.report(on.token, run.id, spec.leaseToken, [{ seq: 1, type: 'started' }])
    lost.push(run.id)
  }
  s.platform.clock.advance(61_000)
  await s.runs.sweep()
  for (const id of lost) assert.equal((await s.run(id as never)).state, 'lost')
  const { source } = await s.keyOf(laptop, 'claude')
  await s.platform.db.tx(async tx => {
    await s.runs.holdBuilds(tx, s.person.accountId, s.person.accountId, ['wo-1', 'wo-2'], async () => [1, 2].map(n => ({ sessionId: `wo-${n}`, repository: REPO, pick: { source, machine: laptop.machineId } })))
    assert.deepEqual(await taken(s, [first, second, laptop, other]), [true, true, true, false])
  })
})

test('builds whose usual computer changes before it is held look again and hold the new one too', async () => {
  const s = await bench()
  const [desk, laptop, other] = [await s.computer('Desk'), await s.computer('Laptop'), await s.computer('Other')]
  await usual(s, desk.machineId)
  const stop = s.platform.recordLocks(LOCK_ORDER)
  await s.platform.db.tx(async tx => {
    await s.runs.holdBuilds(between(tx, async look => look === 1 && usual(s, laptop.machineId)), s.person.accountId, s.person.accountId, ['wo-1'], async () => [{ sessionId: 'wo-1', repository: REPO, pick: null }])
    assert.deepEqual(await taken(s, [desk, laptop, other]), [true, true, false])
  })
  for (const { locks, sorted } of stop()) assert.deepEqual(locks, sorted)
  assert.deepEqual(rounds(s), [2])
})

test('builds whose usual computer changes at every look hold every computer in the end', async () => {
  const s = await bench()
  const all: Awaited<ReturnType<typeof s.computer>>[] = []
  for (const name of ['One', 'Two', 'Three', 'Four', 'Other']) all.push(await s.computer(name))
  await usual(s, all[0]!.machineId)
  await s.platform.db.tx(async tx => {
    await s.runs.holdBuilds(between(tx, async look => all[look] && look <= 3 && usual(s, all[look].machineId)), s.person.accountId, s.person.accountId, ['wo-1'], async () => [{ sessionId: 'wo-1', repository: REPO, pick: null }])
    assert.deepEqual(await taken(s, all), [true, true, true, true, true])
  })
  assert.deepEqual(rounds(s), [4])
})

for (const [what, change] of [
  ['is paused', (s: Bench, id: string) => s.request('PUT', `/api/machines/${id}/paused`, { headers: s.person.headers, body: { paused: true } })],
  ['is removed', (s: Bench, id: string) => s.request('DELETE', `/api/machines/${id}`, { headers: s.person.headers })],
  ['begins to use a hub', (s: Bench, id: string, hub: string) => s.request('PUT', `/api/machines/${id}/hub`, { headers: s.person.headers, body: { hub } })],
] as const) test(`builds go where they were going when another computer ${what} meanwhile`, async () => {
  const open = new Set<string>()
  const s = await bench({ hub: { mode: 'list', accounts: open } })
  open.add(s.person.accountId)
  const [laptop, other, hub] = [await s.computer('Laptop'), await s.computer('Other'), await s.computer('Hub')]
  await s.poll(other, undefined, [], undefined, { hub: { rev: null, state: null } })
  await s.poll(hub, undefined, [], undefined, { hub: { rev: null, state: REPORT } })
  const { id, source } = await s.keyOf(laptop, 'claude')
  const builds = [1, 2].map(n => build(s, n, laptop.machineId, source, id))
  const { changed, started } = await s.platform.db.tx(async tx => {
    await s.runs.holdBuilds(tx, s.person.accountId, s.person.accountId, builds.map(one => one.sessionId), async () => builds.map(({ sessionId, pick = null }) => ({ sessionId, repository: REPO, pick })))
    const asked = change(s, other.machineId, hub.machineId)
    const runs = []
    for (const one of builds) {
      const { target } = await s.machines.target(tx, s.person.accountId, s.person.accountId, { machine: laptop.machineId, account: id, repository: REPO, model: null })
      assert.equal(target?.machine, laptop.machineId)
      runs.push(await s.runs.start(s.person.accountId, one, { tx }))
    }
    return { changed: { asked }, started: runs }
  })
  assert.ok((await changed.asked).status < 300)
  assert.deepEqual((await s.claim(laptop)).map(run => run.id), started.map(run => run.id))
})
