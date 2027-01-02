import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Computer, PullRequest, WorkAttempt, WorkDelivery, WorkEvidence, WorkReview } from '../../../../shared/index.ts'
import { belongs, outcomeOf } from './deliveries.ts'
import { gapsOf } from './gaps.ts'
import { HEAD, REPO, evidence, setupBuilds } from './testing/builds.ts'
import { AT, pullRequest, setupDeliveries } from './testing/deliveries.ts'

const BASE = 'a'.repeat(40)
const done = (extra: Partial<PullRequest> = {}) => [{ seq: 1, type: 'done', text: 'Open.', pullRequest: pullRequest(extra) }]

test('an accepted attempt is delivered once GitHub’s pull request comes back, from the exact commit the reviewer accepted', async () => {
  const t = await setupDeliveries()
  assert.equal((await t.order()).stage, 'accepted')
  const preview = await t.preview()
  const { status, body } = await t.deliver('d1')
  assert.deepEqual([status, body.delivery.state, body.delivery.n, body.delivery.project, (await t.order()).stage], [200, 'queued', 1, 'portal', 'delivering'])
  const run = await t.claimed()
  assert.deepEqual(run.work, {
    action: 'deliver', order: t.id, key: 'WO-1', attempt: 1, repository: REPO, branch: 'legan/wo-1-attempt-1', base: BASE, head: HEAD, title: preview.title, body: preview.body, pullRequest: null,
  })
  await t.desk.report(run, done())
  const delivery = await t.delivery()
  assert.deepEqual([delivery?.state, delivery?.pullRequest, delivery?.error, (await t.order()).stage], ['delivered', pullRequest(), null, 'delivered'])
  assert.ok(delivery?.endedAt)
})

test('the pull request names every revision and result, and nothing private', async () => {
  const t = await setupDeliveries({
    built: { checks: [{ name: 'Tests', command: 'npm test', status: 'failed', exitCode: 1, durationMs: 9, log: null, reason: 'on Desk' }] },
    unproved: [{ kind: 'check', name: 'Tests', status: 'failed', reason: 'on Desk' }],
  })
  const { title, body } = await t.preview()
  assert.equal(title, 'WO-1 Add the reminder job')
  for (const part of ['src/nhắc việc.ts (added)', 'The check Tests failed.', '`WO-1`, attempt 1', '`BP-1`, revision 1: Reminder job', '`REQ-1`, revision 1: Remind clients', HEAD, '**Met**', 'Tests: **Failed**']) assert.ok(body.includes(part), part)
  assert.doesNotMatch(body, /private note|secret summary|Nhắc khách hàng trước hạn nộp hồ sơ|Desk|example\.com|npm test|Claude|haiku/i)
})

test('a failed delivery says why, leaves the review and the attempt alone, and a second try delivers', async () => {
  const t = await setupDeliveries()
  const before = [await t.saved('workReviews', 'review-1'), await t.saved('workAttempts', t.attemptId)]
  await t.deliver('d1')
  await t.desk.report(await t.claimed(), [{ seq: 1, type: 'failed', error: 'gh is signed out of GitHub on this computer.', reason: 'gh_signed_out' }])
  const first = await t.delivery()
  assert.ok(first)
  assert.deepEqual([first.state, first.reason, first.error, first.pullRequest, (await t.order()).stage], ['failed', 'gh_signed_out', 'gh is signed out of GitHub on this computer.', null, 'delivery_failed'])
  assert.deepEqual([await t.saved('workReviews', 'review-1'), await t.saved('workAttempts', t.attemptId)], before)
  await t.deliverAs('d2')
  const second = await t.delivery()
  assert.deepEqual([second?.n, second?.state, second?.head, second?.branch], [2, 'delivered', first.head, first.branch])
  assert.equal((await t.saved('workDeliveries', first.id))?.['state'], 'failed')
})

test('pressing Deliver twice, or again after it is delivered, starts one delivery', async () => {
  const t = await setupDeliveries()
  const [one, two, three] = await Promise.all([t.deliver('same'), t.deliver('same'), t.deliver('other')])
  assert.deepEqual([two.body.delivery.id, three.body.delivery.id], [one.body.delivery.id, one.body.delivery.id])
  await t.desk.report(await t.claimed(), done())
  const again = await t.deliver('late')
  assert.deepEqual([again.body.delivery.id, again.body.delivery.state], [one.body.delivery.id, 'delivered'])
  assert.deepEqual(await t.desk.claim(), [])
})

test('only an accepted attempt with a change can be delivered, and only by its owner', async () => {
  const refused = await setupDeliveries({ decision: 'changes_requested' })
  assert.deepEqual([(await refused.deliver('d1')).status, (await refused.deliver('d1')).body.error?.code], [409, 'not_accepted'])
  const empty = await setupDeliveries({ built: { head: BASE } })
  assert.equal((await empty.deliver('d1')).body.error?.code, 'no_changes')
  const t = await setupDeliveries()
  const binh = await t.someone('binh@example.com')
  for (const [method, path] of [['POST', `/factory/attempts/${t.attemptId}/deliver`], ['GET', `/factory/attempts/${t.attemptId}/pull-request`]] as const) {
    assert.equal((await t.call(binh, method, path, method === 'POST' ? { requestId: 'x' } : undefined)).status, 404)
  }
  assert.equal((await t.order()).stage, 'accepted')
})

test('a pull request for another repository, branch or number, or a closed one, never counts as delivered', async () => {
  const t = await setupDeliveries()
  const cases: [Partial<PullRequest>, string][] = [
    [{ url: 'https://github.com/someone/else/pull/7' }, 'pull_request_refused'],
    [{ url: 'https://github.com.evil.example/kestrel/client-portal/pull/7' }, 'pull_request_refused'],
    [{ number: 8 }, 'pull_request_refused'],
    [{ branch: 'main' }, 'pull_request_refused'],
    [{ state: 'closed' }, 'pull_request_closed'],
  ]
  for (const [i, [extra, reason]] of cases.entries()) {
    await t.deliverAs(`d${i}`, extra)
    const now = await t.delivery()
    assert.deepEqual([now?.state, now?.reason, now?.pullRequest, (await t.order()).stage], ['failed', reason, null, 'delivery_failed'])
  }
})

test('losing the computer fails the delivery, and its late answer still counts until another one starts', async () => {
  const t = await setupDeliveries()
  await t.deliver('d1')
  const run = await t.claimed()
  await t.desk.report(run, [{ seq: 1, type: 'started' }])
  assert.equal((await t.order()).stage, 'delivering')
  await t.lose()
  assert.deepEqual([(await t.delivery())?.reason, (await t.order()).stage], ['machine_offline', 'delivery_failed'])
  await t.desk.report(run, [{ ...done()[0], seq: 2 }])
  assert.deepEqual([(await t.delivery())?.state, (await t.order()).stage], ['delivered', 'delivered'])
})

test('a delivery the computer never started goes back to wait for it, and is not a failure', async () => {
  const t = await setupDeliveries()
  await t.deliver('d1')
  await t.claimed()
  await t.lose()
  assert.deepEqual([(await t.delivery())?.state, (await t.order()).stage], ['queued', 'delivering'])
  await t.desk.report(await t.claimed(), done())
  assert.equal((await t.order()).stage, 'delivered')
})

test('a late or repeated message about the same run changes nothing', async () => {
  const t = await setupDeliveries()
  const { run } = await t.deliverAs('d1')
  const settled = await t.delivery()
  await t.inTx(tx => t.platform.outbox.add(tx, 'runs.changed.factory', 'again', { runId: run, accountId: t.person.accountId }))
  await t.platform.outbox.drain()
  assert.deepEqual(await t.delivery(), settled)
  const delivered = { ...settled, state: 'delivered' } as WorkDelivery
  assert.equal(outcomeOf({ state: 'lost', pullRequest: null, error: null, reason: null, claimedAt: null, endedAt: null }, { ...delivered, state: 'failed' }), null)
  assert.equal(outcomeOf({ state: 'running', pullRequest: null, error: null, reason: null, claimedAt: null, endedAt: null }, delivered), null)
})

test('checking the pull request shows what GitHub says now and never undoes the delivery', async () => {
  const t = await setupDeliveries()
  const { delivery } = (await t.deliver('d1')).body
  assert.equal((await t.refresh(delivery.id, 'early')).body.error?.code, 'not_delivered')
  await t.desk.report(await t.claimed(), done())
  const answers: [Record<string, unknown>, string][] = [
    [{ type: 'failed', error: 'offline', reason: 'github_unreachable' }, 'open'],
    [{ type: 'done', text: '', pullRequest: pullRequest({ state: 'merged', seenAt: '2025-12-11T08:00:00.000Z' }) }, 'merged'],
    [{ type: 'done', text: '', pullRequest: pullRequest({ state: 'open' }) }, 'merged'],
    [{ type: 'done', text: '', pullRequest: pullRequest({ number: 9, url: 'https://github.com/kestrel/client-portal/pull/9', state: 'closed', seenAt: '2025-12-12T08:00:00.000Z' }) }, 'merged'],
  ]
  for (const [i, [event, state]] of answers.entries()) {
    assert.equal((await t.refresh(delivery.id, `r${i}`)).status, 200)
    const run = await t.claimed()
    assert.equal(run.work?.action === 'deliver' && run.work.pullRequest, 7)
    await t.desk.report(run, [{ seq: 1, ...event }])
    const now = await t.delivery()
    assert.deepEqual([now?.pullRequest?.state, now?.state, (await t.order()).stage], [state, 'delivered', 'delivered'])
  }
  const binh = await t.someone('binh@example.com')
  assert.equal((await t.call(binh, 'POST', `/factory/deliveries/${delivery.id}/refresh`, { requestId: 'x' })).status, 404)
})

test('a stopped delivery can be tried again', async () => {
  const t = await setupDeliveries()
  const { delivery } = (await t.deliver('d1')).body
  await t.stop(delivery.run)
  assert.deepEqual([(await t.delivery())?.reason, (await t.order()).stage], ['stopped', 'delivery_failed'])
  await t.deliverAs('d2')
  assert.equal((await t.order()).stage, 'delivered')
})

test('a delivery stopped before any computer took it says that it had not started', async () => {
  const t = await setupDeliveries()
  const { delivery } = (await t.deliver('d1')).body
  await t.stop(delivery.run)
  assert.deepEqual(await t.desk.claim(), [])
  const ended = await t.delivery()
  assert.deepEqual([ended?.state, ended?.reason], ['failed', 'stopped'])
  assert.equal(ended?.error, 'The delivery was stopped before it started. Deliver again when you’re ready.')
})

test('a delivery that a computer once had does not claim that it had not started, also when it waits again', async () => {
  const t = await setupDeliveries()
  const { delivery } = (await t.deliver('d1')).body
  await t.claimed()
  await t.lose()
  assert.equal((await t.delivery())?.state, 'queued')
  await t.stop(delivery.run)
  assert.match((await t.delivery())?.error ?? '', /^The delivery was stopped\. Deliver again/)
})

test('a change that seems to hold a key is delivered only when its review says so, and the public text never points at it', async () => {
  const redacted = { built: { redacted: true } }
  const silent = await setupDeliveries(redacted)
  const { status, body } = await silent.deliver('d1')
  assert.deepEqual([status, body.error?.code, (await silent.order()).stage], [409, 'not_accepted_redacted', 'accepted'])
  assert.deepEqual(await silent.desk.claim(), [])
  assert.equal((await silent.preview()).redacted, true)
  const named = await setupDeliveries({ ...redacted, unproved: [{ kind: 'redacted' }] })
  const preview = await named.preview()
  assert.equal(preview.redacted, true)
  assert.doesNotMatch(preview.body, /key|secret|without proof/i)
  assert.equal((await named.deliver('d1')).status, 200)
  assert.equal((await (await setupDeliveries()).preview()).redacted, false)
})

test('a computer whose clock runs ahead can’t hide what GitHub says later', async () => {
  const t = await setupDeliveries()
  const { id } = await t.deliverAs('d1', { seenAt: '2099-01-01T00:00:00.000Z' })
  const first = await t.delivery()
  assert.equal(first?.pullRequest?.seenAt, first?.endedAt)
  assert.equal((await t.refresh(id, 'r1')).status, 200)
  await t.desk.report(await t.claimed(), done({ state: 'closed', seenAt: t.platform.clock.now().toISOString() }))
  assert.equal((await t.delivery())?.pullRequest?.state, 'closed')
})

test('a request id used for one delivery never answers for another', async () => {
  const t = await setupDeliveries()
  const first = await t.deliverAs('same')
  const other = await t.call(t.person, 'POST', `/factory/attempts/${t.id}:2/deliver`, { requestId: 'same' })
  assert.equal(other.status, 404)
  assert.equal((await t.refresh(first.id, 'same')).status, 200)
  assert.equal((await t.refresh('dlv_other', 'same')).status, 404)
})

const at = (host: string) => belongs(pullRequest({ url: `https://${host}/kestrel/client-portal/pull/7` }), { repository: `${host}/kestrel/client-portal`, branch: 'legan/wo-1-attempt-1' })

test('only a pull request on GitHub itself belongs to a delivery', () => {
  assert.deepEqual(['github.com', 'github.com.example', 'gitlab.com', 'xgithub.com'].map(at), [true, false, false, false])
})

const claimed = (name: string, exitCode: number | null) => ({ name, command: name === 'Tests' ? 'npm test' : name, status: 'passed' as const, exitCode, durationMs: 1, log: null })

test('the pull request says of each check what the review page says, not what the computer claimed', async () => {
  const { body } = await (await setupDeliveries({ built: { checks: [claimed('Lint', null), claimed('Types', 2), claimed('Build', 0)] } })).preview()
  assert.match(body, /## Checks\n\n- Lint: \*\*Not run\*\*\n- Types: \*\*Failed\*\*\n- Build: \*\*Passed\*\*\n- Tests: \*\*Not run\*\*\n/)
})

const secondAttempt = async (built: Partial<WorkEvidence> = {}, second: Partial<WorkEvidence> = {}) => {
  const t = await setupDeliveries({ decision: 'changes_requested', built })
  assert.equal((await t.press('again')).status, 200)
  assert.equal(await t.desk.report(await t.claimed(), [{ seq: 1, type: 'done', text: 'secret summary', evidence: evidence({ branch: 'legan/wo-1-attempt-2', ...second }) }]), 200)
  const review: WorkReview = {
    id: 'review-2', order: t.id, attempt: `${t.id}:2`, n: 2, decision: 'accepted', findings: [], note: 'secret thought', criteria: [{ id: 'c1', verdict: 'met' }], unproved: [], proposal: null, guidance: null, at: AT, by: 'an',
  }
  await t.inTx(tx => t.orders.record(tx, t.person.accountId, { review }))
  return (await t.call<{ pullRequest: { body: string } }>(t.person, 'GET', `/factory/attempts/${t.id}:2/pull-request`)).body.pullRequest.body
}

const shownOf = async (built: Partial<WorkEvidence>) => {
  const t = await setupDeliveries({ built })
  const preview = await t.preview()
  const { status } = await t.deliver('one')
  const { work, prompt } = await t.claimed()
  const again = await setupDeliveries({ decision: 'changes_requested', built })
  assert.equal((await again.press('again')).status, 200)
  const next = await again.claimed()
  return { status, preview, told: JSON.stringify([work, prompt, next.work, next.prompt]) }
}

test('a conflict that Git finds with the default branch changes neither the pull request, nor its delivery, nor what the next agent is told', async () => {
  const conflict = { answer: 'no' as const, branch: 'trunk-of-theirs', commit: 'd'.repeat(40), at: AT, files: ['src/collides.ts'] }
  const [plain, collides] = [await shownOf({}), await shownOf({ fits: conflict })]
  assert.deepEqual(gapsOf({ criteria: [], checks: [], evidence: evidence({ fits: conflict }) }, [], true), gapsOf({ criteria: [], checks: [], evidence: evidence() }, [], true))
  assert.deepEqual([collides.status, collides.preview], [plain.status, plain.preview])
  for (const word of [conflict.branch, conflict.commit, 'collides']) assert.ok(!collides.told.includes(word), word)
})

test('the pull request says what was asked for in review, unless an attempt held what looks like a key', async () => {
  const body = await secondAttempt()
  assert.match(body, /## Asked for in review\n\nAfter attempt 1:\n\nprivate note\n/)
  assert.doesNotMatch(body, /secret/)
  assert.doesNotMatch(await secondAttempt({ redacted: true }), /private note|Asked for in review|secret/)
  assert.doesNotMatch(await secondAttempt({}, { redacted: true }), /private note|Asked for in review|secret/)
})

const LATER = '2025-12-11T08:00:00.000Z'
const closedRow = (extra: Partial<PullRequest> = {}) => [{ seq: 1, type: 'done', text: '', pullRequest: pullRequest({ state: 'closed', seenAt: LATER, ...extra }) }]

async function lostDelivery() {
  const t = await setupDeliveries()
  await t.deliver('d1')
  const run = await t.claimed()
  await t.desk.report(run, [{ seq: 1, type: 'started' }])
  await t.lose()
  assert.equal((await t.order()).stage, 'delivery_failed')
  const again = (state = 'changes_requested') => t.settle(t.call(t.person, 'POST', `/factory/attempts/${t.attemptId}/review`, { requestId: `again-${state}`, after: 'review-1', decision: state, changesShown: true, acceptUnproved: true, note: 'One more thing' }))
  const act = (action: string) => t.settle(t.call(t.person, 'POST', `/factory/work-orders/${t.id}/${action}`, { requestId: action }))
  const stateOfRun = async () => (await t.runs.get(t.person.accountId, run.id as Parameters<typeof t.runs.get>[1]))?.state
  return { ...t, run, again, act, stateOfRun }
}

test('a pull request closed without a merge is a stage of its own, and Check GitHub brings Delivered back when it is opened again', async () => {
  const t = await setupDeliveries()
  const { id } = await t.deliverAs('d1')
  await t.refresh(id, 'r1')
  await t.desk.report(await t.claimed(), closedRow())
  assert.equal((await t.order()).stage, 'closed')
  assert.deepEqual([(await t.deliver('again')).body.error?.code, (await t.desk.claim()).length], ['pull_request_closed', 0])
  await t.refresh(id, 'r2')
  await t.desk.report(await t.claimed(), closedRow({ state: 'open', seenAt: '2025-12-12T08:00:00.000Z' }))
  assert.equal((await t.order()).stage, 'delivered')
})

test('a closed work order can be reviewed, and building again opens a new pull request', async () => {
  const t = await setupDeliveries()
  const { id } = await t.deliverAs('d1')
  await t.refresh(id, 'r1')
  await t.desk.report(await t.claimed(), closedRow())
  assert.equal((await t.order()).stage, 'closed')
  const asked = await t.settle(t.call(t.person, 'POST', `/factory/attempts/${t.attemptId}/review`, { requestId: 'ask-closed', after: 'review-1', decision: 'changes_requested', changesShown: true, note: 'One more.' }))
  assert.equal(asked.status, 200, asked.body.error?.code)
  assert.equal((await t.order()).stage, 'closed')
  const pressed = await t.press('rebuild-closed')
  assert.equal(pressed.status, 200, pressed.body.error?.code)
  const spec = await t.claimed()
  assert.equal(spec.work?.action === 'build' && spec.work.onto, undefined)
  const stored = (await t.saved('workAttempts', `${t.id}:2`)) as WorkAttempt
  assert.equal(stored.onto, undefined)
})

test('work whose pull request was closed can be built again, with a branch and a pull request of its own', async () => {
  const t = await setupDeliveries()
  const { id } = await t.deliverAs('d1')
  await t.refresh(id, 'r1')
  await t.desk.report(await t.claimed(), closedRow())
  const pressed = await t.press('rebuild')
  assert.deepEqual([pressed.status, pressed.body.attempt?.n, (await t.order()).stage], [200, 2, 'queued'])
  const spec = await t.claimed()
  assert.match(spec.work?.action === 'build' ? spec.work.branch ?? '' : '', /-attempt-2-/)
  await t.refresh(id, 'r2')
  assert.equal((await t.order()).acceptedAttempt, null)
})

test('an older work order that still reads Delivered over a closed pull request corrects itself once when GitHub is checked', async () => {
  const t = await setupDeliveries()
  const { id } = await t.deliverAs('d1')
  const delivery = (await t.delivery())!
  const { id: _id, ...stored } = { ...delivery, pullRequest: pullRequest({ state: 'closed' }) }
  await t.records.mutate(t.person.accountId, 'server:factory', [{ mutationId: 'factory:old', collection: 'workDeliveries', id, op: 'put', data: { ...stored, id } }])
  assert.equal((await t.order()).stage, 'delivered')
  await t.refresh(id, 'r1')
  assert.equal((await t.order()).stage, 'closed')
  const rev = async () => (await t.record(t.person, 'workOrders', t.id))?.rev
  const first = await rev()
  await t.desk.report(await t.claimed(), closedRow())
  await t.refresh(id, 'r2')
  await t.desk.report(await t.claimed(), closedRow({ seenAt: '2025-12-12T08:00:00.000Z' }))
  assert.deepEqual([(await t.order()).stage, await rev()], ['closed', first])
})

for (const [name, decide, stage] of [
  ['Request changes', (t: Awaited<ReturnType<typeof lostDelivery>>) => t.again(), 'changes_requested'],
  ['Cancel', (t: Awaited<ReturnType<typeof lostDelivery>>) => t.act('cancel'), 'canceled'],
] as const) {
  test(`a delivery that comes back after ${name} is told to stop, and one that pushed nothing leaves nothing behind`, async () => {
    const t = await lostDelivery()
    await decide(t)
    assert.deepEqual([(await t.order()).stage, await t.stateOfRun()], [stage, 'lost'])
    const heard = await t.request(`/api/runner/runs/${t.run.id}/events`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${t.desk.token}` }, body: JSON.stringify({ leaseToken: t.run.leaseToken, events: [] }) })
    assert.deepEqual([heard.status, await heard.json()], [200, { stop: true }])
    await t.desk.report(t.run, [{ seq: 2, type: 'stopped' }])
    const delivery = await t.delivery()
    assert.deepEqual([delivery?.state, delivery?.pullRequest, (await t.order()).stage], ['failed', null, stage])
  })

  test(`a pull request reported after ${name} by a computer that was out of reach is not delivered work, and is linked`, async () => {
    const t = await lostDelivery()
    await decide(t)
    await t.desk.report(t.run, [{ ...done()[0], seq: 2 }])
    const delivery = await t.delivery()
    assert.deepEqual([delivery?.state, delivery?.reason, delivery?.pullRequest?.number, (await t.order()).stage], ['failed', 'opened_late', 7, stage])
    assert.match(delivery?.error ?? '', /^Pull request #7 is open, though you decided against this work\./)
  })
}

test('a work order that is opened again after a late pull request can link it by delivering again', async () => {
  const t = await lostDelivery()
  await t.act('cancel')
  await t.desk.report(t.run, [{ ...done()[0], seq: 2 }])
  await t.act('reopen')
  assert.equal((await t.order()).stage, 'delivery_failed')
  await t.deliverAs('d2')
  assert.equal((await t.order()).stage, 'delivered')
})

test('a report that the accepted commit is gone is kept with the pull request, and one without it stays as before', async () => {
  const t = await setupDeliveries()
  const { id } = await t.deliverAs('d1')
  assert.deepEqual((await t.delivery())?.pullRequest, pullRequest())
  await t.refresh(id, 'r1')
  await t.desk.report(await t.claimed(), [{ seq: 1, type: 'done', text: '', pullRequest: pullRequest({ seenAt: LATER, lost: true }) }])
  assert.equal((await t.delivery())?.pullRequest?.lost, true)
  await t.refresh(id, 'r2')
  await t.desk.report(await t.claimed(), [{ seq: 1, type: 'done', text: '', pullRequest: pullRequest({ seenAt: '2025-12-12T08:00:00.000Z' }) }])
  assert.equal('lost' in ((await t.delivery())?.pullRequest ?? {}), false)
})

for (const [name, end] of [
  ['its delivery failed', async (t: Awaited<ReturnType<typeof setupDeliveries>>) => {
    await t.deliver('d1')
    await t.desk.report(await t.claimed(), [{ seq: 1, type: 'failed', error: 'refused', reason: 'push_refused' }])
  }],
  ['its pull request was closed', async (t: Awaited<ReturnType<typeof setupDeliveries>>) => {
    const { id } = await t.deliverAs('d1')
    await t.refresh(id, 'r1')
    await t.desk.report(await t.claimed(), closedRow())
  }],
] as const) {
  test(`an accepted attempt that was built again after ${name} can be accepted again when that build fails`, async () => {
    const t = await setupDeliveries()
    await end(t)
    const before = (await t.order()).stage
    assert.equal((await t.press('rebuild')).status, 200)
    await t.desk.report(await t.claimed(), [{ seq: 1, type: 'failed', error: 'It broke.' }])
    assert.deepEqual([(await t.order()).stage, (await t.order()).acceptedAttempt], ['failed', null])
    const { status } = await t.settle(t.call(t.person, 'POST', `/factory/attempts/${t.attemptId}/review`, { requestId: 'again', after: 'review-1', decision: 'accepted', changesShown: true, acceptUnproved: true }))
    assert.deepEqual([status, (await t.order()).stage, (await t.order()).acceptedAttempt], [200, before, t.attemptId])
  })
}

test('a review that was saved before the answer failed comes back for the same request, and the delivery is stopped without a repeat', async context => {
  const t = await lostDelivery()
  context.mock.method(t.runs, 'stop', async () => { throw new Error('No connection.') }, { times: 1 })
  assert.equal((await t.again()).status, 500)
  const saved = (await t.saved('workAttempts', t.attemptId))?.['review']
  const wanted = async () => (await t.runs.get(t.person.accountId, t.run.id as Parameters<typeof t.runs.get>[1]))?.lostWhile === 'running'
  assert.notEqual(saved, 'review-1')
  const other = await t.settle(t.call<{ error?: { code: string } }>(t.person, 'POST', `/factory/attempts/${t.attemptId}/review`, { requestId: 'other', after: 'review-1', decision: 'changes_requested', changesShown: true, acceptUnproved: true, note: 'One more thing' }))
  assert.deepEqual([other.status, other.body.error?.code, await wanted()], [409, 'review_changed', false])
  const run = () => t.runs.get(t.person.accountId, t.run.id as Parameters<typeof t.runs.get>[1])
  const stopped = await run()
  const { status, body } = await t.settle(t.again())
  assert.deepEqual(await run(), stopped)
  assert.deepEqual([status, (body as { review?: { id: string } }).review?.id, (await t.saved('workAttempts', t.attemptId))?.['review'], await wanted()], [200, saved, saved, false])
})

test('asking for changes again with the same request does not stop a delivery that is wanted by then', async () => {
  const t = await lostDelivery()
  await t.again()
  const asked = (await t.saved('workAttempts', t.attemptId))?.['review']
  await t.settle(t.call(t.person, 'POST', `/factory/attempts/${t.attemptId}/review`, { requestId: 'back', after: asked, decision: 'accepted', changesShown: true, acceptUnproved: true }))
  await t.deliver('d2')
  const second = (await t.delivery())!.run
  await t.desk.report(await t.claimed(), [{ seq: 1, type: 'started' }])
  await t.lose()
  await t.again()
  assert.equal((await t.runs.get(t.person.accountId, second as Parameters<typeof t.runs.get>[1]))?.lostWhile, 'running')
})

test('a check added after the build is not denied in the pull request', async () => {
  const s = await setupBuilds()
  const without = { repos: [{ key: REPO, name: 'client-portal', defaultBranch: 'main', host: 'github', checks: [] }] }
  await s.desk.claim([], without)
  await s.press('go')
  const [run] = await s.desk.claim([], without)
  assert.ok(run)
  assert.equal(await s.desk.report(run, [{ seq: 1, type: 'done', text: 'Done.', evidence: evidence({ checks: [] }) }]), 200)
  const attempt = `${s.id}:1`
  const review: WorkReview = { id: 'review-1', order: s.id, attempt, n: 1, decision: 'accepted', findings: [], note: '', criteria: [], unproved: [{ kind: 'checks' }], proposal: null, guidance: null, at: AT, by: 'an' }
  await s.inTx(tx => s.orders.record(tx, s.person.accountId, { review }))
  await s.desk.claim()
  const computer = (await s.record(s.person, 'computers', s.desk.machineId))?.data as Pick<Computer, 'repos'> | undefined
  assert.equal(computer?.repos?.[0]?.checks.length, 1)
  const { status, body } = await s.call<{ pullRequest: { body: string } }>(s.person, 'GET', `/factory/attempts/${attempt}/pull-request`)
  assert.equal(status, 200)
  assert.match(body.pullRequest.body, /## Accepted without proof\n\n- No check ran in this build\./)
  assert.match(body.pullRequest.body, /## Checks\n\nNo check ran in this build\./)
})

test('delivery validates options, holds older runners and remembers a refused reviewer across checks', async () => {
  const t = await setupDeliveries()
  for (const options of [{ draft: false }, { target: '--help' }, { target: 'main..next' }, { target: 'release:tag' }, { reviewers: ['-f'] }, { reviewers: ['a,b'] }, { reviewers: ['a', 'A'] }, { reviewers: ['a'.repeat(40)] }]) {
    assert.equal((await t.deliver('invalid', options)).status, 400)
  }
  assert.equal((await t.order()).stage, 'accepted')
  const options = { draft: true, target: 'release/next', reviewers: ['sam', 'lee'] }
  const { body } = await t.deliver('send', options)
  assert.deepEqual(body.delivery.options, options)
  assert.deepEqual(await t.desk.claim([], { version: '0.2.200' }), [])
  const run = await t.claimed()
  assert.ok(run.work?.action === 'deliver')
  assert.deepEqual(run.work.options, options)
  const pull = { target: options.target, otherBranch: true, draft: true } as const
  await t.desk.report(run, done({ ...pull, unasked: ['lee'], unconfirmed: ['sam'], targetChanged: true }))
  assert.equal((await t.delivery())?.state, 'delivered')
  await t.refresh(body.delivery.id, 'read')
  await t.desk.report(await t.claimed(), done({ ...pull, state: 'merged' }))
  const seen = (await t.delivery())?.pullRequest
  assert.deepEqual([seen?.unconfirmed, seen?.targetChanged], [['sam'], true])
  assert.deepEqual([seen?.target, seen?.otherBranch, seen?.unasked], [options.target, true, ['lee']])
})

test('a known target needs a current runner on refresh and cannot be inferred after a merge', async () => {
  const t = await setupDeliveries()
  const { body } = await t.deliver('send')
  await t.desk.report(await t.claimed(), done({ target: 'main' }))
  await t.refresh(body.delivery.id, 'read')
  assert.deepEqual(await t.desk.claim([], { version: '0.2.260' }), [])
  await t.desk.report(await t.claimed(), done({ state: 'merged' }))
  assert.equal((await t.delivery())?.pullRequest?.state, 'open')
  await t.refresh(body.delivery.id, 'retry')
  await t.desk.report(await t.claimed(), done({ state: 'merged', target: 'release', otherBranch: true }))
  assert.equal((await t.delivery())?.pullRequest?.otherBranch, true)
})

test('an older runner can still refresh a pull request whose target was never reported', async () => {
  const t = await setupDeliveries()
  const { body } = await t.deliver('send')
  await t.desk.report(await t.claimed(), done())
  await t.refresh(body.delivery.id, 'read')
  assert.equal((await t.desk.claim([], { version: '0.2.260' })).length, 1)
})
