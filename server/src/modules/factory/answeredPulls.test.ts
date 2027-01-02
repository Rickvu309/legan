import assert from 'node:assert/strict'
import { test } from 'node:test'
import { given, buildIn, told, FIRST, HAS_ALL, LOST, SECOND } from './testing/answers.ts'
import { LATEST_RUNNER_VERSION } from '../machines/index.ts'
import { HEAD } from './testing/builds.ts'
import { pullRequest, setupDeliveries } from './testing/deliveries.ts'

const ONTO = { number: 7, head: HEAD }

async function askedOnPull(version: string, resolve = false) {
  const t = await setupDeliveries()
  const claim = async () => t.settle(t.desk.claim([], { version }))
  const post = async (path: string, body: Record<string, unknown>) => {
    const sent = await t.settle(t.call(t.person, 'POST', path, body))
    assert.equal(sent.status, 200, JSON.stringify(sent.body))
  }
  await t.deliver('deliver')
  const [delivery] = await claim()
  await t.desk.report(delivery!, [{ seq: 1, type: 'done', text: 'Open.', pullRequest: pullRequest({ ...(resolve && { merge: 'conflicts', target: 'release', otherBranch: true }), seenAt: t.platform.clock.now().toISOString() }) }])
  if (!resolve) await post(`/factory/attempts/${t.attemptId}/review`, { requestId: 'changes', after: 'review-1', decision: 'changes_requested', changesShown: true, note: 'Keep the other commits.' })
  assert.equal((await t.press('two', resolve ? { resolve: true } : {})).status, 200)
  const [asked] = resolve ? await t.desk.claim([], { version, proxy: { address: '100.64.0.9:47810', name: null } }) : await claim()
  assert.deepEqual([buildIn(asked!).onto, given(asked!)], [resolve ? RESOLUTION : ONTO, null])
  await t.desk.report(asked!, [{ seq: 1, type: 'question', text: 'Which table?' }])
  const save = (commit: string) => t.settle(Promise.resolve(t.request(`/api/runner/runs/${asked!.id}/unfinished`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${t.desk.token}` }, body: JSON.stringify({ leaseToken: asked!.leaseToken, commit }) })))
  const answer = () => post(`/runs/${asked!.id}/answer`, { requestId: 'answer', text: 'The first.' })
  return { ...t, claim, save, answer, asked: asked! }
}

test('a build that updates a pull request goes on from its code after an answer, still on that pull request', async () => {
  const s = await askedOnPull('0.2.260')
  await s.save(FIRST)
  await s.answer()
  const [spec] = await s.claim()
  const { onto, code, from } = buildIn(spec!)
  assert.deepEqual([onto, code?.commit, code?.attempt, code?.unfinished, from], [ONTO, FIRST, 2, true, null])
  assert.match(told(spec!), HAS_ALL)
  assert.match(told(spec!), /pull request #7/)
  await s.desk.report(spec!, [{ seq: 1, type: 'code', how: 'summary', why: 'commit_gone' }, { seq: 2, type: 'failed', reason: 'unfinished_not_here', error: 'The unfinished code didn’t come, so this build didn’t start.' }])
  const [again] = await s.claim()
  assert.deepEqual([buildIn(again!).onto, given(again!), 'from' in buildIn(again!)], [ONTO, null, false])
  assert.deepEqual((await s.attempt(2)).resumed, { why: 'commit_gone' })
})

test('a computer that can’t take the code along to a pull request starts again from its files at once, and both are told', async () => {
  for (const saved of [true, false]) {
    const s = await askedOnPull('0.2.257')
    if (saved) await s.save(SECOND)
    await s.answer()
    const [spec] = await s.claim()
    assert.deepEqual([buildIn(spec!).onto, given(spec!), 'from' in buildIn(spec!)], [ONTO, null, false])
    assert.match(told(spec!), LOST)
    assert.match(told(spec!), /holds the files of pull request #7/)
    assert.deepEqual((await s.attempt(2)).resumed, { why: 'runner_outdated_pull' })
  }
})

test('the code of a build that updates a pull request arrives after the answer and is taken', async () => {
  const s = await askedOnPull('0.2.260')
  await s.answer()
  assert.deepEqual(await s.claim(), [])
  await s.save(FIRST)
  const [spec] = await s.claim()
  assert.deepEqual([buildIn(spec!).onto, given(spec!)], [ONTO, FIRST])
})

test('a queued answer that holds code for a pull request doesn’t move to a computer that can’t take it', async () => {
  const s = await askedOnPull('0.2.260')
  const laptop = await s.computer(s.person, 'Laptop')
  await laptop.claim([], { version: '0.2.257' })
  await s.save(FIRST)
  await s.answer()
  const move = () => s.settle(s.call<{ error?: { code: string } }>(s.person, 'POST', `/factory/attempts/${s.id}:2/move`, { requestId: 'move', pick: { source: `${laptop.account}/1`, machine: laptop.machineId, model: 'haiku' }, machine: laptop.machineId, account: laptop.account }))
  const sent = await move()
  assert.deepEqual([sent.status, sent.body.error?.code], [409, 'runner_outdated'])
  assert.equal(given((await s.claim())[0]!), FIRST)
})

const RESOLUTION = { ...ONTO, target: 'release', resolve: true }

for (const where of ['here', 'missing', 'moved', 'older']) test(`a resolution after an answer keeps the same pull and saved code: ${where}`, async () => {
  const s = await askedOnPull(LATEST_RUNNER_VERSION, true)
  await s.save(FIRST)
  if (where === 'older') await s.desk.claim([], { version: '0.2.268' })
  if (where === 'older') {
    const asked = await s.attempt(2)
    const answer = await s.call(s.person, 'POST', `/runs/${asked.run}/answer`, { requestId: 'answer', text: 'The first.' })
    assert.equal(answer.status, 409)
    assert.deepEqual(await s.desk.claim([], { version: '0.2.268' }), [])
    await s.claim()
  }
  await s.answer()
  if (where === 'moved') {
    const laptop = await s.computer(s.person, 'Laptop')
    const move = await s.settle(s.call(s.person, 'POST', `/factory/attempts/${s.id}:2/move`, { requestId: 'move', pick: { source: `${laptop.account}/1`, machine: laptop.machineId, model: 'haiku' } }))
    assert.equal(move.status, 200, JSON.stringify(move.body))
    await s.platform.outbox.drain()
    const [spec] = await laptop.claim()
    assert.ok(spec)
    assert.deepEqual([buildIn(spec).onto, given(spec)], [RESOLUTION, FIRST])
    return
  }
  const [spec] = await s.claim()
  assert.ok(spec)
  assert.deepEqual([buildIn(spec).onto, given(spec)], [RESOLUTION, FIRST])
  if (where === 'missing') {
    await s.desk.report(spec, [{ seq: 1, type: 'code', how: 'summary', why: 'commit_gone' }, { seq: 2, type: 'failed', reason: 'unfinished_not_here', error: 'Missing.' }])
    assert.deepEqual(await s.claim(), [])
    assert.equal((await s.attempt(2)).reason, 'unfinished_not_here')
  }
})

test('a resolution whose computer could not save the code never starts a new merge after the answer', async () => {
  const s = await askedOnPull(LATEST_RUNNER_VERSION, true)
  const sent = await s.request(`/api/runner/runs/${s.asked.id}/unfinished`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${s.desk.token}` }, body: JSON.stringify({ leaseToken: s.asked.leaseToken, why: 'disk_full' }) })
  assert.equal(sent.status, 200)
  await s.answer()
  assert.equal((await s.claim()).length, 0)
  assert.equal((await s.attempt(2)).reason, 'unfinished_not_here')
})

test('moving an answered resolution cannot bypass a missing saved base', async () => {
  const s = await askedOnPull(LATEST_RUNNER_VERSION, true)
  const laptop = await s.computer(s.person, 'Laptop')
  const sent = await s.request(`/api/runner/runs/${s.asked.id}/unfinished`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${s.desk.token}` }, body: JSON.stringify({ leaseToken: s.asked.leaseToken, why: 'disk_full' }) })
  assert.equal(sent.status, 200)
  await s.answer()
  const move = await s.settle(s.call(s.person, 'POST', `/factory/attempts/${s.id}:2/move`, { requestId: 'move', pick: { source: `${laptop.account}/1`, machine: laptop.machineId, model: 'haiku' } }))
  assert.equal(move.status, 409)
  assert.deepEqual(await laptop.claim(), [])
})
