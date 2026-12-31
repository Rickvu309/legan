import assert from 'node:assert/strict'
import { test } from 'node:test'
import { connect } from './testing/caller.ts'
import { evidence } from './testing/builds.ts'
import { pullRequest, setupDeliveries } from './testing/deliveries.ts'
import { withHandle } from './testing/handle.ts'

for (const [who, drained] of [['page', false], ['agent', true], ['agent', false]] as const) {
  test(`elsewhere: ${who}, the event handled ${drained ? 'before' : 'after'} the next delivery`, async t => {
    const s = await withHandle(t, () => setupDeliveries())
    const home = s.person.accountId
    const link = await connect(s.platform, home)
    const actor = who === 'page' ? link.page : link.agentOf()
    await s.settle(s.handle.reviews.deliver(actor, s.attemptId, { requestId: 'd1' }))
    const lost = await s.claimed()
    await s.desk.report(lost, [{ seq: 1, type: 'started' }])
    await s.lose()
    const laptop = await s.computer(s.person, 'Laptop')
    const pressed = await s.press('two', { machine: laptop.machineId, account: laptop.account })
    assert.equal(pressed.status, 200, JSON.stringify(pressed.body))
    const [build] = await laptop.claim()
    assert.ok(build?.work?.action === 'build')
    assert.equal(await laptop.report(build, [{ seq: 1, type: 'done', text: 'Built.', evidence: evidence({ head: 'c'.repeat(40), branch: build.work.branch ?? '' }) }]), 200)
    await s.handle.reviews.accept(actor, `${s.id}:2`, { requestId: 'r', after: null, changesShown: true, acceptUnproved: true })
    if (drained) await s.platform.outbox.drain()
    await s.handle.reviews.deliver(actor, `${s.id}:2`, { requestId: 'd2' })
    await s.platform.outbox.drain()
    const heard = await s.request(`/api/runner/runs/${lost.id}/events`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${s.desk.token}` }, body: JSON.stringify({ leaseToken: lost.leaseToken, events: [] }) })
    const told = await heard.json()
    const reported = await s.desk.report(lost, [{ seq: 2, type: 'done', text: 'Open.', pullRequest: pullRequest() }])
    const after = await s.runs.get(home, lost.id)
    const kept = (await s.records.snapshot(home)).records.filter(one => one.collection === 'workDeliveries').map(one => [one.data?.['n'], one.data?.['state'], one.data?.['pullRequest']])
    assert.deepEqual(told, { stop: true }, JSON.stringify({ told, reported, after: [after?.state, after?.pullRequest?.url], kept }))
  })
}
