import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { PullRequest } from '../../../../shared/index.ts'
import { BASE, HEAD, REPOSITORY, setupDeliveries } from './testing/deliveries.ts'

type Options = Parameters<Awaited<ReturnType<typeof setupDeliveries>>['accepted']>[2]

async function bench(options?: Options) {
  const t = await setupDeliveries()
  const an = await t.person('an@example.com')
  const studio = await t.computer(an)
  const work = await t.accepted(an, studio.machineId, options)
  const claimed = async () => {
    const [run, ...rest] = await studio.claim()
    assert.ok(run)
    assert.equal(rest.length, 0)
    return run
  }
  const delivered = async (extra: Partial<PullRequest> = {}) => {
    const { body } = await work.deliver()
    await studio.report(await claimed(), { type: 'done', text: 'Open.', pullRequest: t.pullRequest(extra) })
    return body.delivery
  }
  return { ...t, ...work, an, studio, claimed, delivered }
}

test('an accepted attempt is delivered once GitHub’s pull request comes back, from the exact commit the reviewer accepted', async () => {
  const t = await bench()
  assert.equal((await t.order()).stage, 'accepted')
  const preview = (await t.call<{ pullRequest: { title: string; body: string; branch: string } }>(t.an, 'GET', `/factory/attempts/${t.attempt.id}/pull-request`)).body.pullRequest
  const { status, body } = await t.deliver()
  assert.deepEqual([status, body.delivery.state, body.delivery.n, (await t.order()).stage], [200, 'queued', 1, 'delivering'])
  const run = await t.claimed()
  assert.deepEqual(run.work, {
    action: 'deliver', order: t.attempt.order, key: 'WO-1', attempt: 1, repository: REPOSITORY, branch: 'legan/wo-1-attempt-1', base: BASE, head: HEAD, title: preview.title, body: preview.body, pullRequest: null,
  })
  await t.studio.report(run, { type: 'done', text: 'Open.', pullRequest: t.pullRequest() })
  const delivery = await t.delivery()
  assert.deepEqual([delivery.state, delivery.pullRequest, delivery.error, (await t.order()).stage], ['delivered', t.pullRequest(), null, 'delivered'])
  assert.ok(delivery.endedAt)
})

test('the pull request names every revision and result, and nothing private', async () => {
  const t = await bench({ unproved: [{ kind: 'check', name: 'Tests', status: 'failed', reason: 'on Studio' }] })
  const { title, body } = (await t.call<{ pullRequest: { title: string; body: string } }>(t.an, 'GET', `/factory/attempts/${t.attempt.id}/pull-request`)).body.pullRequest
  assert.equal(title, 'WO-1 Add the reminder job')
  for (const part of ['Nhắc khách hàng trước hạn nộp hồ sơ.', 'The check Tests failed.', '`WO-1`, attempt 1', '`BP-1`, revision 1: Reminder job', '`REQ-1`, revision 1: Remind clients', HEAD, '**Met**', 'Tests: **Failed**']) assert.ok(body.includes(part), part)
  assert.doesNotMatch(body, /private note|secret summary|Studio|example\.com|npm test|Claude|haiku/i)
})

test('a failed delivery says why, leaves the review and the attempt alone, and a second try delivers', async () => {
  const t = await bench()
  const before = [await t.review(), await t.record(t.an, 'workAttempts', t.attempt.id)]
  await t.deliver()
  await t.studio.report(await t.claimed(), { type: 'failed', error: 'gh is signed out of GitHub on this computer.', reason: 'gh_signed_out' })
  const first = await t.delivery()
  assert.deepEqual([first.state, first.reason, first.error, first.pullRequest, (await t.order()).stage], ['failed', 'gh_signed_out', 'gh is signed out of GitHub on this computer.', null, 'delivery_failed'])
  assert.deepEqual([await t.review(), await t.record(t.an, 'workAttempts', t.attempt.id)], before)
  await t.delivered()
  const second = await t.delivery()
  assert.deepEqual([second.n, second.state, second.head, second.branch], [2, 'delivered', first.head, first.branch])
  assert.equal((await t.record(t.an, 'workDeliveries', first.id))?.data?.['state'], 'failed')
})

test('pressing Deliver twice, or again after it is delivered, starts one delivery', async () => {
  const t = await bench()
  const [one, two, three] = await Promise.all([t.deliver('same'), t.deliver('same'), t.deliver('other')])
  assert.deepEqual([two.body.delivery.id, three.body.delivery.id], [one.body.delivery.id, one.body.delivery.id])
  await t.studio.report(await t.claimed(), { type: 'done', text: 'Open.', pullRequest: t.pullRequest() })
  const again = await t.deliver('late')
  assert.deepEqual([again.body.delivery.id, again.body.delivery.state], [one.body.delivery.id, 'delivered'])
  assert.deepEqual(await t.studio.claim(), [])
})

test('only an accepted attempt with a change can be delivered, and only by its owner', async () => {
  const refused = await bench({ decision: 'changes_requested' })
  assert.deepEqual([(await refused.deliver()).status, (await refused.deliver()).body.error?.code], [409, 'not_accepted'])
  const empty = await bench({ head: BASE })
  assert.equal((await empty.deliver()).body.error?.code, 'no_changes')
  const t = await bench()
  const binh = await t.person('binh@example.com')
  for (const [method, path] of [['POST', `/factory/attempts/${t.attempt.id}/deliver`], ['GET', `/factory/attempts/${t.attempt.id}/pull-request`]] as const) {
    assert.equal((await t.call(binh, method, path, method === 'POST' ? { requestId: 'x' } : undefined)).status, 404)
  }
  assert.equal((await t.order()).stage, 'accepted')
})

test('a pull request for another repository, branch or number, or a closed one, never counts as delivered', async () => {
  const t = await bench()
  const cases: [Partial<PullRequest>, string][] = [
    [{ url: 'https://github.com/someone/else/pull/7' }, 'pull_request_refused'],
    [{ url: 'https://github.com.evil.example/kestrel/client-portal/pull/7' }, 'pull_request_refused'],
    [{ number: 8 }, 'pull_request_refused'],
    [{ branch: 'main' }, 'pull_request_refused'],
    [{ state: 'closed' }, 'pull_request_closed'],
  ]
  for (const [extra, reason] of cases) {
    await t.delivered(extra)
    const { state, reason: said, pullRequest } = await t.delivery()
    assert.deepEqual([state, said, pullRequest, (await t.order()).stage], ['failed', reason, null, 'delivery_failed'])
  }
})

test('losing the computer fails the delivery, and its late answer still counts until another one starts', async () => {
  const t = await bench()
  await t.deliver()
  const run = await t.claimed()
  await t.studio.report(run, { type: 'step', id: 's1', tool: 'Bash', label: 'Checking the repository', detail: '' })
  assert.equal((await t.order()).stage, 'delivering')
  t.platform.clock.advance(61_000)
  await t.sweep()
  await t.platform.outbox.drain()
  assert.deepEqual([(await t.delivery()).reason, (await t.order()).stage], ['machine_offline', 'delivery_failed'])
  await t.studio.report(run, { type: 'done', text: 'Open.', pullRequest: t.pullRequest() })
  assert.deepEqual([(await t.delivery()).state, (await t.order()).stage], ['delivered', 'delivered'])
})

test('a delivery the computer never started goes back to wait for it, and is not a failure', async () => {
  const t = await bench()
  await t.deliver()
  await t.claimed()
  t.platform.clock.advance(61_000)
  await t.sweep()
  await t.platform.outbox.drain()
  assert.deepEqual([(await t.delivery()).state, (await t.order()).stage], ['queued', 'delivering'])
  await t.studio.report(await t.claimed(), { type: 'done', text: 'Open.', pullRequest: t.pullRequest() })
  assert.equal((await t.order()).stage, 'delivered')
})

test('settling twice or out of order changes nothing', async () => {
  const t = await bench()
  const delivery = await t.delivered()
  const settled = await t.delivery()
  const run = await t.runOf(delivery.run)
  await t.settleDelivery(t.an.accountId, run)
  await t.settleDelivery(t.an.accountId, { ...run, state: 'lost', pullRequest: null })
  await t.settleDelivery(t.an.accountId, { ...run, state: 'failed', error: 'late', pullRequest: null })
  assert.deepEqual(await t.delivery(), settled)
})

test('checking the pull request shows what GitHub says now and never undoes the delivery', async () => {
  const t = await bench()
  const refresh = (id: string, requestId: string) => t.call<{ run: string }>(t.an, 'POST', `/factory/deliveries/${id}/refresh`, { requestId })
  const { delivery } = (await t.deliver()).body
  assert.equal((await refresh(delivery.id, 'early')).body.error?.code, 'not_delivered')
  await t.studio.report(await t.claimed(), { type: 'done', text: 'Open.', pullRequest: t.pullRequest() })
  const answers: [Record<string, unknown>, string][] = [
    [{ type: 'failed', error: 'offline', reason: 'github_unreachable' }, 'open'],
    [{ type: 'done', text: '', pullRequest: t.pullRequest({ state: 'merged', seenAt: '2027-01-11T08:00:00.000Z' }) }, 'merged'],
    [{ type: 'done', text: '', pullRequest: t.pullRequest({ state: 'open' }) }, 'merged'],
    [{ type: 'done', text: '', pullRequest: t.pullRequest({ number: 9, url: 'https://github.com/kestrel/client-portal/pull/9', state: 'closed', seenAt: '2027-01-12T08:00:00.000Z' }) }, 'merged'],
  ]
  for (const [i, [event, state]] of answers.entries()) {
    assert.equal((await refresh(delivery.id, `r${i}`)).status, 200)
    const run = await t.claimed()
    assert.equal(run.work?.action === 'deliver' && run.work.pullRequest, 7)
    await t.studio.report(run, event)
    const now = await t.delivery()
    assert.deepEqual([now.pullRequest?.state, now.state, (await t.order()).stage], [state, 'delivered', 'delivered'])
  }
  const binh = await t.person('binh@example.com')
  assert.equal((await t.call(binh, 'POST', `/factory/deliveries/${delivery.id}/refresh`, { requestId: 'x' })).status, 404)
})

test('a stopped delivery can be tried again', async () => {
  const t = await bench()
  const { delivery } = (await t.deliver()).body
  await t.stop(t.an, delivery.run)
  await t.platform.outbox.drain()
  assert.deepEqual([(await t.delivery()).reason, (await t.order()).stage], ['stopped', 'delivery_failed'])
  await t.delivered()
  assert.equal((await t.order()).stage, 'delivered')
})
