import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { evidence } from './testing/builds.ts'
import { setupConnection } from './testing/connection.ts'
import { LEFT, only } from './testing/moves.ts'

const LENT = { proxy: { address: '100.64.0.9:47810', name: null } }
const EIGHT_DAYS = 8 * 24 * 60 * 60_000

async function started(t: TestContext) {
  const s = await setupConnection(t)
  const askedBy = await s.chat('chat')
  const by = { ...s.page, askedBy }
  const id = await s.add()
  const laptop = await s.computer(s.person, 'Laptop')
  await s.desk.claim([], LENT)
  await laptop.claim([], LENT)
  await s.builds.start(by, id, { requestId: 'go', pick: s.pick })
  const spec = only(await s.desk.claim([], LENT))
  await s.desk.report(spec, [{ seq: 1, type: 'started', sessionId: 'agent-one' }])
  const move = async () => {
    const pick = { source: `${laptop.account}/1`, machine: laptop.machineId, model: 'haiku' }
    const res = await s.settle(s.call(s.person, 'POST', `/factory/attempts/${id}:1/move`, { requestId: 'move', pick }))
    assert.equal(res.status, 200, JSON.stringify(res.body))
  }
  const handsOver = async () => {
    await move()
    await s.desk.report(spec, [{ seq: 2, type: 'stopped' }])
  }
  const saves = async () => {
    const res = await s.settle(Promise.resolve(s.request(`/api/runner/runs/${spec.id}/unfinished`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${s.desk.token}` }, body: JSON.stringify({ leaseToken: spec.leaseToken, commit: LEFT }) })))
    assert.equal(res.status, 200)
  }
  const ends = async () => (await s.events()).map(({ attempt, askedBy: run, state, isFinal }) => {
    assert.equal(run, askedBy)
    return [Number(attempt?.split(':').at(-1)), state, isFinal]
  })
  const ofChat = async () => {
    const { builds, atWork } = await s.inTx(tx => s.builds.ofChat(tx, by, 'chat'))
    return [builds.map(one => [one.n, one.state]), atWork]
  }
  const stopChat = async () => {
    const { stopped } = await s.settle(s.builds.stopChat(by, 'chat', { requestId: 'stop' }))
    return stopped
  }
  return { ...s, by, id, laptop, spec, move, handsOver, saves, ends, ofChat, stopChat }
}

test('a build that moved stays the build of its chat: Stop of the chat reaches it, and its end is told once', async t => {
  const s = await started(t)
  await s.handsOver()
  assert.deepEqual([await s.ofChat(), await s.ends()], [[[[1, 'stopping']], 1], []])
  await s.saves()
  assert.deepEqual([await s.ofChat(), await s.ends()], [[[[1, 'stopped'], [2, 'queued']], 1], []])
  assert.deepEqual(await s.stopChat(), [`${s.id}:2`])
  assert.deepEqual([await s.ofChat(), await s.ends()], [[[[1, 'stopped'], [2, 'stopped']], 0], [[2, 'stopped', true]]])
  assert.deepEqual(await s.laptop.claim([], LENT), [])
})

test('a moved build that is done tells only its own end', async t => {
  const s = await started(t)
  await s.handsOver()
  await s.saves()
  const there = only(await s.laptop.claim([], LENT))
  await s.laptop.report(there, [{ seq: 1, type: 'failed', error: 'It broke.' }])
  assert.deepEqual(await s.ends(), [[2, 'failed', true]])
})

test('Stop of the chat while its build moves ends the build once, and nothing starts on the new computer', async t => {
  const s = await started(t)
  await s.handsOver()
  assert.deepEqual(await s.stopChat(), [`${s.id}:1`])
  await s.saves()
  assert.deepEqual([await s.ofChat(), await s.ends()], [[[[1, 'stopped']], 0], [[1, 'stopped', true]]])
  assert.deepEqual(await s.laptop.claim([], LENT), [])
})

test('a move that is refused tells the end of the build once', async t => {
  const s = await started(t)
  await s.handsOver()
  assert.deepEqual(await s.ends(), [])
  s.platform.clock.advance(EIGHT_DAYS)
  for (let i = 0; i < 2; i++) await s.askGitHub()
  assert.equal((await s.attemptOf(s.id))?.moving?.state, 'refused')
  assert.deepEqual([await s.ofChat(), await s.ends()], [[[[1, 'stopped']], 0], [[1, 'stopped', true]]])
})

test('a build that is done before it could move tells its end once', async t => {
  const s = await started(t)
  await s.move()
  await s.desk.report(s.spec, [{ seq: 2, type: 'done', text: 'Done.', evidence: evidence({ branch: s.spec.work?.action === 'build' ? s.spec.work.branch ?? '' : '' }) }])
  const { state, moving } = (await s.attemptOf(s.id))!
  assert.deepEqual([state, moving?.state], ['done', 'finished'])
  assert.deepEqual(await s.ends(), [[1, 'done', true]])
})

test('a build whose move is canceled goes on, and tells its end once', async t => {
  const s = await started(t)
  await s.move()
  assert.equal((await s.settle(s.call(s.person, 'POST', `/runs/${s.spec.id}/move/cancel`, {}))).status, 200)
  assert.deepEqual([await s.ofChat(), await s.ends()], [[[[1, 'running']], 1], []])
  await s.desk.report(s.spec, [{ seq: 2, type: 'failed', error: 'It broke.' }])
  assert.deepEqual(await s.ends(), [[1, 'failed', true]])
})

test('lost contact is told once and is not final, coming back tells nothing, and the end is told once', async t => {
  const s = await started(t)
  await s.lose()
  assert.deepEqual(await s.ends(), [[1, 'lost', false]])
  await s.desk.report(s.spec, [{ seq: 2, type: 'text', text: 'Back.' }])
  assert.equal((await s.attemptOf(s.id))?.state, 'running')
  assert.deepEqual(await s.ends(), [])
  await s.lose()
  assert.equal((await s.attemptOf(s.id))?.state, 'lost')
  assert.deepEqual(await s.ends(), [])
  await s.desk.report(s.spec, [{ seq: 3, type: 'failed', error: 'It broke.' }])
  assert.deepEqual(await s.ends(), [[1, 'failed', true]])
})
