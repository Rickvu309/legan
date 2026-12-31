import assert from 'node:assert/strict'
import { test } from 'node:test'
import { evidence } from './testing/builds.ts'
import { setupDeliveries } from './testing/deliveries.ts'

type Said = { error?: { code: string; message: string }; delivery?: { id: string; state: string } }
const failedRun = [{ seq: 1, type: 'failed', error: 'offline', reason: 'github_unreachable' }]

test('page: the same delivery again after a later review', async () => {
  const s = await setupDeliveries()
  assert.equal((await s.deliver('same')).status, 200)
  await s.desk.report(await s.claimed(), failedRun)
  assert.equal((await s.settle(s.call(s.person, 'POST', `/factory/attempts/${s.attemptId}/review`, { requestId: 'r', after: 'review-1', decision: 'changes_requested', changesShown: true, note: 'Again' }))).status, 200)
  const { status, body } = await s.deliver('same')
  assert.deepEqual([status, (body as Said).error?.code], [409, 'not_accepted'], JSON.stringify(body))
})

test('page: the Factory is off and nothing was accepted', async () => {
  const s = await setupDeliveries({ decision: 'changes_requested' })
  await s.turn(s.person, false)
  const { status, body } = await s.deliver('same')
  assert.deepEqual([status, (body as Said).error?.code], [409, 'not_accepted'], JSON.stringify(body))
})

test('page: all problems of a review are named at once', async () => {
  const s = await setupDeliveries()
  const { status, body } = await s.call<Said>(s.person, 'POST', `/factory/attempts/${s.attemptId}/review`, {})
  assert.equal(status, 400)
  assert.match(body.error?.message ?? '', /requestId/, JSON.stringify(body))
})

test('page: a wrong acceptUnproved beside a request for changes', async () => {
  const s = await setupDeliveries()
  const { status } = await s.call<Said>(s.person, 'POST', `/factory/attempts/${s.attemptId}/review`, { requestId: 'r', after: 'review-1', decision: 'changes_requested', changesShown: true, note: 'Again', acceptUnproved: 'x' })
  assert.equal(status, 400)
})

test('page: all problems of a decision about suggestions are named at once', async () => {
  const s = await setupDeliveries()
  const { status, body } = await s.call<Said>(s.person, 'POST', '/factory/suggestions/decide', {})
  assert.equal(status, 400)
  assert.match(body.error?.message ?? '', /requestId/, JSON.stringify(body))
})

test('page: accept the newer attempt and deliver at once, then the earlier delivery comes back', async () => {
  const s = await setupDeliveries()
  await s.deliver('d1')
  const lost = await s.claimed()
  await s.desk.report(lost, [{ seq: 1, type: 'started' }])
  await s.lose()
  assert.equal((await s.press('two')).status, 200)
  const [build] = await s.desk.claim([lost.id])
  assert.ok(build?.work?.action === 'build')
  await s.desk.report(build, [{ seq: 1, type: 'done', text: 'Built.', evidence: evidence({ head: 'c'.repeat(40), branch: build.work.branch ?? '' }) }])
  const reviewed = await s.call<Said>(s.person, 'POST', `/factory/attempts/${s.id}:2/review`, { requestId: 'r', after: null, decision: 'accepted', changesShown: true, acceptUnproved: true })
  assert.equal(reviewed.status, 200, JSON.stringify(reviewed.body))
  const second = await s.call<Said>(s.person, 'POST', `/factory/attempts/${s.id}:2/deliver`, { requestId: 'd2' })
  assert.equal(second.status, 200, JSON.stringify(second.body))
  await s.platform.outbox.drain()
  const heard = await s.request(`/api/runner/runs/${lost.id}/events`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${s.desk.token}` }, body: JSON.stringify({ leaseToken: lost.leaseToken, events: [] }) })
  assert.deepEqual([heard.status, await heard.json()], [200, { stop: true }])
})
