import assert from 'node:assert/strict'
import { test } from 'node:test'
import { connect } from './testing/caller.ts'
import { evidence } from './testing/builds.ts'
import { pullRequest, setupDeliveries } from './testing/deliveries.ts'
import { withHandle } from './testing/handle.ts'

for (const drained of [true, false]) {
  test(`agent: accept the newer attempt and deliver, the event handled ${drained ? 'before' : 'after'} the delivery, then the earlier delivery comes back`, async t => {
    const s = await withHandle(t, () => setupDeliveries())
    const home = s.person.accountId
    const agent = (await connect(s.platform, home)).agentOf()
    await s.settle(s.handle.reviews.deliver(agent, s.attemptId, { requestId: 'd1' }))
    const lost = await s.claimed()
    await s.desk.report(lost, [{ seq: 1, type: 'started' }])
    await s.lose()
    await s.desk.claim([lost.id])
    const pressed = await s.press('two')
    assert.equal(pressed.status, 200, JSON.stringify(pressed.body))
    const [build] = await s.desk.claim([lost.id])
    assert.ok(build?.work?.action === 'build')
    await s.desk.report(build, [{ seq: 1, type: 'done', text: 'Built.', evidence: evidence({ head: 'c'.repeat(40), branch: build.work.branch ?? '' }) }])
    await s.handle.reviews.accept(agent, `${s.id}:2`, { requestId: 'r', after: null, changesShown: true, acceptUnproved: true })
    if (drained) await s.platform.outbox.drain()
    await s.handle.reviews.deliver(agent, `${s.id}:2`, { requestId: 'd2' })
    await s.platform.outbox.drain()
    const before = await s.runs.get(home, lost.id)
    const heard = await s.request(`/api/runner/runs/${lost.id}/events`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${s.desk.token}` }, body: JSON.stringify({ leaseToken: lost.leaseToken, events: [] }) })
    const told = await heard.json()
    await s.desk.report(lost, [{ seq: 2, type: 'done', text: 'Open.', pullRequest: pullRequest() }])
    const after = await s.runs.get(home, lost.id)
    const first = (await s.records.snapshot(home)).records.filter(one => one.collection === 'workDeliveries').map(one => one.data)
    assert.deepEqual(told, { stop: true }, JSON.stringify({ told, before: [before?.state, before?.lostWhile], after: [after?.state, after?.pullRequest?.url], first }))
  })
}
