import assert from 'node:assert/strict'
import { test } from 'node:test'
import { LOCK_ORDER } from './testing/locks.ts'
import { account, AGENTS, bench, REPO, type Paired } from './testing/router.ts'

const DONE = { type: 'done', text: 'Done.' }
const LENDS = { proxy: { address: '100.64.0.9:47810', name: null } }

async function reinstalled({ off = false } = {}) {
  const s = await bench({ router: true })
  const third = await s.computer('Laptop', [])
  const old = await s.computer('Desk', [account('claude', null)])
  if (off) assert.equal((await s.request('DELETE', `/api/machines/${old.machineId}/accounts/${(await s.keyOf(old, 'claude')).id}`, { headers: s.person.headers })).status, 204)
  s.platform.clock.advance(60 * 60_000)
  const now = await s.computer('Desk', [account('claude', null)])
  const beat = async () => { for (const [on, more] of [[now, LENDS], [third, {}]] as const) await s.poll(on, undefined, [], AGENTS, more) }
  await beat()
  const used = (await s.keyOf(now, 'claude')).id
  const answer = async (same = true) => {
    const res = await s.request('POST', `/api/machines/${now.machineId}/same`, { headers: s.person.headers, body: { earlier: old.machineId, same } })
    const error = res.status === 204 ? null : ((await res.json()) as { error: { code: string; message: string } }).error
    return { status: res.status, busy: error?.code === 'computer_busy' && error.message === 'A job is using this computer’s accounts or waiting for them. Answer again when it has ended.' }
  }
  const build = async (on: Paired) => {
    const { id, source } = await s.keyOf(now, 'claude')
    return s.start({ sessionId: 'wo-1', prompt: 'Build it.', pick: { source, machine: on.machineId, model: null }, machineId: on.machineId, work: { action: 'build', order: 'wor_1', key: 'WO-1', attempt: 1, title: 'Add it', repository: REPO, from: null, account: id, proxy: null } })
  }
  const all = async () => JSON.stringify((await s.records.snapshot(s.person.accountId)).records.filter(r => ['computers', 'agentAccounts', 'agentRuns'].includes(r.collection)).map(r => [r.id, r.data]).toSorted())
  const chat = async () => {
    const run = await s.start({ pick: { source: (await s.keyOf(now, 'claude')).source, machine: now.machineId, model: null } })
    const [spec] = await s.claim(now)
    assert.equal(spec?.id, run.id)
    return { run, lease: spec!.leaseToken }
  }
  const signInOf = async (id: string) => (await s.platform.db.query<{ sign_in: string | null }>('select sign_in from runs_runs where id = $1', [id])).rows[0]?.sign_in
  return { ...s, third, old, now, used, beat, answer, build, all, chat, signInOf }
}

const BUSY = { status: 409, busy: true }

for (const where of ['this computer', 'another computer that borrows its sign-in'] as const) {
  test(`a yes is taken only after the build that runs on ${where} has ended, and changes nothing until then`, async () => {
    const s = await reinstalled()
    const on = where === 'this computer' ? s.now : s.third
    const run = await s.build(on)
    const waiting = await s.all()
    assert.deepEqual([await s.answer(), (await s.all()) === waiting], [BUSY, true])
    const [spec] = await s.claim(on)
    assert.equal(spec?.id, run.id)
    const offered = await s.all()
    assert.deepEqual([await s.answer(), (await s.all()) === offered], [BUSY, true])
    assert.equal((await s.report(on.token, run.id, spec!.leaseToken, [{ seq: 1, type: 'started' }])).status, 200)
    const running = await s.all()
    assert.deepEqual([await s.answer(), (await s.all()) === running], [BUSY, true])
    assert.equal((await s.report(on.token, run.id, spec!.leaseToken, [{ seq: 2, ...DONE }])).status, 200)
    assert.ok(['done', 'failed'].includes((await s.run(run.id)).state))
    assert.equal((await s.answer()).status, 204)
  })
}

test('a yes is taken only after the chat that runs on the new computer has ended', async () => {
  const s = await reinstalled()
  const { run, lease } = await s.chat()
  assert.deepEqual(await s.answer(), BUSY)
  await s.finish(s.now, run.id, lease)
  assert.equal((await s.answer()).status, 204)
})

test('a chat that waits for the new computer starts there after yes', async () => {
  const s = await reinstalled()
  const { source } = await s.keyOf(s.now, 'claude')
  await s.set({ routes: { build: { agent: 'claude', source, model: null } } })
  const run = await s.start({ pick: { source, machine: s.now.machineId, model: null } })
  assert.equal((await s.answer()).status, 204)
  await s.beat()
  await s.outbox()
  const kept = await s.keyOf(s.now, 'claude')
  assert.deepEqual([kept.source === source, (await s.records.get(s.person.accountId, 'settings', 'computer'))?.data?.['routes']], [false, { build: { agent: 'claude', source: kept.source, model: null } }])
  await s.settled()
  const found = await s.run(run.id)
  assert.ok(['queued', 'running'].includes(found.state), `${found.state} ${found.error}`)
  if (found.state === 'queued') assert.deepEqual((await s.claim(s.now)).map(({ id }) => id), [run.id], found.queuedReason ?? '')
})

test('with yes, a chat that lost contact moves along, and disconnecting its account ends its answer', async () => {
  const s = await reinstalled()
  const { run, lease } = await s.chat()
  assert.equal((await s.report(s.now.token, run.id, lease, [{ seq: 1, type: 'started', sessionId: 'agent-session-1' }])).status, 200)
  s.platform.clock.advance(61_000)
  await s.runs.sweep()
  assert.equal((await s.run(run.id)).state, 'lost')
  await s.runs.rerun(s.person.accountId, run.id, { startedBy: s.person.accountId, requestId: 'again', pick: { source: (await s.keyOf(s.now, 'claude')).source, model: null, machine: s.now.machineId } })
  const kept = (await s.keyOf(s.old, 'claude')).id
  assert.notEqual(await s.signInOf(run.id), kept)
  assert.equal((await s.answer()).status, 204)
  assert.equal(await s.signInOf(run.id), kept)
  await s.beat()
  s.platform.clock.advance(1)
  assert.equal((await s.request('DELETE', `/api/machines/${s.now.machineId}/accounts/${kept}`, { headers: s.person.headers })).status, 204)
  await s.outbox()
  assert.notEqual((await s.report(s.now.token, run.id, lease, [{ seq: 2, ...DONE }])).status, 200)
})

test('after yes, a disconnected account takes no more answers', async () => {
  const s = await reinstalled({ off: true })
  const { method, label, person } = (await s.records.snapshot(s.person.accountId)).records.find(r => r.id === s.used)!.data as Record<string, unknown>
  assert.equal((await s.request('POST', `/api/machines/${s.now.machineId}/accounts`, { headers: s.person.headers, body: { agent: 'claude', method, label, person } })).status, 200)
  await s.outbox()
  const { run, lease } = await s.chat()
  assert.equal((await s.report(s.now.token, run.id, lease, [{ seq: 1, type: 'started', sessionId: 'agent-session-1' }])).status, 200)
  s.platform.clock.advance(61_000)
  await s.runs.sweep()
  await s.runs.rerun(s.person.accountId, run.id, { startedBy: s.person.accountId, requestId: 'again', pick: { source: (await s.keyOf(s.now, 'claude')).source, model: null, machine: s.now.machineId } })
  s.platform.clock.advance(1)
  assert.equal((await s.request('DELETE', `/api/machines/${s.now.machineId}/accounts/${s.used}`, { headers: s.person.headers })).status, 204)
  assert.equal((await s.answer()).status, 204)
  await s.outbox()
  assert.notEqual((await s.report(s.now.token, run.id, lease, [{ seq: 2, ...DONE }])).status, 200)
})

for (const chosen of ['the earlier entry', 'another computer'] as const) test(`with yes, the default computer ${chosen === 'the earlier entry' ? 'moves with its choices' : 'stays what the person chose'}`, async () => {
  const s = await reinstalled()
  const machine = async () => (await s.records.get(s.person.accountId, 'settings', 'computer'))?.data?.['machine']
  await s.set({ machine: chosen === 'the earlier entry' ? s.old.machineId : s.third.machineId })
  assert.equal((await s.answer()).status, 204)
  await s.outbox()
  assert.equal(await machine(), chosen === 'the earlier entry' ? s.now.machineId : s.third.machineId)
})

test('with no, the default computer stays the earlier entry', async () => {
  const s = await reinstalled()
  await s.set({ machine: s.old.machineId })
  assert.equal((await s.answer(false)).status, 204)
  await s.outbox()
  assert.equal((await s.records.get(s.person.accountId, 'settings', 'computer'))?.data?.['machine'], s.old.machineId)
})

test('pausing a computer holds the later entry before the running job', async () => {
  const s = await bench({ router: true })
  const { accountId } = s.person
  const old = await s.computer('Desk', [account('claude', null)])
  const { id, source } = await s.keyOf(old, 'claude')
  const run = await s.start({
    sessionId: 'wo-1', prompt: 'Build it.', pick: { source, machine: old.machineId }, machineId: old.machineId,
    work: { action: 'build', order: 'wor_1', key: 'WO-1', attempt: 1, title: 'Add it', repository: REPO, from: null, account: id, proxy: null },
  })
  const [spec] = await s.claim(old)
  assert.equal(spec?.id, run.id)
  assert.equal((await s.report(old.token, run.id, spec.leaseToken, [{ seq: 1, type: 'started' }])).status, 200)
  s.platform.clock.advance(10_000)
  const now = await s.computer('Desk', [account('claude', null)])
  s.platform.clock.advance(40_000)
  const shown = async (on: Paired) => (await s.records.get(accountId, 'computers', on.machineId))?.data
  assert.equal((await s.run(run.id)).state, 'running')
  assert.equal((await shown(old))?.status, 'online')
  const stop = s.platform.recordLocks(LOCK_ORDER)
  const paused = await s.machines.setPaused(accountId, old.machineId, true)
  const [pause] = stop()
  assert.ok(paused?.pausedAt)
  assert.equal((await shown(old))?.status, 'offline')
  assert.equal((await shown(now))?.sameAs?.id, old.machineId)
  assert.ok(pause)
  const { locks } = pause
  const job = locks.findIndex(lock => lock.kind === 'runs')
  assert.ok(job >= 0 && job < locks.findIndex(lock => lock.kind === 'workspace'))
  assert.deepEqual(locks.slice(0, job).filter(lock => lock.kind === 'computers').map(lock => JSON.parse(lock.key)), [[accountId, old.machineId], [[now.machineId]]])
})

test('after yes a chat and a press from the earlier page reach the reinstalled computer', async () => {
  const s = await reinstalled()
  const pick = { machine: s.old.machineId, source: (await s.keyOf(s.old, 'claude')).source }
  assert.equal((await s.answer()).status, 204)
  await s.beat()
  const chat = await s.start({ pick })
  assert.equal(chat.requestedMachineId, s.now.machineId)
  assert.deepEqual((await s.claim(s.now)).map(run => run.id), [chat.id])
  const asks = ['wo-1', 'wo-2'].map(sessionId => ({ sessionId, repository: REPO, pick }))
  await s.platform.db.tx(async tx => {
    const builds = await s.runs.holdBuilds(tx, s.person.accountId, s.person.accountId, asks.map(one => one.sessionId), async () => asks)
    for (const ask of asks) assert.equal((await builds.resolve(ask)).chosen?.machine, s.now.machineId)
  })
})

test('A chat whose offer was lost keeps waiting for its own account after its computer is joined', async () => {
  const s = await bench({ router: true })
  const old = await s.computer('Desk', [account('claude', null)])
  const { source } = await s.keyOf(old, 'claude')
  const { id } = await s.start({ pick: { source, machine: old.machineId } })
  assert.deepEqual((await s.claim(old)).map(run => run.id), [id])
  s.platform.clock.advance(46_000)
  const now = await s.computer('Desk', [account('claude', null, { fingerprint: 'b'.repeat(64) })])
  const joined = await s.request('POST', `/api/machines/${now.machineId}/same`, { headers: s.person.headers, body: { earlier: old.machineId, same: true } })
  assert.equal(joined.status, 204)
  assert.deepEqual((await s.claim(now)).map(run => run.id), [])
  await s.outbox()
  const chat = await s.run(id)
  assert.equal(chat.state, 'queued')
  assert.equal(chat.reason === null, true)
})
