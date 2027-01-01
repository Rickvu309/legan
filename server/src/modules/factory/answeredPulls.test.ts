import assert from 'node:assert/strict'
import { test } from 'node:test'
import { given, buildIn, told, FIRST, HAS_ALL, LOST, SECOND } from './testing/answers.ts'
import { HEAD } from './testing/builds.ts'
import { pullRequest, setupDeliveries } from './testing/deliveries.ts'

const ONTO = { number: 7, head: HEAD }

async function askedOnPull(version: string) {
  const t = await setupDeliveries()
  const claim = async () => t.settle(t.desk.claim([], { version }))
  const post = async (path: string, body: Record<string, unknown>) => {
    const sent = await t.settle(t.call(t.person, 'POST', path, body))
    assert.equal(sent.status, 200, JSON.stringify(sent.body))
  }
  await t.deliver('deliver')
  const [delivery] = await claim()
  await t.desk.report(delivery!, [{ seq: 1, type: 'done', text: 'Open.', pullRequest: pullRequest({ seenAt: t.platform.clock.now().toISOString() }) }])
  await post(`/factory/attempts/${t.attemptId}/review`, { requestId: 'changes', after: 'review-1', decision: 'changes_requested', changesShown: true, note: 'Keep the other commits.' })
  assert.equal((await t.press('two')).status, 200)
  const [asked] = await claim()
  assert.deepEqual([buildIn(asked!).onto, given(asked!)], [ONTO, null])
  await t.desk.report(asked!, [{ seq: 1, type: 'question', text: 'Which table?' }])
  const save = (commit: string) => t.settle(Promise.resolve(t.request(`/api/runner/runs/${asked!.id}/unfinished`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${t.desk.token}` }, body: JSON.stringify({ leaseToken: asked!.leaseToken, commit }) })))
  const answer = () => post(`/runs/${asked!.id}/answer`, { requestId: 'answer', text: 'The first.' })
  return { ...t, claim, save, answer }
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
