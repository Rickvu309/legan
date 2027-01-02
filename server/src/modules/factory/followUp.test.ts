import { factoryMember, giveDeskTo } from './testing/twoPeople.ts'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { PullRequest, WorkAttempt, WorkDelivery } from '../../../../shared/index.ts'
import { LATEST_RUNNER_VERSION, type RunSpec } from '../machines/index.ts'
import { HEAD, REPO, evidence } from './testing/builds.ts'
import { startsOn } from './follow.ts'
import { pullRequest, setupDeliveries } from './testing/deliveries.ts'
import { orderIn, setupPresses } from './testing/presses.ts'

const NEXT = 'c'.repeat(40)
const LATER = 'd'.repeat(40)
const MOVED = 'e'.repeat(40)
const OPEN = 'legan/wo-1-attempt-1'
const PULLS_EVERY_MS = 60_000

type Fault = { code?: string; message?: string }
type Jobs = Array<{ ms: number; job: () => unknown }>

const faultOf = (body: object): Fault => (body as { error?: Fault }).error ?? {}

let turns = 0
const request = (): string => `follow-${++turns}`

type FollowWork = Extract<NonNullable<RunSpec['work']>, { action: 'build' | 'deliver' }>

function job(run: RunSpec, action: 'build'): Extract<FollowWork, { action: 'build' }>
function job(run: RunSpec, action: 'deliver'): Extract<FollowWork, { action: 'deliver' }>
function job(run: RunSpec, action: 'build' | 'deliver'): FollowWork {
  assert.equal(run.work?.action, action)
  if (!run.work || (run.work.action !== 'build' && run.work.action !== 'deliver')) throw new Error(action)
  return run.work
}

type Desk = Awaited<ReturnType<typeof setupDeliveries>>

const changes = (t: Desk, attempt: string, after: string | null) =>
  t.call<{ review: { id: string } }>(t.person, 'POST', `/factory/attempts/${attempt}/review`, { requestId: request(), after, decision: 'changes_requested', changesShown: true, note: 'Keep the other commits.' })

const accept = (t: Desk, attempt: string) =>
  t.call<{ review: { id: string } }>(t.person, 'POST', `/factory/attempts/${attempt}/review`, { requestId: request(), after: null, decision: 'accepted', changesShown: true, criteria: [{ id: 'c1', verdict: 'met' }] })

const deliverAttempt = (t: Desk, n: number) =>
  t.call<{ delivery: WorkDelivery }>(t.person, 'POST', `/factory/attempts/${t.id}:${n}/deliver`, { requestId: request() })

const attemptOf = async (t: Desk, n: number) => (await t.saved('workAttempts', `${t.id}:${n}`)) as WorkAttempt

const seenAt = (t: Desk): string => {
  t.platform.clock.advance(1000)
  return t.platform.clock.now().toISOString()
}

const askGitHub = async (jobs: Jobs) => {
  const due = jobs.filter(one => one.ms === PULLS_EVERY_MS)
  assert.ok(due.length)
  for (const one of due) await one.job()
}

async function deliverFirst(t: Desk) {
  await t.deliver(request())
  const run = await t.claimed()
  const work = job(run, 'deliver')
  assert.equal('onto' in work, false)
  assert.equal(work.pullRequest, null)
  await t.desk.report(run, [{ seq: 1, type: 'done', text: 'Open.', pullRequest: pullRequest({ seenAt: t.platform.clock.now().toISOString() }) }])
  assert.equal((await t.order()).stage, 'delivered')
  return t
}

const opened = async () => deliverFirst(await setupDeliveries())

async function builtOnPull(t: Desk) {
  const asked = await changes(t, t.attemptId, 'review-1')
  assert.equal(asked.status, 200, faultOf(asked.body).message)
  assert.equal((await t.order()).stage, 'changes_requested')
  const pressed = await t.press(request())
  assert.equal(pressed.status, 200, faultOf(pressed.body).message)
  const run = await t.claimed()
  const work = job(run, 'build')
  assert.deepEqual(work, {
    action: 'build', order: t.id, key: 'WO-1', attempt: 2, title: 'Keep the other commits.', repository: REPO, branch: work.branch, onto: { number: 7, head: HEAD }, account: t.desk.account, proxy: work.proxy,
  })
  assert.equal('from' in work, false)
  assert.equal('code' in work, false)
  assert.match(run.prompt, /pull request #7/)
  assert.match(run.prompt, /other people/)
  const patch = await t.desk.upload(run, 'change.patch', 'diff --git a/src/remind.ts b/src/remind.ts\n')
  assert.equal(await t.desk.report(run, [{ seq: 1, type: 'done', text: 'Built.', evidence: evidence({ branch: work.branch, head: NEXT, patch }) }]), 200)
  const stored = await attemptOf(t, 2)
  assert.equal(stored.builtOn, null)
  assert.deepEqual(stored.onto, { number: 7, head: HEAD })
  return { t, branch: work.branch }
}

async function acceptedFollow(t: Desk) {
  const built = await builtOnPull(t)
  const accepted = await accept(built.t, `${built.t.id}:2`)
  assert.equal(accepted.status, 200, faultOf(accepted.body).message)
  return { ...built, review: accepted.body.review.id }
}

const push = (t: Desk, extra: Partial<PullRequest> = {}) => pullRequest({ branch: OPEN, head: LATER, pushed: LATER, seenAt: seenAt(t), ...extra })

const watched = async () => {
  const jobs: Jobs = []
  const t = await deliverFirst(await setupDeliveries({ platform: { every: (ms, tick) => void jobs.push({ ms, job: tick }) } }))
  return { ...(await acceptedFollow(t)), jobs }
}

for (const when of ['during the update', 'before Update pull request']) test(`a pull request closed ${when} closes the work order, so it can be built again`, async () => {
  const { t } = await acceptedFollow(await opened())
  const first = (await t.order()).latestDelivery!
  if (when === 'during the update') {
    assert.equal((await deliverAttempt(t, 2)).status, 200)
    await t.desk.report(await t.claimed(), [{ seq: 1, type: 'failed', reason: 'pull_request_closed', error: 'Closed.' }])
  }
  const answered = async (state: PullRequest['state']) => t.desk.report(await t.claimed(), [{ seq: 1, type: 'done', text: 'Checked.', pullRequest: pullRequest({ state, seenAt: seenAt(t) }) }])
  const checked = async (state: PullRequest['state']) => {
    assert.equal((await t.refresh((await t.order()).latestDelivery ?? first, request())).status, 200)
    await answered(state)
  }
  await (when === 'during the update' ? answered : checked)('closed')
  assert.equal((await t.order()).stage, 'closed')
  await checked('open')
  assert.equal((await t.order()).stage, when === 'during the update' ? 'delivery_failed' : 'accepted')
  await checked('closed')
  const pressed = await t.press(request())
  assert.equal(pressed.status, 200, faultOf(pressed.body).message)
  assert.equal(job(await t.claimed(), 'build').onto, undefined)
})

test('a follow-up uses the pull request target', async () => {
  const t = await setupDeliveries()
  await t.deliverAs(request(), { target: 'release', otherBranch: true })
  assert.equal((await changes(t, t.attemptId, 'review-1')).status, 200)
  assert.equal((await t.press(request())).status, 200)
  const run = await t.claimed()
  assert.deepEqual(job(run, 'build').onto, { number: 7, head: HEAD, target: 'release' })
  assert.equal((await attemptOf(t, 2)).onto?.target, 'release')
})

test('a delivered pull request is updated in place, and the next build keeps other people’s commits', async () => {
  const { t, branch } = await acceptedFollow(await opened())
  const sent = await deliverAttempt(t, 2)
  assert.equal(sent.status, 200, faultOf(sent.body).message)
  const run = await t.claimed()
  const work = job(run, 'deliver')
  assert.deepEqual(work.onto, { number: 7, head: HEAD })
  assert.equal(work.pullRequest, null)
  assert.equal(work.head, NEXT)
  assert.equal(work.branch, branch)
  assert.equal(work.attempt, 2)
  await t.desk.report(run, [{ seq: 1, type: 'done', text: 'Updated.', pullRequest: push(t) }])
  const delivery = await t.delivery()
  assert.equal(delivery?.state, 'delivered')
  assert.equal(delivery?.branch, branch)
  assert.deepEqual([delivery?.pullRequest?.number, delivery?.pullRequest?.branch, delivery?.pullRequest?.head, delivery?.pullRequest?.pushed], [7, OPEN, LATER, LATER])
  assert.notEqual(delivery?.branch, delivery?.pullRequest?.branch)
  assert.equal((await t.order()).stage, 'delivered')
  assert.deepEqual((await attemptOf(t, 2)).onto, { number: 7, head: HEAD })
})

test('a follow-up delivery pushes the commit the attempt stored after the pull request gained a newer head', async () => {
  const { t, branch } = await builtOnPull(await opened())
  const current = await t.delivery()
  const id = (await t.order()).latestDelivery
  const pull = current?.pullRequest
  assert.ok(current && pull && id)
  await t.inTx(tx => t.orders.record(tx, t.person.accountId, { delivery: { ...current, id, pullRequest: { ...pull, head: MOVED } } }))
  const accepted = await accept(t, `${t.id}:2`)
  assert.equal(accepted.status, 200, faultOf(accepted.body).message)
  const sent = await deliverAttempt(t, 2)
  assert.equal(sent.status, 200, faultOf(sent.body).message)
  const work = job(await t.claimed(), 'deliver')
  assert.deepEqual(work.onto, { number: 7, head: HEAD })
  assert.notEqual(work.onto?.head, MOVED)
  assert.equal(work.pullRequest, null)
  assert.equal(work.head, NEXT)
  assert.equal(work.branch, branch)
})

test('a second follow-up builds on the commits the first update pushed', async () => {
  const { t, review } = await acceptedFollow(await opened())
  const sent = await deliverAttempt(t, 2)
  assert.equal(sent.status, 200, faultOf(sent.body).message)
  await t.desk.report(await t.claimed(), [{ seq: 1, type: 'done', text: 'Updated.', pullRequest: push(t) }])
  const asked = await changes(t, `${t.id}:2`, review)
  assert.equal(asked.status, 200, faultOf(asked.body).message)
  assert.doesNotMatch(faultOf(asked.body).message ?? '', /commits you did not accept/)
  const pressed = await t.press(request())
  assert.equal(pressed.status, 200, faultOf(pressed.body).message)
  const work = job(await t.claimed(), 'build')
  assert.deepEqual(work.onto, { number: 7, head: LATER })
  assert.equal('from' in work, false)
  assert.equal('code' in work, false)
  assert.deepEqual((await attemptOf(t, 3)).onto, { number: 7, head: LATER })
  assert.deepEqual((await attemptOf(t, 2)).onto, { number: 7, head: HEAD })
})

test('a merge while changes are asked for releases the order that waits, and this one is not built on', async () => {
  const s = await setupPresses()
  const { clock } = s.platform
  await s.deliverAs('delivered', { seenAt: clock.now().toISOString() })
  const asked = await s.post<{ review: { id: string } }>(`/factory/attempts/${s.id}:1/review`, { after: 'review-1', decision: 'changes_requested', changesShown: true, note: 'One more.' })
  assert.equal(asked.status, 200, faultOf(asked.body).message)
  assert.equal(await s.stage(s.id), 'changes_requested')
  const waits = await s.add([s.id])
  assert.deepEqual((await s.pressAll([waits])).body.press.waiting, [waits])
  clock.advance(5 * 60_000)
  await s.desk.claim()
  await s.askGitHub()
  const [check] = await s.desk.claim()
  assert.ok(check?.work?.action === 'deliver' && check.work.quiet)
  await s.settle(s.desk.report(check, [{ seq: 1, type: 'done', text: '', pullRequest: pullRequest({ state: 'merged', seenAt: clock.now().toISOString() }) }]))
  const order = await s.order()
  const pull = (await s.saved('workDeliveries', order.latestDelivery ?? '')) as WorkDelivery | undefined
  assert.deepEqual([order.stage, pull?.pullRequest?.state, await s.stage(waits), await s.why(waits)], ['delivered', 'merged', 'queued', null])
  assert.deepEqual((await s.desk.claim()).map(orderIn), [waits])
  const again = await s.press(request())
  assert.deepEqual([again.status, faultOf(again.body).code], [409, 'work_order_delivered'])
  assert.match(faultOf(again.body).message ?? '', /already delivered/)
})

test('an old runner is not asked to update the pull request', async () => {
  const t = await opened()
  assert.equal((await changes(t, t.attemptId, 'review-1')).status, 200)
  await t.desk.claim([], { version: '0.2.250' })
  const early = await t.press(request())
  assert.deepEqual([early.status, faultOf(early.body).code], [409, 'runner_outdated'])
  assert.match(faultOf(early.body).message ?? '', /too old to update this pull request/)
  assert.match(faultOf(early.body).message ?? '', /updates itself when it is idle/)
  await t.desk.claim([], { version: '9.0.0' })
  assert.equal((await t.press(request())).status, 200)
  const run = await t.claimed()
  const work = job(run, 'build')
  const patch = await t.desk.upload(run, 'change.patch', 'diff --git a/src/remind.ts b/src/remind.ts\n')
  assert.equal(await t.desk.report(run, [{ seq: 1, type: 'done', text: 'Built.', evidence: evidence({ branch: work.branch, head: NEXT, patch }) }]), 200)
  const accepted = await accept(t, `${t.id}:2`)
  assert.equal(accepted.status, 200, faultOf(accepted.body).message)
  await t.desk.claim([], { version: '0.2.250' })
  const sent = await deliverAttempt(t, 2)
  assert.deepEqual([sent.status, faultOf(sent.body).code], [409, 'runner_outdated'])
  assert.match(faultOf(sent.body).message ?? '', /too old to update this pull request/)
  assert.match(faultOf(sent.body).message ?? '', /updates itself when it is idle/)
})

test('a check after a follow-up asks about the pushed commit, and an unchanged answer writes nothing', async () => {
  const { t, jobs } = await watched()
  const sent = await deliverAttempt(t, 2)
  assert.equal(sent.status, 200, faultOf(sent.body).message)
  await t.desk.report(await t.claimed(), [{ seq: 1, type: 'done', text: 'Updated.', pullRequest: push(t) }])
  const delivery = await t.delivery()
  const known = delivery?.pullRequest
  assert.ok(delivery && known?.pushed)
  t.platform.clock.advance(30 * 60_000)
  await t.desk.claim()
  await askGitHub(jobs)
  const run = await t.claimed()
  const work = job(run, 'deliver')
  assert.equal(work.quiet, true)
  assert.equal(work.head, known.pushed)
  assert.notEqual(work.head, delivery.head)
  assert.equal(work.pullRequest, 7)
  assert.equal('onto' in work, false)
  const before = (await t.order()).updatedAt
  const { pushed: _pushed, ...rest } = known
  const at = seenAt(t)
  await t.desk.report(run, [{ seq: 1, type: 'done', text: '', pullRequest: { ...rest, seenAt: at } }])
  const now = await t.delivery()
  const seen = (await t.platform.db.query<{ seen_at: Date | null }>('select seen_at from factory_pulls where account_id = $1 and order_id = $2', [t.person.accountId, t.id])).rows[0]?.seen_at
  assert.equal(seen?.toISOString(), at)
  assert.equal((await t.order()).updatedAt, before)
  assert.equal(now?.pullRequest?.pushed, known.pushed)
  assert.equal(now?.pullRequest?.head, known.head)
  assert.notEqual(now?.pullRequest?.lost, true)
  const asked = await changes(t, `${t.id}:2`, (await attemptOf(t, 2)).review)
  assert.equal(asked.status, 200, faultOf(asked.body).message)
  assert.doesNotMatch(faultOf(asked.body).message ?? '', /commits you did not accept/)
})

test('a follow-up that reports a different pull request is refused and the open one stays', async () => {
  const { t } = await acceptedFollow(await opened())
  assert.equal((await deliverAttempt(t, 2)).status, 200)
  await t.desk.report(await t.claimed(), [{ seq: 1, type: 'done', text: '', pullRequest: pullRequest({ number: 99, url: 'https://github.com/Kestrel/client-portal/pull/99', head: LATER, pushed: LATER, seenAt: seenAt(t) }) }])
  const delivery = await t.delivery()
  assert.deepEqual([delivery?.state, delivery?.reason, delivery?.pullRequest?.number, delivery?.pullRequest?.state], ['failed', 'pull_request_refused', 7, 'open'])
})

test('a delivery that is not a follow-up still carries no onto, and a check uses its own commit', async () => {
  const t = await opened()
  const delivery = await t.delivery()
  assert.ok(delivery?.pullRequest)
  assert.equal(delivery.pullRequest.pushed, undefined)
  const refreshed = await t.refresh(delivery.id, request())
  assert.equal(refreshed.status, 200, faultOf(refreshed.body).message)
  const run = await t.claimed()
  const work = job(run, 'deliver')
  assert.equal(work.head, HEAD)
  assert.equal(work.head, delivery.head)
  assert.equal(work.pullRequest, 7)
  assert.equal('onto' in work, false)
  await t.desk.report(run, [{ seq: 1, type: 'done', text: '', pullRequest: pullRequest({ seenAt: seenAt(t) }) }])
  const now = await t.delivery()
  assert.equal(now?.state, 'delivered')
  assert.equal(now?.pullRequest?.head, HEAD)
  assert.equal(now?.pullRequest?.pushed, undefined)
  assert.notEqual(now?.pullRequest?.lost, true)
})

test('a follow-up delivery that finds new commits asks for a build again once they have been read', async () => {
  const { t } = await acceptedFollow(await opened())
  assert.equal((await deliverAttempt(t, 2)).status, 200)
  await t.desk.report(await t.claimed(), [{ seq: 1, type: 'failed', error: 'The pull request moved.', reason: 'pull_request_moved' }])
  const failed = await t.delivery()
  assert.equal(failed?.state, 'failed')
  assert.equal(failed?.reason, 'pull_request_moved')
  assert.equal(failed?.pullRequest?.number, 7)
  assert.equal(failed?.pullRequest?.state, 'open')
  assert.equal(failed?.head, NEXT)
  const check = await t.claimed()
  const looking = job(check, 'deliver')
  assert.equal(looking.quiet, true)
  assert.equal(looking.pullRequest, 7)
  assert.equal(looking.head, HEAD)
  assert.notEqual(looking.head, failed?.head)
  assert.equal('onto' in looking, false)
  const again = await t.press(request())
  assert.deepEqual([again.status, faultOf(again.body).code], [409, 'pull_request_moved'])
  assert.match(faultOf(again.body).message ?? '', /reading them/)
  await t.desk.report(check, [{ seq: 1, type: 'done', text: '', pullRequest: pullRequest({ branch: OPEN, head: MOVED, seenAt: seenAt(t) }) }])
  const pressed = await t.press(request())
  assert.equal(pressed.status, 200, faultOf(pressed.body).message)
  const next = job(await t.claimed(), 'build')
  assert.deepEqual(next.onto, { number: 7, head: MOVED })
  assert.equal('from' in next, false)
  assert.equal('code' in next, false)
})

for (const [state, stage] of [['merged', 'delivered'], ['closed', 'failed']] as const) test(`a follow-up build that finds its pull request ${state} has it read, and the work order says so`, async () => {
  const t = await opened()
  assert.equal((await changes(t, t.attemptId, 'review-1')).status, 200)
  assert.equal((await t.press(request())).status, 200)
  await t.desk.report(await t.claimed(), [{ seq: 1, type: 'failed', error: `Pull request #7 is ${state}, so Legan left it alone.`, reason: 'pull_request_closed' }])
  const check = await t.claimed()
  assert.equal(job(check, 'deliver').pullRequest, 7)
  assert.equal(job(check, 'deliver').quiet, true)
  await t.desk.report(check, [{ seq: 1, type: 'done', text: '', pullRequest: pullRequest({ state, seenAt: seenAt(t) }) }])
  assert.equal((await t.delivery())?.pullRequest?.state, state)
  assert.equal((await attemptOf(t, 2)).reason, 'pull_request_closed')
  assert.equal((await t.order()).stage, stage)
  const pressed = await t.press(request())
  if (state === 'merged') {
    assert.deepEqual([pressed.status, faultOf(pressed.body).code], [409, 'work_order_delivered'])
    return
  }
  assert.equal(pressed.status, 200, faultOf(pressed.body).message)
  assert.equal('onto' in job(await t.claimed(), 'build'), false)
})

test('a follow-up build that finds new commits asks for a build again once they have been read', async () => {
  const t = await opened()
  assert.equal((await changes(t, t.attemptId, 'review-1')).status, 200)
  assert.equal((await t.press(request())).status, 200)
  const run = await t.claimed()
  assert.deepEqual(job(run, 'build').onto, { number: 7, head: HEAD })
  await t.desk.report(run, [{ seq: 1, type: 'failed', error: 'The pull request moved.', reason: 'pull_request_moved' }])
  const check = await t.claimed()
  const looking = job(check, 'deliver')
  assert.equal(looking.quiet, true)
  assert.equal(looking.head, HEAD)
  assert.equal(looking.pullRequest, 7)
  assert.equal('onto' in looking, false)
  const again = await t.press(request())
  assert.deepEqual([again.status, faultOf(again.body).code], [409, 'pull_request_moved'])
  assert.match(faultOf(again.body).message ?? '', /reading them/)
  await t.desk.report(check, [{ seq: 1, type: 'done', text: '', pullRequest: pullRequest({ head: MOVED, seenAt: seenAt(t) }) }])
  const pressed = await t.press(request())
  assert.equal(pressed.status, 200, faultOf(pressed.body).message)
  const next = job(await t.claimed(), 'build')
  assert.deepEqual(next.onto, { number: 7, head: MOVED })
  assert.equal('from' in next, false)
  assert.equal('code' in next, false)
})

const THIRD = 'f'.repeat(40)

const finish = async (t: Desk, run: Awaited<ReturnType<Desk['claimed']>>, head: string) => {
  const work = job(run, 'build')
  const patch = await t.desk.upload(run, 'change.patch', 'diff --git a/src/remind.ts b/src/remind.ts\n')
  assert.equal(await t.desk.report(run, [{ seq: 1, type: 'done', text: 'Built on it.', evidence: evidence({ branch: work.branch, head, patch }) }]), 200)
}

test('a follow-up that was sent back is the start of the next build, which is delivered as one commit on the same pull request', async () => {
  const { t } = await builtOnPull(await opened())
  assert.equal((await changes(t, `${t.id}:2`, null)).status, 200)
  const pressed = await t.press(request())
  assert.equal(pressed.status, 200, faultOf(pressed.body).message)
  const run = await t.claimed()
  const work = job(run, 'build')
  assert.equal(work.attempt, 3)
  assert.equal(work.from, NEXT)
  assert.deepEqual(work.onto, { number: 7, head: HEAD })
  assert.match(run.prompt, /already holds the changes of attempt 2/)
  assert.match(run.prompt, /This folder has changes by other people from pull request #7\. Keep them\./)
  assert.match(work.code?.prompt ?? '', /Keep those changes. The changes of attempt 2 are not in this folder/)
  assert.doesNotMatch(work.code?.prompt ?? '', /changes by other people from pull request/)
  assert.deepEqual((await attemptOf(t, 3)).onto, { number: 7, head: HEAD })
  assert.deepEqual((await attemptOf(t, 3)).builtOn, { attempt: 2, how: 'commit' })
  await finish(t, run, THIRD)
  assert.equal((await accept(t, `${t.id}:3`)).status, 200)
  assert.equal((await deliverAttempt(t, 3)).status, 200)
  const updating = await t.claimed()
  const delivery = job(updating, 'deliver')
  assert.deepEqual(delivery.onto, { number: 7, head: HEAD })
  assert.equal(delivery.pullRequest, null)
  assert.equal(delivery.head, THIRD)
  await t.desk.report(updating, [{ seq: 1, type: 'done', text: 'Updated.', pullRequest: push(t) }])
  const done = await t.delivery()
  assert.deepEqual([done?.state, done?.attempt, done?.pullRequest?.number, (await t.order()).stage], ['delivered', `${t.id}:3`, 7, 'delivered'])
})

test('a follow-up that was sent back is fetched from the computer that holds it', async () => {
  const t = await opened()
  await builtOnPull(t)
  const laptop = await t.computer(t.person, 'Laptop')
  assert.equal((await changes(t, `${t.id}:2`, null)).status, 200)
  const pressed = await t.press(request(), { machine: laptop.machineId, account: laptop.account })
  assert.equal(pressed.status, 200, faultOf(pressed.body).message)
  const [run] = await laptop.claim()
  assert.ok(run)
  const work = job(run, 'build')
  assert.equal(work.from, null)
  assert.deepEqual(work.onto, { number: 7, head: HEAD })
  assert.equal(work.code?.other, true)
  assert.match(run.prompt, /Keep those changes. The changes of attempt 2 are not in this folder/)
  assert.doesNotMatch(run.prompt, /other people from pull request/)
  assert.match(work.code?.prompt ?? '', /already holds the changes of attempt 2/)
  assert.match(work.code?.prompt ?? '', /This folder has changes by other people from pull request #7\. Keep them\./)
  assert.deepEqual((await attemptOf(t, 3)).onto, { number: 7, head: HEAD })
  await laptop.report(run, [{ seq: 1, type: 'code', how: 'summary', why: 'proxy_off' }, { seq: 2, type: 'failed', error: 'Interrupted.' }])
  assert.deepEqual((await attemptOf(t, 3)).builtOn, { attempt: 2, how: 'summary', computer: 'Desk', why: 'proxy_off' })
  assert.equal((await t.press(request())).status, 200)
  const retry = job(await t.claimed(), 'build')
  assert.deepEqual(retry.onto, { number: 7, head: HEAD })
  assert.equal(retry.from, NEXT)
  assert.match(retry.code?.prompt ?? '', /changes of attempt 2 are not in this folder/)
})

test('a follow-up whose code can’t be reached is built on the pull request, and the prompt says those changes are missing', async () => {
  const { t } = await builtOnPull(await opened())
  const second = await attemptOf(t, 2)
  assert.ok(second.evidence)
  second.evidence.head = null
  await t.inTx(tx => t.orders.record(tx, t.person.accountId, { attempt: second }))
  assert.equal((await changes(t, `${t.id}:2`, null)).status, 200)
  const pressed = await t.press(request())
  assert.equal(pressed.status, 200, faultOf(pressed.body).message)
  const run = await t.claimed()
  const work = job(run, 'build')
  assert.deepEqual(work.onto, { number: 7, head: HEAD })
  assert.equal(work.from, undefined)
  assert.equal(work.code, undefined)
  assert.match(run.prompt, /The changes of attempt 2 are not in this folder\./)
})

test('a follow-up whose pull request moved is built on the new head, and the prompt says the earlier changes are missing', async () => {
  const { t } = await builtOnPull(await opened())
  const current = await t.delivery()
  const id = (await t.order()).latestDelivery
  const pull = current?.pullRequest
  assert.ok(current && pull && id)
  await t.inTx(tx => t.orders.record(tx, t.person.accountId, { delivery: { ...current, id, pullRequest: { ...pull, head: MOVED } } }))
  assert.equal((await changes(t, `${t.id}:2`, null)).status, 200)
  const pressed = await t.press(request())
  assert.equal(pressed.status, 200, faultOf(pressed.body).message)
  const run = await t.claimed()
  const work = job(run, 'build')
  assert.deepEqual(work.onto, { number: 7, head: MOVED })
  assert.equal(work.from, undefined)
  assert.match(run.prompt, /The changes of attempt 2 are not in this folder\./)
})

test('starting fresh still builds on the pull request and does not say an earlier attempt is missing', async () => {
  const { t } = await builtOnPull(await opened())
  assert.equal((await changes(t, `${t.id}:2`, null)).status, 200)
  const pressed = await t.press(request(), { from: 'default_branch' })
  assert.equal(pressed.status, 200, faultOf(pressed.body).message)
  const run = await t.claimed()
  const work = job(run, 'build')
  assert.deepEqual(work.onto, { number: 7, head: HEAD })
  assert.equal(work.from, undefined)
  assert.doesNotMatch(run.prompt, /not in this folder/)
  assert.deepEqual((await attemptOf(t, 3)).onto, { number: 7, head: HEAD })
})

test('a merge while a build is running keeps that stage, and the order is delivered when the build ends', async () => {
  const t = await opened()
  assert.equal((await changes(t, t.attemptId, 'review-1')).status, 200)
  assert.equal((await t.press(request())).status, 200)
  assert.equal((await t.order()).stage, 'queued')
  const current = await t.delivery()
  const id = (await t.order()).latestDelivery
  const pull = current?.pullRequest
  assert.ok(current && pull && id)
  await t.inTx(tx => t.orders.record(tx, t.person.accountId, { delivery: { ...current, id, pullRequest: { ...pull, state: 'merged' } } }))
  assert.equal((await t.order()).stage, 'queued')
  await t.desk.report(await t.claimed(), [{ seq: 1, type: 'failed', error: 'It stopped.', reason: 'stopped' }])
  assert.equal((await t.order()).stage, 'delivered')
})

test('a failed follow-up whose pull request is merged is delivered', async () => {
  const { t } = await acceptedFollow(await opened())
  assert.equal((await deliverAttempt(t, 2)).status, 200)
  await t.desk.report(await t.claimed(), [{ seq: 1, type: 'failed', error: 'GitHub refused the push.', reason: 'push_refused' }])
  assert.equal((await t.order()).stage, 'delivery_failed')
  const current = await t.delivery()
  const id = (await t.order()).latestDelivery
  const pull = current?.pullRequest
  assert.ok(current && pull && id)
  assert.equal(pull.state, 'open')
  await t.inTx(tx => t.orders.record(tx, t.person.accountId, { delivery: { ...current, id, pullRequest: { ...pull, state: 'merged' } } }))
  assert.equal((await t.order()).stage, 'delivered')
})

test('a follow-up delivery that finds the pull request closed reads it again, and a merge delivers the work order', async () => {
  const { t } = await acceptedFollow(await opened())
  assert.equal((await deliverAttempt(t, 2)).status, 200)
  await t.desk.report(await t.claimed(), [{ seq: 1, type: 'failed', error: 'Pull request #7 is merged, so Legan left it alone.', reason: 'pull_request_closed' }])
  const failed = await t.delivery()
  assert.deepEqual([failed?.state, failed?.reason, failed?.pullRequest?.state], ['failed', 'pull_request_closed', 'open'])
  const check = await t.claimed()
  const looking = job(check, 'deliver')
  assert.equal(looking.quiet, true)
  assert.equal(looking.pullRequest, 7)
  assert.equal(looking.head, HEAD)
  await t.desk.report(check, [{ seq: 1, type: 'done', text: '', pullRequest: pullRequest({ state: 'merged', seenAt: seenAt(t) }) }])
  assert.equal((await t.delivery())?.pullRequest?.state, 'merged')
  assert.equal((await t.order()).stage, 'delivered')
})

test('a look that finds the same commit lets the next build go on', async () => {
  const t = await opened()
  assert.equal((await changes(t, t.attemptId, 'review-1')).status, 200)
  assert.equal((await t.press(request())).status, 200)
  const run = await t.claimed()
  await t.desk.report(run, [{ seq: 1, type: 'failed', error: 'The pull request moved.', reason: 'pull_request_moved' }])
  const check = await t.claimed()
  await t.desk.report(check, [{ seq: 1, type: 'done', text: '', pullRequest: pullRequest({ seenAt: seenAt(t) }) }])
  const pressed = await t.press(request())
  assert.equal(pressed.status, 200, faultOf(pressed.body).message)
  const next = job(await t.claimed(), 'build')
  assert.deepEqual(next.onto, { number: 7, head: HEAD })
  assert.equal(next.from, undefined)
})

test('a look that fails lets the next build go on, and Check GitHub can be chosen', async () => {
  const t = await opened()
  assert.equal((await changes(t, t.attemptId, 'review-1')).status, 200)
  assert.equal((await t.press(request())).status, 200)
  const run = await t.claimed()
  await t.desk.report(run, [{ seq: 1, type: 'failed', error: 'The pull request moved.', reason: 'pull_request_moved' }])
  await t.desk.report(await t.claimed(), [{ seq: 1, type: 'failed', error: 'GitHub is down.', reason: 'github_unreachable' }])
  const delivery = await t.delivery()
  assert.ok(delivery)
  const refreshed = await t.refresh(delivery.id, request())
  assert.equal(refreshed.status, 200, faultOf(refreshed.body).message)
  await t.desk.report(await t.claimed(), [{ seq: 1, type: 'failed', error: 'GitHub is down.', reason: 'github_unreachable' }])
  const pressed = await t.press(request())
  assert.equal(pressed.status, 200, faultOf(pressed.body).message)
  assert.deepEqual(job(await t.claimed(), 'build').onto, { number: 7, head: HEAD })
})

test('a runner older than 0.2.255 is not asked to update the pull request, and 0.2.255 is', async () => {
  const t = await opened()
  assert.equal((await changes(t, t.attemptId, 'review-1')).status, 200)
  await t.desk.claim([], { version: '0.2.254' })
  const early = await t.press(request())
  assert.deepEqual([early.status, faultOf(early.body).code], [409, 'runner_outdated'])
  await t.desk.claim([], { version: '0.2.255' })
  assert.equal((await t.press(request())).status, 200)
})

test('a first delivery whose branch moved is not read as a pull request that gained commits', async () => {
  const t = await setupDeliveries()
  await t.deliver(request())
  await t.desk.report(await t.claimed(), [{ seq: 1, type: 'failed', error: 'The branch moved.', reason: 'branch_moved' }])
  const failed = await t.delivery()
  assert.deepEqual([failed?.state, failed?.reason, failed?.pullRequest], ['failed', 'branch_moved', null])
  const pressed = await t.press(request())
  assert.equal(pressed.status, 200, faultOf(pressed.body).message)
  assert.equal('onto' in job(await t.claimed(), 'build'), false)
})

test('an older computer starts from the pull request and records the missing attempt', async () => {
  const { t } = await builtOnPull(await opened())
  await changes(t, `${t.id}:2`, null)
  await t.desk.claim([], { version: '0.2.257' })
  assert.equal((await t.press(request())).status, 200)
  const run = await t.claimed()
  const work = job(run, 'build')
  assert.deepEqual(work.onto, { number: 7, head: HEAD })
  assert.equal(work.code, undefined)
  assert.equal(work.from, undefined)
  assert.match(run.prompt, /Keep those changes. The changes of attempt 2 are not in this folder/)
  assert.deepEqual((await attemptOf(t, 3)).builtOn, { attempt: 2, how: 'summary' })
})

for (const action of ['build', 'carry', 'deliver']) test(`a downgrade holds a queued follow-up ${action} until the runner can handle it`, async () => {
  const t = await opened()
  if (action === 'deliver') {
    await acceptedFollow(t)
    await deliverAttempt(t, 2)
  } else {
    if (action === 'carry') await builtOnPull(t)
    await changes(t, action === 'carry' ? `${t.id}:2` : t.attemptId, action === 'carry' ? null : 'review-1')
    await t.press(request())
  }
  assert.deepEqual((await t.desk.claim([], { version: action === 'carry' ? '0.2.259' : '0.2.254' })).length, 0)
  await t.runs.sweep()
  const id = action === 'deliver' ? (await t.delivery())?.run : (await attemptOf(t, action === 'carry' ? 3 : 2)).run
  assert.match((await t.runs.get(t.person.accountId, id as RunSpec['id']))?.queuedReason ?? '', /too old to update this pull request/)
  assert.equal((await t.desk.claim([], { version: '0.2.260' })).length, 1)
})

for (const change of ['same', 'moved', 'older']) test(`continuing unfinished work on a pull request when the starting point is ${change}`, async () => {
  const t = await opened()
  await changes(t, t.attemptId, 'review-1')
  await t.press(request())
  const run = await t.claimed()
  await t.desk.report(run, [{ seq: 1, type: 'failed', error: 'Stopped.' }])
  const second = await attemptOf(t, 2)
  const until = new Date(t.platform.clock.now().getTime() + 60_000).toISOString()
  await t.inTx(tx => t.orders.record(tx, t.person.accountId, { attempt: { ...second, unfinished: { commit: NEXT, until } } }))
  if (change === 'moved') {
    const delivery = await t.delivery()
    const id = (await t.order()).latestDelivery
    assert.ok(delivery?.pullRequest && id)
    await t.inTx(tx => t.orders.record(tx, t.person.accountId, { delivery: { ...delivery, id, pullRequest: push(t, { head: MOVED }) } }))
  }
  if (change === 'older') await t.desk.claim([], { version: '0.2.257' })
  const pressed = await t.press(request(), { from: 'unfinished' })
  if (change !== 'same') {
    assert.equal(pressed.status, 409)
    assert.equal((await t.order()).attempts, 2)
    return
  }
  assert.equal(pressed.status, 200)
  const next = await t.claimed()
  const work = job(next, 'build')
  assert.deepEqual(work.onto, { number: 7, head: HEAD })
  assert.equal(work.code?.unfinished, true)
  assert.equal(work.code?.commit, NEXT)
  assert.match(work.code?.prompt ?? '', /unfinished changes of attempt 2/)
  assert.match(work.code?.prompt ?? '', /pull request #7/)
  assert.match(next.prompt, /changes of attempt 2 are not in this folder/)
})

for (const version of ['0.2.257', '0.2.260', '0.2.268', LATEST_RUNNER_VERSION]) test(`moving a running follow-up to ${version} keeps unfinished files or refuses before stopping`, async () => {
  const resolve = version === '0.2.268' || version === LATEST_RUNNER_VERSION
  const t = await setupDeliveries()
  await t.deliverAs(request(), resolve ? { merge: 'conflicts' } : {})
  const laptop = await t.computer(t.person, 'Laptop')
  await laptop.claim([], { version })
  if (!resolve) await changes(t, t.attemptId, 'review-1')
  await t.press(request(), resolve ? { resolve } : {})
  const [run] = await t.desk.claim([], { proxy: { address: '100.64.0.9:47810', name: null } })
  assert.ok(run)
  await t.desk.report(run, [{ seq: 1, type: 'started', sessionId: 'agent-1' }])
  const move = await t.call(t.person, 'POST', `/factory/attempts/${t.id}:2/move`, { requestId: request(), pick: { source: `${laptop.account}/1`, machine: laptop.machineId, model: 'haiku' } })
  if (version === '0.2.257' || version === '0.2.268') {
    assert.equal(move.status, 409)
    assert.equal((await attemptOf(t, 2)).state, 'running')
    return
  }
  assert.equal(move.status, 200, JSON.stringify(move.body))
  await t.desk.report(run, [{ seq: 2, type: 'stopped' }])
  const saved = await t.request(`/api/runner/runs/${run.id}/unfinished`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${t.desk.token}` }, body: JSON.stringify({ leaseToken: run.leaseToken, commit: NEXT }) })
  assert.equal(saved.status, 200)
  await t.platform.outbox.drain()
  const [next] = await laptop.claim()
  assert.ok(next)
  const work = job(next, 'build')
  assert.deepEqual(work.onto, { number: 7, head: HEAD, ...(resolve && { resolve }) })
  assert.equal(work.code?.commit, NEXT)
  assert.equal(work.code?.unfinished, true)
  assert.equal(work.code?.other, true)
})

test('a failed first follow-up still knows the accepted commit when someone replaces it on GitHub', async () => {
  const { t } = await acceptedFollow(await opened())
  assert.equal((await deliverAttempt(t, 2)).status, 200)
  await t.desk.report(await t.claimed(), [{ seq: 1, type: 'failed', error: 'GitHub refused the push.', reason: 'push_refused' }])
  const look = async (extra: Partial<PullRequest>) => {
    const id = (await t.order()).latestDelivery
    assert.ok(id)
    assert.equal((await t.refresh(id, request())).status, 200)
    const run = await t.claimed()
    const { head } = job(run, 'deliver')
    await t.desk.report(run, [{ seq: 1, type: 'done', text: '', pullRequest: pullRequest({ seenAt: seenAt(t), ...extra }) }])
    return head
  }
  assert.equal(await look({ head: MOVED, lost: true }), HEAD)
  const replaced = (await t.delivery())?.pullRequest
  assert.deepEqual([replaced?.head, replaced?.lost, replaced?.pushed], [MOVED, true, HEAD])
  assert.equal(await look({ head: MOVED, lost: true }), HEAD)
})

for (const carries of [false, true]) test(`moving a follow-up that waits ${carries ? 'takes the earlier code along' : 'starts from the pull request'} on the new computer`, async () => {
  const t = await opened()
  const laptop = await t.computer(t.person, 'Laptop')
  await laptop.claim([], { version: '0.2.260' })
  await t.desk.claim([], { proxy: { address: '100.64.0.9:47810', name: null } })
  if (carries) {
    await builtOnPull(t)
    assert.equal((await changes(t, `${t.id}:2`, null)).status, 200)
  } else assert.equal((await changes(t, t.attemptId, 'review-1')).status, 200)
  const n = carries ? 3 : 2
  const pressed = await t.press(request())
  assert.equal(pressed.status, 200, faultOf(pressed.body).message)
  const move = await t.call(t.person, 'POST', `/factory/attempts/${t.id}:${n}/move`, { requestId: request(), pick: { source: `${laptop.account}/1`, machine: laptop.machineId, model: 'haiku' } })
  assert.equal(move.status, 200, JSON.stringify(move.body))
  await t.platform.outbox.drain()
  const [next] = await laptop.claim()
  assert.ok(next, JSON.stringify((await attemptOf(t, n)).moving))
  const work = job(next, 'build')
  assert.deepEqual([work.attempt, work.onto, work.code?.commit ?? null, work.from ?? null], [n + 1, { number: 7, head: HEAD }, carries ? NEXT : null, null])
  assert.deepEqual((await attemptOf(t, n + 1)).onto, { number: 7, head: HEAD })
})

test('a follow-up that waits with earlier code does not move onto a pull request that changed', async () => {
  const t = await opened()
  const laptop = await t.computer(t.person, 'Laptop')
  await laptop.claim([], { version: '0.2.260' })
  await t.desk.claim([], { proxy: { address: '100.64.0.9:47810', name: null } })
  await builtOnPull(t)
  assert.equal((await changes(t, `${t.id}:2`, null)).status, 200)
  assert.equal((await t.press(request())).status, 200)
  const delivery = await t.delivery()
  assert.ok(delivery)
  await t.inTx(tx => t.orders.record(tx, t.person.accountId, { delivery: { ...delivery, pullRequest: pullRequest({ seenAt: seenAt(t), head: MOVED }) } }))
  const move = await t.call(t.person, 'POST', `/factory/attempts/${t.id}:3/move`, { requestId: request(), pick: { source: `${laptop.account}/1`, machine: laptop.machineId, model: 'haiku' } })
  assert.equal(move.status, 200, JSON.stringify(move.body))
  await t.platform.outbox.drain()
  const { moving } = await attemptOf(t, 3)
  assert.deepEqual([moving?.state, moving?.text], ['refused', 'The starting code of this build is no longer available.'])
  assert.deepEqual(await laptop.claim(), [])
  assert.equal((await t.order()).attempts, 3)
})

test('a follow-up names the default branch too, so a pull request that was pointed elsewhere is not updated', async () => {
  const t = await setupDeliveries()
  await t.deliverAs(request(), { target: 'main' })
  assert.equal((await changes(t, t.attemptId, 'review-1')).status, 200)
  assert.equal((await t.press(request())).status, 200)
  const onto = { number: 7, head: HEAD, target: 'main' }
  const build = await t.claimed()
  const { branch } = job(build, 'build')
  assert.deepEqual(job(build, 'build').onto, onto)
  const patch = await t.desk.upload(build, 'change.patch', 'diff --git a/src/remind.ts b/src/remind.ts\n')
  assert.equal(await t.desk.report(build, [{ seq: 1, type: 'done', text: 'Built.', evidence: evidence({ branch, head: NEXT, patch }) }]), 200)
  assert.equal((await accept(t, `${t.id}:2`)).status, 200)
  assert.equal((await deliverAttempt(t, 2)).status, 200)
  const run = await t.claimed()
  assert.deepEqual(job(run, 'deliver').onto, onto)
  await t.desk.report(run, [{ seq: 1, type: 'failed', error: 'Pull request #7 now targets another branch. Check GitHub and build again.', reason: 'pull_request_moved' }])
  await t.desk.report(await t.claimed(), [{ seq: 1, type: 'done', text: '', pullRequest: pullRequest({ target: 'release', otherBranch: true, seenAt: seenAt(t) }) }])
  assert.equal((await t.press(request())).status, 200)
  const next = job(await t.claimed(), 'build')
  assert.deepEqual([next.onto, next.from ?? null, next.code ?? null], [{ ...onto, target: 'release' }, null, null])
})

test('code of a follow-up from before targets were stored still goes on when the pull request did not change', () => {
  const pull = { number: 7, head: HEAD, target: 'main' }
  assert.equal(startsOn({ number: 7, head: HEAD }, pull), true)
  assert.equal(startsOn(pull, pull), true)
  assert.equal(startsOn({ number: 7, head: HEAD }, { ...pull, target: 'release', otherBranch: true }), false)
  assert.equal(startsOn(pull, { ...pull, target: 'release', otherBranch: true }), false)
})

test('only an explicit request can resolve an open conflict, with a capable runner through acceptance and delivery', async () => {
  const t = await setupDeliveries()
  await t.deliverAs(request(), { merge: 'conflicts' })
  assert.equal((await t.press(request())).status, 409)
  const old = { version: '0.2.268' }
  await t.desk.claim([], old)
  const resolve = () => t.press(request(), { resolve: true })
  assert.equal(faultOf((await resolve()).body).code, 'runner_outdated')
  await t.desk.claim()
  const started = await resolve()
  assert.equal(started.status, 200, faultOf(started.body).message)
  assert.equal((await t.desk.claim([], old)).length, 0)
  const run = await t.claimed()
  const work = job(run, 'build')
  const onto = { number: 7, head: HEAD, resolve: true }
  assert.deepEqual(work.onto, onto)
  assert.match(run.prompt, /Resolve only the merge conflicts/)
  assert.equal(work.from, undefined)
  await resolutionOn(t, run)
  assert.deepEqual((await attemptOf(t, 2)).evidence?.conflicts, ['src/remind.ts'])
  assert.equal((await deliverAttempt(t, 2)).status, 409)
  assert.equal((await accept(t, `${t.id}:2`)).status, 200)
  await t.desk.claim([], old)
  assert.equal(faultOf((await deliverAttempt(t, 2)).body).code, 'runner_outdated')
  await t.desk.claim()
  assert.equal((await deliverAttempt(t, 2)).status, 200)
  assert.equal((await t.desk.claim([], old)).length, 0)
  const update = job(await t.claimed(), 'deliver')
  assert.deepEqual(update.onto, { ...onto, target: 'main' })
  assert.equal(update.base, LATER)
})

test('if the conflict is gone the delivered pull stays open for review and nothing is pushed', async () => {
  const t = await setupDeliveries()
  await t.deliverAs(request(), { merge: 'conflicts' })
  await t.press(request(), { resolve: true })
  await t.desk.report(await t.claimed(), [{ seq: 1, type: 'failed', reason: 'no_conflicts', error: 'No conflict remains.' }])
  assert.equal((await t.order()).stage, 'delivered')
  assert.equal((await t.order()).acceptedAttempt, t.attemptId)
  assert.equal((await attemptOf(t, 2)).reason, 'no_conflicts')
  const read = job(await t.claimed(), 'deliver')
  assert.equal(read.pullRequest, 7)
  assert.equal(read.onto, undefined)
})

test('a resolution sent back for changes keeps the same pull and the earlier resolution commit', async () => {
  const t = await setupDeliveries()
  await t.deliverAs(request(), { merge: 'conflicts' })
  await t.press(request(), { resolve: true })
  const run = await t.claimed()
  await resolutionOn(t, run)
  assert.equal((await changes(t, `${t.id}:2`, null)).status, 200)
  assert.equal((await t.press(request())).status, 200)
  const again = job(await t.claimed(), 'build')
  assert.deepEqual(again.onto, { number: 7, head: HEAD, resolve: true })
  assert.equal(again.from, NEXT)
})

async function resolutionOn(t: Desk, run: RunSpec) {
  const work = job(run, 'build')
  const versions = await t.desk.upload(run, 'versions.json', '[]')
  const patch = await t.desk.upload(run, 'change.patch', 'diff --git a/src/remind.ts b/src/remind.ts\n')
  const resolution = { versions, sides: ['both' as const], empty: false, target: 'main' }
  assert.equal(await t.desk.report(run, [{ seq: 1, type: 'done', text: 'Resolved.', files: [], evidence: evidence({ branch: work.branch, head: NEXT, base: LATER, patch, conflicts: ['src/remind.ts'], resolution }) }]), 200)
  assert.deepEqual((await attemptOf(t, work.attempt)).evidence?.resolution, resolution)
}

test('a rewritten target starts a fresh resolution and cannot retry delivery of the discarded base', async () => {
  const t = await setupDeliveries()
  await t.deliverAs(request(), { merge: 'conflicts', target: 'main' })
  await t.press(request(), { resolve: true })
  const run = await t.claimed()
  assert.equal(job(run, 'build').onto?.target, 'main')
  await resolutionOn(t, run)
  await accept(t, `${t.id}:2`)
  await deliverAttempt(t, 2)
  const update = await t.claimed()
  assert.equal(job(update, 'deliver').onto?.target, 'main')
  await t.desk.report(update, [{ seq: 1, type: 'failed', reason: 'target_rewritten', error: 'Resolve again.' }])
  assert.equal((await deliverAttempt(t, 2)).status, 409)
  assert.equal((await t.press(request())).status, 200)
  const retry = await t.claimed()
  const again = job(retry, 'build')
  assert.deepEqual(again.onto, { number: 7, head: HEAD, resolve: true, target: 'main' })
  assert.equal(again.from, undefined)
  assert.equal(again.code, undefined)
  await t.desk.report(retry, [{ seq: 1, type: 'failed', error: 'Stopped.' }])
  const third = await attemptOf(t, 3)
  const until = new Date(t.platform.clock.now().getTime() + 60_000).toISOString()
  await t.inTx(tx => t.orders.record(tx, t.person.accountId, { attempt: { ...third, unfinished: { commit: MOVED, until } } }))
  assert.equal((await t.press(request(), { from: 'unfinished' })).status, 200)
  const unfinished = job(await t.claimed(), 'build')
  assert.equal(unfinished.code?.commit, MOVED)
  assert.deepEqual(unfinished.onto, again.onto)
})

for (const wrote of [false, true]) test(`a complete resolution move ${wrote ? 'with unfinished edits' : 'before work starts'} reaches review and delivery on the destination`, async () => {
  const t = await setupDeliveries()
  await t.deliverAs(request(), { merge: 'conflicts', target: 'main' })
  const laptop = await t.computer(t.person, 'Laptop')
  await t.desk.claim([], { proxy: { address: '100.64.0.9:47810', name: null } })
  await t.press(request(), { resolve: true })
  const [run] = wrote ? await t.desk.claim([], { proxy: { address: '100.64.0.9:47810', name: null } }) : []
  if (run) await t.desk.report(run, [{ seq: 1, type: 'started', sessionId: 'agent-1' }])
  const move = await t.call(t.person, 'POST', `/factory/attempts/${t.id}:2/move`, { requestId: request(), pick: { source: `${laptop.account}/1`, machine: laptop.machineId, model: 'haiku' } })
  assert.equal(move.status, 200, JSON.stringify(move.body))
  if (run) {
    await t.desk.report(run, [{ seq: 2, type: 'stopped' }])
    const saved = await t.request(`/api/runner/runs/${run.id}/unfinished`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${t.desk.token}` }, body: JSON.stringify({ leaseToken: run.leaseToken, commit: MOVED }) })
    assert.equal(saved.status, 200)
  }
  await t.platform.outbox.drain()
  const [next] = await laptop.claim()
  assert.ok(next, JSON.stringify((await attemptOf(t, 2)).moving))
  const work = job(next, 'build')
  assert.deepEqual(work.onto, { number: 7, head: HEAD, resolve: true, target: 'main' })
  assert.equal(work.code?.commit, wrote ? MOVED : undefined)
  await resolutionOn({ ...t, desk: laptop }, next)
  assert.equal((await accept(t, `${t.id}:3`)).status, 200)
  await deliverAttempt(t, 3)
  const [delivery] = await laptop.claim()
  assert.ok(delivery)
  assert.deepEqual(job(delivery, 'deliver').onto, work.onto)
  assert.equal(job(delivery, 'deliver').base, LATER)
  await laptop.report(delivery, [{ seq: 1, type: 'done', text: 'Updated.', pullRequest: push(t) }])
  assert.equal((await t.order()).stage, 'delivered')
})

test('a rewritten target that no longer conflicts restores the last delivered attempt', async () => {
  const t = await setupDeliveries()
  const first = await t.deliverAs(request(), { merge: 'conflicts', target: 'main' })
  await t.press(request(), { resolve: true })
  await resolutionOn(t, await t.claimed())
  await accept(t, `${t.id}:2`)
  await deliverAttempt(t, 2)
  await t.desk.report(await t.claimed(), [{ seq: 1, type: 'failed', reason: 'target_rewritten', error: 'Resolve again.' }])
  await t.press(request())
  await t.desk.report(await t.claimed(), [{ seq: 1, type: 'failed', reason: 'no_conflicts', error: 'Clean.' }])
  const order = await t.order()
  assert.deepEqual([order.stage, order.acceptedAttempt, order.latestDelivery], ['delivered', t.attemptId, first.id])
  const read = job(await t.claimed(), 'deliver')
  assert.equal(read.pullRequest, 7)
  assert.equal(read.onto, undefined)
})

test('a closed pull refused during resolution refreshes the order', async () => {
  const t = await setupDeliveries()
  await t.deliverAs(request(), { merge: 'conflicts' })
  await t.press(request(), { resolve: true })
  await t.desk.report(await t.claimed(), [{ seq: 1, type: 'failed', reason: 'pull_request_closed', error: 'Closed.' }])
  const read = await t.claimed()
  assert.equal(job(read, 'deliver').pullRequest, 7)
  await t.desk.report(read, [{ seq: 1, type: 'done', text: 'Merged.', pullRequest: push(t, { state: 'merged' }) }])
  assert.equal((await t.order()).stage, 'delivered')
})

test('a closed pull request ends a failed resolution, and Build again starts on a new branch', async () => {
  const t = await setupDeliveries()
  const first = await t.deliverAs(request(), { merge: 'conflicts' })
  await t.press(request(), { resolve: true })
  await t.desk.report(await t.claimed(), [{ seq: 1, type: 'failed', error: 'The agent stopped.' }])
  await t.refresh(first.id, request())
  await t.desk.report(await t.claimed(), [{ seq: 1, type: 'done', text: 'Closed.', pullRequest: pullRequest({ state: 'closed', seenAt: seenAt(t) }) }])
  assert.equal((await t.order()).continuesResolution, true)
  const resolving = await t.press(request(), { resolve: true })
  assert.deepEqual([resolving.status, faultOf(resolving.body).code], [409, 'pull_request_changed'])
  const pressed = await t.press(request())
  assert.equal(pressed.status, 200, faultOf(pressed.body).message)
  const work = job(await t.claimed(), 'build')
  assert.equal(work.onto, undefined)
  assert.match(work.branch!, /^legan\/wo-1-attempt-3-/)
  assert.equal((await t.order()).continuesResolution, false)
})

test('resolution files and actions follow the project when a member loses access', async () => {
  const t = await setupDeliveries()
  const member = await t.someone('reader@example.com', 'private')
  await factoryMember(t, member.accountId)
  Object.assign(member.headers, { 'x-legan-workspace': t.person.accountId })
  const first = await t.deliverAs(request(), { merge: 'conflicts' })
  await t.press(request(), { resolve: true })
  const run = await t.claimed()
  const other = await t.desk.upload(run, 'private.txt', 'Private')
  await resolutionOn(t, run)
  const { patch, resolution } = (await attemptOf(t, 2)).evidence!
  assert.ok(patch && resolution)
  const read = (file: string) => t.request(`/api/files/${file}`, { headers: member.headers })
  assert.equal((await t.call(member, 'GET', `/factory/attempts/${t.id}:2`)).status, 200)
  assert.equal((await read(other)).status, 404)
  assert.equal((await read(resolution.versions)).status, 200)
  assert.equal((await read(patch)).status, 200)
  await t.sync(t.person, { mutationId: 'board', collection: 'teams', id: 'board', op: 'put', data: { name: 'Board', access: 'private', members: [t.person.accountId] } })
  await t.sync(t.person, { mutationId: 'close', collection: 'projects', id: 'portal', op: 'patch', data: { team: 'board' } })
  assert.equal((await read(resolution.versions)).status, 404)
  assert.equal((await read(patch)).status, 404)
  const path = `/factory/attempts/${t.id}:2`
  assert.equal((await t.call(member, 'GET', path)).status, 404)
  assert.equal((await t.call(member, 'POST', path + '/review', { requestId: request(), after: null, decision: 'accepted', changesShown: true, criteria: [{ id: 'c1', verdict: 'met' }] })).status, 404)
  await accept(t, `${t.id}:2`)
  assert.equal((await t.call(member, 'POST', path + '/deliver', { requestId: request() })).status, 404)
  assert.equal((await t.call(member, 'POST', `/factory/deliveries/${first.id}/refresh`, { requestId: request() })).status, 404)
})

test('a delivered resolution stops requiring a resolution runner for ordinary changes', async () => {
  const t = await setupDeliveries()
  await t.deliverAs(request(), { merge: 'conflicts', target: 'main' })
  await t.press(request(), { resolve: true })
  await resolutionOn(t, await t.claimed())
  assert.equal((await t.order()).continuesResolution, true)
  await accept(t, `${t.id}:2`)
  await deliverAttempt(t, 2)
  await t.desk.report(await t.claimed(), [{ seq: 1, type: 'done', text: 'Updated.', pullRequest: push(t, { target: 'main' }) }])
  const second = await attemptOf(t, 2)
  assert.equal((await changes(t, second.id, second.review)).status, 200)
  assert.equal((await t.order()).continuesResolution, false)
  await t.desk.claim([], { version: '0.2.268' })
  assert.equal((await t.press(request())).status, 200)
  const [build] = await t.desk.claim([], { version: '0.2.268' })
  assert.ok(build)
  assert.equal(job(build, 'build').onto?.resolve, undefined)
})

for (const step of ['build', 'answer', 'move', 'deliver']) test(`a member’s resolution still checks Factory access at ${step}`, async () => {
  const t = await setupDeliveries()
  await t.deliverAs(request(), { merge: 'conflicts', target: 'main' })
  const member = await t.someone('member@example.com', 'private')
  await factoryMember(t, member.accountId)
  Object.assign(member.headers, { 'x-legan-workspace': t.person.accountId })
  await giveDeskTo(t, member.accountId)
  const pressed = await t.press(request(), { resolve: true }, member)
  assert.equal(pressed.status, 200, JSON.stringify(pressed.body))
  let desk = t.desk
  if (step === 'move') {
    desk = await t.computer(t.person, 'Laptop', undefined, member.accountId)
    const moved = await t.call(member, 'POST', `/factory/attempts/${t.id}:2/move`, { requestId: request(), pick: { source: `${desk.account}/1`, machine: desk.machineId, model: 'haiku' } })
    assert.equal(moved.status, 200, JSON.stringify(moved.body))
    await t.platform.outbox.drain()
  }
  const post = (spec: RunSpec, action: string, data = {}) => t.request(`/api/runner/runs/${spec.id}/${action}`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${desk.token}` }, body: JSON.stringify({ leaseToken: spec.leaseToken, ...data }) })
  let [run] = await desk.claim([], { proxy: { address: '100.64.0.9:47810', name: null } })
  assert.ok(run)
  assert.equal(run.checkFactoryAccess, true)
  if (step === 'answer') {
    await desk.report(run, [{ seq: 1, type: 'question', text: 'Which change?' }])
    assert.equal((await post(run, 'unfinished', { commit: NEXT })).status, 200)
    const answered = await t.settle(t.call(member, 'POST', `/runs/${run.id}/answer`, { requestId: request(), text: 'Keep both.' }))
    assert.equal(answered.status, 200, JSON.stringify(answered.body))
    run = await t.claimed()
  }
  if (step === 'deliver') {
    await resolutionOn(t, run)
    await accept(t, `${t.id}:2`)
    const sent = await t.call(member, 'POST', `/factory/attempts/${t.id}:2/deliver`, { requestId: request() })
    assert.equal(sent.status, 200, JSON.stringify(sent.body))
    run = await t.claimed()
  }
  assert.equal(run.checkFactoryAccess, true)
  assert.equal(run.work?.action, step === 'deliver' ? 'deliver' : 'build')
  assert.equal((step === 'deliver' ? job(run, 'deliver') : job(run, 'build')).onto?.resolve, true)
  assert.equal((await post(run, 'factory-access')).status, 200)
  t.platform.config.factoryMembersFor = new Set()
  const denied = await post(run, 'factory-access')
  assert.equal(denied.status, 403)
  assert.match(await denied.text(), /factory_access_lost/)
})
