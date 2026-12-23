import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { PullRequest, WorkDelivery, WorkEvidence, WorkReview } from '../../../../shared/index.ts'
import { belongs, outcomeOf } from './deliveries.ts'
import { HEAD, REPO, evidence } from './testing/builds.ts'
import { AT, pullRequest, setupDeliveries } from './testing/deliveries.ts'

const BASE = 'a'.repeat(40)
const done = (extra: Partial<PullRequest> = {}) => [{ seq: 1, type: 'done', text: 'Open.', pullRequest: pullRequest(extra) }]

test('an accepted attempt is delivered once GitHub’s pull request comes back, from the exact commit the reviewer accepted', async () => {
  const t = await setupDeliveries()
  assert.equal((await t.order()).stage, 'accepted')
  const preview = await t.preview()
  const { status, body } = await t.deliver('d1')
  assert.deepEqual([status, body.delivery.state, body.delivery.n, (await t.order()).stage], [200, 'queued', 1, 'delivering'])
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
  assert.equal(outcomeOf({ state: 'lost', pullRequest: null, error: null, reason: null, endedAt: null }, { ...delivered, state: 'failed' }), null)
  assert.equal(outcomeOf({ state: 'running', pullRequest: null, error: null, reason: null, endedAt: null }, delivered), null)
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

test('the pull request says what was asked for in review, unless an attempt held what looks like a key', async () => {
  const body = await secondAttempt()
  assert.match(body, /## Asked for in review\n\nAfter attempt 1:\n\nprivate note\n/)
  assert.doesNotMatch(body, /secret/)
  assert.doesNotMatch(await secondAttempt({ redacted: true }), /private note|Asked for in review|secret/)
  assert.doesNotMatch(await secondAttempt({}, { redacted: true }), /private note|Asked for in review|secret/)
})
