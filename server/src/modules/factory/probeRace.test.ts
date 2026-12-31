import assert from 'node:assert/strict'
import { test } from 'node:test'
import { evidence } from './testing/builds.ts'
import { setupDeliveries } from './testing/deliveries.ts'

type Said = { error?: { code: string; message: string } }

test('page: accept the newer attempt and deliver at once, then the earlier delivery comes back', async () => {
  const s = await setupDeliveries()
  await s.deliver('d1')
  const lost = await s.claimed()
  await s.desk.report(lost, [{ seq: 1, type: 'started' }])
  await s.lose()
  await s.desk.claim([lost.id])
  const pressed = await s.press('two')
  assert.equal(pressed.status, 200, JSON.stringify(pressed.body))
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
