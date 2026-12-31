import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { SourcePick } from '../../../../shared/index.ts'
import type { RunId } from '../../platform/index.ts'
import type { RunSpec } from '../machines/index.ts'
import { setupConnection } from './testing/connection.ts'
import { orderIn } from './testing/presses.ts'

const LEFT = 'd'.repeat(40)
const signIn = (letter: string) => ({ agent: 'claude', method: 'claude.ai', plan: 'max', label: `${letter}•••@e•••.com`, fingerprint: 'a'.repeat(64), mark: letter.repeat(64), expiresAt: null })
const entry = (letter: string) => ({ source: `claude/mark/${letter.repeat(64)}` })

type Bench = Awaited<ReturnType<typeof setupConnection>>

const claimOf = async (s: Bench, order: string): Promise<RunSpec> => {
  const spec = (await s.desk.claim()).find(one => orderIn(one) === order)
  assert.ok(spec)
  return spec
}
const pageStart = async (s: Bench, id: string, more: Record<string, unknown>) => {
  const { status, body } = await s.post<{ attempt: { id: string }; error?: { code: string; message?: string } }>(`/factory/work-orders/${id}/attempts`, more)
  return status === 200 ? { ok: true } : { ok: false, status, reason: body.error?.code, text: body.error?.message }
}

test('code goes on from the unfinished code of a stopped build like the page, and gets the same refusal when it is gone', async t => {
  const s = await setupConnection(t)
  const askedBy = await s.chat('chat')
  const by = { page: { ...s.page, askedBy }, code: { ...s.agent, askedBy } }
  const seen: unknown[] = []
  for (const who of ['page', 'code'] as const) {
    const id = await s.add()
    const start = (requestId: string, from?: 'unfinished' | 'default_branch') => who === 'page' && from
      ? pageStart(s, id, { requestId, pick: s.pick, from })
      : s.builds.start(by[who], id, { requestId, pick: s.pick, from })
    assert.equal((await start(`${who}-1`)).ok, true)
    const spec = await claimOf(s, id)
    assert.equal((await s.builds.stop(by[who], `${id}:1`, { requestId: `${who}-stop` })).ok, true)
    await s.desk.report(spec, [{ seq: 1, type: 'stopped' }])
    assert.deepEqual((await s.events()).map(one => [one.attempt, one.state]), [[`${id}:1`, 'stopped']])
    const { key } = (await s.orderOf(id)).data
    const early = await start(`${who}-early`, 'unfinished')
    const told = await s.request(`/api/runner/runs/${spec.id}/unfinished`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${s.desk.token}` }, body: JSON.stringify({ leaseToken: spec.leaseToken, commit: LEFT, files: 2 }) })
    assert.equal(told.status, 200)
    assert.deepEqual(await s.events(), [])
    const { unfinished } = await s.inTx(tx => s.builds.read(tx, s.agent, `${id}:1`))
    assert.ok(unfinished && 'commit' in unfinished)
    assert.equal((await start(`${who}-2`, 'unfinished')).ok, true)
    const next = await claimOf(s, id)
    assert.ok(next.work?.action === 'build')
    seen.push([early, (await s.attemptOf(id, 2))?.builtOn, next.work.code?.commit, unfinished.commit, unfinished.files].map(one => JSON.stringify(one)?.replaceAll(key, 'WO')))
    await s.desk.report(next, [{ seq: 1, type: 'failed', error: 'It broke.' }])
    await s.events()
  }
  assert.deepEqual(seen[1], seen[0])
  assert.match(JSON.stringify(seen[0]), /unfinished_gone.*no longer there/)
  assert.match(JSON.stringify(seen[0]), new RegExp(`unfinished.*${LEFT}`))
})

test('a build started by code goes to the next account in the order of the person, like one from the page', async t => {
  const s = await setupConnection(t)
  const accounts = { accounts: [signIn('a')] }
  await s.desk.claim([], accounts)
  const [answer] = await s.records.mutate(s.accountId, 'server:runs', [{ mutationId: 'runs:order', op: 'put', collection: 'settings', id: 'computer', data: { agent: 'claude', models: {}, order: { claude: [entry('9'), entry('a')] } } }])
  assert.equal(answer?.status, 'applied')
  const [page, code, pressed] = [await s.add(), await s.add(), await s.add()]
  assert.deepEqual(await pageStart(s, page, {}), { ok: true })
  const started = await s.builds.start(s.agent, code, { requestId: 'code' })
  assert.ok(started.ok, JSON.stringify(started))
  const many = await s.builds.startMany(s.agent, { requestId: 'many', project: 'portal', orders: [pressed] })
  assert.deepEqual(many.ok && many.press.started, [pressed], JSON.stringify(many))
  const targets = await Promise.all([page, code, pressed].map(async id => (await s.attemptOf(id))?.target))
  assert.deepEqual([targets[0]?.accountLabel, targets[1], targets[2]], [signIn('a').label, targets[0], targets[0]])
})

test('a build that was answered has a new run, and the read, the stop and the event follow that run', async t => {
  const s = await setupConnection(t)
  const askedBy = await s.chat('chat')
  const id = await s.add()
  assert.equal((await s.builds.start({ ...s.page, askedBy }, id, { requestId: 'go', pick: s.pick })).ok, true)
  const spec = await claimOf(s, id)
  await s.desk.report(spec, [{ seq: 1, type: 'question', text: 'Which one?' }])
  const read = () => s.inTx(async tx => [(await s.builds.read(tx, s.page, `${id}:1`)).state, (await s.builds.ofChat(tx, s.page, 'chat')).atWork])
  assert.deepEqual([await read(), await s.events()], [['waiting_input', 1], []])
  assert.equal((await s.settle(s.call(s.person, 'POST', `/runs/${spec.id}/answer`, { requestId: 'answer', text: 'The first.' }))).status, 200)
  const next = await claimOf(s, id)
  assert.notEqual(next.id, spec.id)
  await s.desk.report(next, [{ seq: 1, type: 'started' }])
  assert.deepEqual([await read(), await s.events(), (await s.attemptOf(id))?.run], [['running', 1], [], next.id])
  assert.deepEqual(await s.builds.stop({ ...s.page, askedBy }, `${id}:1`, { requestId: 'stop' }), { ok: true, stopped: true, isNew: true })
  assert.equal((await s.runs.get(s.accountId, next.id))?.state, 'stopping')
  await s.desk.report(next, [{ seq: 2, type: 'stopped' }])
  assert.deepEqual([await read(), await s.events()], [['stopped', 0], [{ workOrder: id, attempt: `${id}:1`, askedBy, state: 'stopped', reason: null }]])
})

test('a chat that moved to another computer keeps the builds it asked for before and after the move', async t => {
  const s = await setupConnection(t)
  const laptop = await s.computer(s.person, 'Laptop')
  const { body: { run: asks } } = await s.call<{ run: { id: RunId } }>(s.person, 'POST', '/runs', { requestId: 'asks', sessionId: 'chat', message: 'Build it', agent: 'claude', model: 'haiku', machineId: s.desk.machineId, projectId: 'portal' })
  const [spec] = await s.desk.claim()
  assert.equal(spec?.id, asks.id, (await s.runs.get(s.accountId, asks.id))?.queuedReason ?? 'not queued')
  await s.desk.report(spec!, [{ seq: 1, type: 'started' }])
  const start = async (askedBy: RunId) => {
    const id = await s.add()
    const answer = await s.builds.start({ ...s.page, askedBy }, id, { requestId: `go-${id}`, pick: s.pick })
    assert.ok(answer.ok, JSON.stringify(answer))
    return id
  }
  const before = await start(asks.id)
  const pick: SourcePick = { agent: 'claude', machine: laptop.machineId }
  const moved = await s.settle(s.call(s.person, 'POST', `/runs/${asks.id}/move`, { pick }))
  assert.equal(moved.status, 200, JSON.stringify(moved.body))
  await s.desk.report(spec!, [{ seq: 2, type: 'stopped' }])
  const next = (await s.runs.get(s.accountId, asks.id))?.moving?.next
  assert.ok(next)
  const after = await start(next)
  const { builds, atWork } = await s.inTx(tx => s.builds.ofChat(tx, s.page, 'chat'))
  assert.deepEqual([new Map(builds.map(one => [one.order, one.askedBy])), atWork], [new Map([[before, asks.id], [after, next]]), 2])
  const stopped = await s.builds.stopChat({ ...s.page, askedBy: next }, 'chat', { requestId: 'stop' })
  assert.deepEqual(stopped.ok && stopped.stopped.toSorted(), [`${before}:1`, `${after}:1`].toSorted())
})

test('a build stays on its computer, so code never has to look for it elsewhere', async t => {
  const s = await setupConnection(t)
  const laptop = await s.computer(s.person, 'Laptop')
  const id = await s.add()
  assert.equal((await s.builds.start(s.agent, id, { requestId: 'go', pick: s.pick })).ok, true)
  const spec = await claimOf(s, id)
  await s.desk.report(spec, [{ seq: 1, type: 'started' }])
  assert.equal((await s.call(s.person, 'POST', `/runs/${spec.id}/move`, { pick: { agent: 'claude', machine: laptop.machineId } })).status, 404)
  assert.deepEqual([(await s.attemptOf(id))?.run, (await s.runOf(id))?.state], [spec.id, 'running'])
})
