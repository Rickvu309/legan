import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { WorkSpec } from '../../../../shared/index.ts'
import { HUB_GUESTS_FROM } from '../machines/testing/install.ts'
import type { StartInput } from './index.ts'
import { markRun } from './testing/chosen.ts'
import { LOCK_ORDER } from './testing/locks.ts'
import { account, AGENTS, bench, REPO } from './testing/router.ts'

async function known(options: Parameters<typeof bench>[0] = {}) {
  const s = await bench(options)
  const laptop = await s.computer('Laptop')
  const older = await s.start({ sessionId: 'ses-old', requestId: 'older' })
  const [spec] = await s.claim(laptop)
  await s.finish(laptop, older.id, spec!.leaseToken)
  const gone = new Set<string>()
  s.runs.material(async (_tx, run) => (gone.has(run.requestId) ? 'gone' : null))
  const state = async (id: typeof older.id) => (await s.run(id)).state
  return { ...s, laptop, gone, state }
}

test('a request takes places, then jobs, then the workspace, then conversations, and a question is asked on its own', async () => {
  const s = await known()
  const goes = await s.start({ sessionId: 'ses-new' })
  const asks = await s.start({ sessionId: 'ses-old', requestId: 'asks' })
  s.gone.add('asks')
  const stop = s.platform.recordLocks(LOCK_ORDER)
  assert.deepEqual((await s.claim(s.laptop)).map(run => run.id), [goes.id])
  const all = stop()
  assert.deepEqual([await s.state(goes.id), await s.state(asks.id)], ['running', 'waiting_input'])
  for (const { locks, sorted } of all) assert.deepEqual(locks, sorted)
  const kinds = all.map(one => one.kinds.join(' '))
  assert.ok(kinds.includes('computers places workspace session'), kinds.join('; '))
  assert.ok(kinds.includes('runs workspace session'), kinds.join('; '))
})

test('a request takes the places of both computers of a build before the workspace, also when it sends an earlier job again', async () => {
  const s = await bench()
  const [desk, laptop] = [await s.computer('Desk', [account('claude', null)]), await s.computer('Laptop', [])]
  const beat = () => s.poll(desk, undefined, [], undefined, { proxy: { address: '100.64.0.9:47810', name: null } })
  await beat()
  const { id, source } = await s.keyOf(desk, 'claude')
  const build = (n: number) => s.start({ sessionId: `wo-${n}`, pick: { source, machine: laptop.machineId }, machineId: laptop.machineId, prompt: 'Build it.', work: { action: 'build', order: `wor_${n}`, key: `WO-${n}`, attempt: 1, title: 'Add it', repository: REPO, branch: `legan/wo-${n}`, from: null, account: id, proxy: null } as WorkSpec })
  const first = await build(1)
  assert.deepEqual((await s.claim(laptop)).map(run => run.id), [first.id])
  s.platform.clock.advance(20_000)
  await beat()
  const second = await build(2)
  const stop = s.platform.recordLocks(LOCK_ORDER)
  assert.deepEqual((await s.claim(laptop)).map(run => run.id), [first.id, second.id])
  const all = stop()
  for (const { locks, sorted } of all) assert.deepEqual(locks, sorted)
  const places = all.flatMap(one => one.locks).filter(lock => lock.kind === 'places').map(lock => lock.key)
  assert.deepEqual(places, [desk.machineId, laptop.machineId].toSorted().map(one => JSON.stringify([one])))
})

for (const router of [true, false]) {
  test(`each request answers for its own unsure job while other jobs of the workspace start and end, with ROUTER=${router ? 'on' : 'off'}`, async () => {
    const s = await known({ router })
    for (let round = 1; round <= 5; round++) {
      const goes = await s.start({ sessionId: `ses-round-${round}` })
      const asks = await s.start({ sessionId: 'ses-old', requestId: `asks-${round}` })
      s.gone.add(`asks-${round}`)
      const [spec, ...more] = await s.claim(s.laptop)
      assert.deepEqual([spec?.id, more.length], [goes.id, 0])
      assert.equal(await s.state(asks.id), 'waiting_input')
      await s.finish(s.laptop, goes.id, spec!.leaseToken)
    }
  })
}

test('a job that begins a new conversation is given out with others, and the request writes no job after the workspace that it did not take before', async () => {
  const s = await bench()
  const laptop = await s.computer('Laptop')
  const answers: Record<string, 'alone' | { text: string; given: string[] }> = { agreed: { text: 'Agreed', given: [] }, letter: 'alone' }
  s.runs.material(async (_tx, run) => answers[run.requestId] ?? null)
  const older = await s.start({ sessionId: 'ses-old', requestId: 'agreed' })
  const [spec] = await s.claim(laptop)
  assert.equal(spec?.id, older.id)
  assert.equal((await s.report(laptop.token, older.id, spec.leaseToken, [{ seq: 1, type: 'started', sessionId: '0b9f5a52-7c55-4f0e-9d0e-2f8a4f1f6a11' }, { seq: 2, type: 'text', text: 'I begin.' }, { seq: 3, type: 'failed', error: 'Out of credit' }])).status, 200)
  const goes = await s.start({ sessionId: 'ses-new' })
  const anew = await s.start({ sessionId: 'ses-old', requestId: 'letter' })
  const stop = s.platform.recordLocks(LOCK_ORDER)
  const given = await s.claim(laptop)
  const all = stop()
  assert.deepEqual(given.map(run => [run.id, run.resumeSessionId]), [[goes.id, undefined], [anew.id, undefined]])
  assert.equal((await s.platform.db.query('select 1 from runs_runs where id = $1 and agent_session_id is not null', [older.id])).rowCount, 0)
  for (const { locks, sorted } of all) assert.deepEqual(locks, sorted)
})

test('a computer that is connected again takes its own row, then the plan, its joins and uses, then its jobs, then the workspace', async () => {
  const s = await bench()
  const laptop = await s.computer('Laptop')
  const run = await s.start()
  const [spec] = await s.claim(laptop)
  assert.equal(spec?.id, run.id)
  assert.equal((await s.report(laptop.token, run.id, spec.leaseToken, [{ seq: 1, type: 'started' }])).status, 200)
  const { code } = await s.machines.createPairingCode(s.person.accountId)
  const stop = s.platform.recordLocks(LOCK_ORDER)
  assert.equal((await s.request('POST', '/api/runner/pair', { body: { code, name: 'Laptop', os: 'Ubuntu 24.04', previousToken: laptop.token } })).status, 200)
  const all = stop()
  for (const { locks, sorted } of all) assert.deepEqual(locks, sorted)
  assert.ok(all.some(one => one.kinds.join(' ') === 'pairing computers plan joins uses runs workspace session'), JSON.stringify(all))
  assert.equal((await s.run(run.id)).state, 'failed')
})

test('work through a teammate’s hub takes the computers, the joins and the use of that hub before the jobs of its conversation', async () => {
  const open = new Set<string>()
  const s = await bench({ hub: { mode: 'list', accounts: open } })
  open.add(s.person.accountId)
  const laptop = await s.pair(s.person.accountId, 'Laptop')
  const uses = { mark: 'guest_anna', name: 'Mira', state: 'answers', forms: [{ form: 'anthropic', kind: 'key' }] }
  const beat = async () => (await s.poll(laptop, [], [], AGENTS.map(agent => ({ ...agent, problem: 'signed_out' })), { version: HUB_GUESTS_FROM, hub: { rev: null, state: null, uses } })).flatMap(command => (command.type === 'run' ? [command.run] : []))
  const hub = 'claude/hub/guest_anna'
  const build = (n: number): StartInput => ({
    startedBy: s.person.accountId, sessionId: 'wo-1', requestId: `build-${n}`, message: 'Build it.', prompt: 'Build it.', machineId: laptop.machineId, pick: { source: hub, machine: laptop.machineId },
    work: { action: 'build', order: 'wor_1', key: 'WO-1', attempt: n, title: 'Add it', repository: REPO, branch: `legan/wo-1-${n}`, from: null, account: hub, proxy: null } as WorkSpec,
  })
  await beat()
  const older = await s.runs.start(s.person.accountId, build(1))
  const [spec] = await beat()
  assert.deepEqual([spec?.id, spec?.hub?.join], [older.id, 'guest_anna'])
  await s.finish(laptop, older.id, spec!.leaseToken)
  const stop = s.platform.recordLocks(LOCK_ORDER)
  const next = await s.platform.db.tx(async tx => {
    await s.runs.holdBuilds(tx, s.person.accountId, s.person.accountId, ['wo-1'], async () => [{ sessionId: 'wo-1', repository: REPO, pick: { source: hub, machine: laptop.machineId } }])
    const { target } = await s.machines.target(tx, s.person.accountId, s.person.accountId, { machine: laptop.machineId, account: hub, repository: REPO, model: null })
    assert.equal(target?.account, hub)
    return s.runs.start(s.person.accountId, build(2), { tx })
  })
  const [given] = await beat()
  const all = stop()
  assert.deepEqual([given?.id, given?.hub?.join], [next.id, 'guest_anna'])
  for (const { locks, sorted } of all) assert.deepEqual(locks, sorted)
  const kinds = all.map(one => one.kinds.join(' '))
  assert.ok(kinds.includes('computers joins uses conversations runs workspace session'), kinds.join('; '))
})

for (const also of [false, true]) {
  test(`a stop takes the jobs before the workspace, and work that has ended leaves no document to change${also ? ', also to a later job that it stops' : ''}`, async () => {
    const s = await known()
    const goes = await s.start({ sessionId: 'ses-goes' })
    const ended = await s.start({ sessionId: 'ses-ended', requestId: 'ended' })
    const lease = new Map((await s.claim(s.laptop)).map(run => [run.id, run.leaseToken]))
    assert.equal((await s.report(s.laptop.token, ended.id, lease.get(ended.id)!, [{ seq: 1, type: 'started' }, { seq: 2, type: 'failed', error: 'Out of credit' }])).status, 200)
    const later = await s.start({ sessionId: 'ses-ended', requestId: 'later' })
    assert.deepEqual((await s.claim(s.laptop)).map(run => run.id).filter(id => id !== goes.id), [later.id])
    for (const { id } of [ended, later]) await markRun(s.platform.db, id, { chosen: ['doc-1'] })
    const stop = s.platform.recordLocks(LOCK_ORDER)
    const stopped = await s.platform.db.tx(tx => s.runs.stopTogether(tx, s.person.accountId, [goes.id, ended.id, ...(also ? [later.id] : [])], () => true))
    const all = stop()
    assert.deepEqual(stopped.map(({ asked }) => asked), also ? [goes.id, later.id] : [goes.id])
    for (const { locks, sorted } of all) assert.deepEqual(locks, sorted)
    assert.ok(all.some(one => one.kinds.join(' ') === 'conversations runs workspace session'), JSON.stringify(all))
    const { rows } = await s.platform.db.query<{ id: string; chosen: string[] }>('select id, chosen from runs_runs where id = any($1) order by n', [[ended.id, later.id]])
    assert.deepEqual(rows, [{ id: ended.id, chosen: [] }, { id: later.id, chosen: [] }])
    assert.deepEqual([await s.state(goes.id), await s.state(later.id)], ['stopping', also ? 'stopping' : 'running'])
  })
}

test('a pause and a resume with waiting build work take the plan of the hub before the jobs and the workspace', async () => {
  const s = await bench({ hub: { mode: 'on' } })
  const [desk, laptop] = [await s.computer('Desk'), await s.computer('Laptop')]
  const network = { tailscale: 'signed_out', keyExpiresAt: null, blocksIncoming: false, mark: null, sharing: false }
  for (const one of [desk, laptop]) await s.poll(one, undefined, [], undefined, { hub: { rev: null, state: null }, network })
  assert.equal((await s.request('PUT', '/api/hub-plan', { headers: s.person.headers, body: { hub: desk.machineId, computers: [laptop.machineId] } })).status, 200)
  const work: WorkSpec = { action: 'deliver', order: 'wor_1', key: 'WO-1', attempt: 1, repository: REPO, branch: 'legan/wo-1', base: 'a'.repeat(40), head: 'b'.repeat(40), title: 'Add it', body: '', pullRequest: 7 }
  await s.start({ sessionId: 'wo-1', requestId: 'refresh', machineId: laptop.machineId, work })
  for (const paused of [true, false]) {
    const stop = s.platform.recordLocks(LOCK_ORDER)
    assert.equal((await s.request('PUT', `/api/machines/${laptop.machineId}/paused`, { headers: s.person.headers, body: { paused } })).status, 200)
    const all = stop()
    for (const { locks, sorted } of all) assert.deepEqual(locks, sorted)
    if (paused) assert.ok(all.some(({ kinds }) => ['computers', 'plan', 'runs', 'workspace'].every(kind => kinds.includes(kind))), JSON.stringify(all.map(({ kinds }) => kinds)))
  }
})
