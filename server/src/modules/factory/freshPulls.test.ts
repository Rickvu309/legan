import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { PullRequest, WorkOrder } from '../../../../shared/index.ts'
import type { AccountId, RunId } from '../../platform/index.ts'
import { SHARED_REPORT } from '../machines/testing/install.ts'
import { setStarter } from '../runs/testing/kept.ts'
import { DUE, type Looked } from './freshPulls.ts'
import { BODY, CRITERIA, setup } from './testing/bench.ts'
import { REPO } from './testing/builds.ts'
import { pullRequest, setupDeliveries } from './testing/deliveries.ts'
import { orderIn, setupPresses } from './testing/presses.ts'
import { factoryMember, giveDeskTo, jobsOf } from './testing/twoPeople.ts'

const MINUTE = 60_000

type Job = { ms: number; job: () => unknown }

const roundOf = (jobs: Job[]) => async () => {
  for (const { ms, job } of jobs) if (ms === MINUTE) await job()
}

async function pulls({ delivered = true } = {}) {
  const jobs: Job[] = []
  const t = await setupDeliveries({ every: (ms, job) => void jobs.push({ ms, job }) })
  const { clock, outbox, db } = t.platform
  const { accountId } = t.person
  if (delivered) await t.deliverAs('d1', { seenAt: clock.now().toISOString() })
  const round = roundOf(jobs)
  const beat = () => t.desk.claim()
  const after = async (minutes: number) => {
    clock.advance(minutes * MINUTE)
    assert.deepEqual(await beat(), [])
    await round()
    return beat()
  }
  const answer = async (run: Awaited<ReturnType<typeof beat>>[number] | undefined, extra: Partial<PullRequest> = {}) => {
    assert.ok(run)
    assert.equal(await t.desk.report(run, [{ seq: 1, type: 'done', text: '', pullRequest: pullRequest({ seenAt: clock.now().toISOString(), ...extra }) }]), 200)
  }
  const fail = async (run: Awaited<ReturnType<typeof beat>>[number] | undefined, reason: string, error = `It said ${reason}.`) => {
    assert.ok(run)
    assert.equal(await t.desk.report(run, [{ seq: 1, type: 'failed', error, reason }]), 200)
  }
  const waiting = async (requestId = 'waits', blockedBy = [t.id]) => {
    const made = await t.call<{ workOrder: WorkOrder }>(t.person, 'POST', '/factory/work-orders', { requestId, project: 'portal', title: 'Next', body: BODY, criteria: CRITERIA, repository: REPO, blockedBy })
    assert.equal(made.status, 200)
    return made.body.workOrder.id
  }
  const asked: RunId[] = []
  const { start } = t.runs
  t.runs.start = async (...input) => {
    const run = await start(...input)
    if (run.work?.action === 'deliver' && run.work.quiet) asked.push(run.id)
    return run
  }
  const quiet = () => Promise.all(asked.map(async id => (await t.runs.get(accountId, id))?.state))
  const row = async () => (await db.query<{ next_at: Date | null; run: string | null; misses: number }>('select next_at, run, misses from factory_pulls where account_id = $1', [accountId])).rows[0]
  const minutesLeft = async () => {
    const next = (await row())?.next_at
    return next ? Math.round((next.getTime() - clock.now().getTime()) / MINUTE) : null
  }
  const secondsLeft = async () => {
    const next = (await row())?.next_at
    return next ? Math.round((next.getTime() - clock.now().getTime()) / 1000) : null
  }
  const look = (id: string, who = t.person) => t.call<Looked>(who, 'POST', `/factory/deliveries/${id}/look`, {})
  return { ...t, clock, outbox, db, accountId, jobs, round, beat, after, answer, fail, waiting, quiet, row, minutesLeft, secondsLeft, look }
}

test('a merged pull request shows on the work order without its record being opened, and is not asked again', async () => {
  const t = await pulls()
  const [run] = await t.after(30)
  assert.equal(run?.work?.action === 'deliver' && run.work.quiet && run.work.pullRequest, 7)
  await t.answer(run, { state: 'merged' })
  assert.deepEqual([(await t.delivery())?.pullRequest?.state, (await t.order()).stage], ['merged', 'delivered'])
  assert.deepEqual([await t.after(31), await t.minutesLeft()], [[], null])
  const shown = (await t.records.snapshot(t.accountId)).records
  assert.equal(shown.some(one => one.collection === 'agentRuns' && one.id === run?.id), false)
  assert.equal(shown.some(one => one.collection === 'agentSessions' && one.id.startsWith('pull-')), false)
})

test('a shared computer quietly checks a starter’s pull request at the published commit', async () => {
  const s = await setupPresses()
  const workspace = s.person.accountId
  const machine = s.desk.machineId
  s.platform.config.ownSourcesFor = { mode: 'on', accounts: new Set() }
  const beat = () => s.desk.claim([], SHARED_REPORT)
  assert.deepEqual(await beat(), [])
  assert.equal(await s.machines.setAudience(workspace, machine, 'workspace', null), true)
  const address = (await s.records.snapshot(workspace)).records.find(row => row.collection === 'aiSources')
  assert.ok(address)
  const id = await s.add()
  const started = await s.post(`/factory/work-orders/${id}/attempts`, { pick: { machine, source: address.data?.['source'] } })
  assert.equal(started.status, 200, JSON.stringify(started.body))
  const [build] = await beat()
  assert.ok(build?.work?.action === 'build' && build.work.shared)
  assert.equal(await s.done(build), 200)
  assert.equal((await s.decide(id, { decision: 'accepted', acceptUnproved: true, note: '' })).status, 200)
  assert.equal((await s.post(`/factory/attempts/${id}:1/deliver`)).status, 200)
  const [delivery] = await beat()
  assert.ok(delivery?.work?.action === 'deliver' && delivery.work.shared)
  const published = '9'.repeat(40)
  const pull = pullRequest({ branch: delivery.work.branch, head: published, pushed: published, seenAt: s.platform.clock.now().toISOString() })
  assert.equal(await s.desk.report(delivery, [{ seq: 1, type: 'done', text: 'Open.', pullRequest: pull }]), 200)
  s.platform.clock.advance(30 * MINUTE)
  assert.deepEqual(await beat(), [])
  await s.askGitHub()
  const [check] = await beat()
  assert.ok(check?.work?.action === 'deliver' && check.work.quiet)
  assert.equal(check.work.pullRequest, pull.number)
  assert.equal(check.work.head, published)
  assert.equal(check.work.acceptedHead, delivery.work.head)
  assert.deepEqual(check.work.shared, build.work.shared)
  assert.equal(await s.desk.report(check, [{ seq: 1, type: 'done', text: 'Merged.', pullRequest: { ...pull, state: 'merged', seenAt: s.platform.clock.now().toISOString() } }]), 200)
})

test('a pull request closed without a merge shows as closed, and is not asked again', async () => {
  const t = await pulls()
  await t.answer((await t.after(30))[0], { state: 'closed' })
  assert.deepEqual([(await t.delivery())?.pullRequest?.state, (await t.order()).stage], ['closed', 'closed'])
  assert.deepEqual([await t.after(31), await t.minutesLeft()], [[], null])
})

test('it asks every 30 minutes, or every 5 for a day when another work order waits', async () => {
  const t = await pulls()
  assert.equal(await t.minutesLeft(), 30)
  assert.deepEqual(await t.after(29), [])
  await t.answer((await t.after(1))[0])
  assert.equal(await t.minutesLeft(), 30)
  await t.waiting()
  assert.equal(await t.minutesLeft(), 5)
  assert.deepEqual(await t.after(4), [])
  await t.answer((await t.after(1))[0])
  assert.equal(await t.minutesLeft(), 5)
  await t.answer((await t.after(24 * 60 + 1))[0])
  assert.equal(await t.minutesLeft(), 30)
  const other = await t.waiting('other', [])
  assert.equal(await t.minutesLeft(), 30)
  assert.equal((await t.call(t.person, 'POST', `/factory/work-orders/${other}/links`, { requestId: 'link', blockedBy: [t.id] })).status, 200)
  assert.equal(await t.minutesLeft(), 5)
})

test('it stops 14 days after the delivery', async () => {
  const t = await pulls()
  await t.answer((await t.after(13 * 24 * 60))[0])
  assert.equal((await t.quiet()).length, 1)
  assert.deepEqual([await t.after(24 * 60 + 1), await t.minutesLeft(), (await t.quiet()).length], [[], null, 1])
})

test('nothing is asked while the computer is offline or paused, the Factory is off or the build gate is closed, and it goes on after', async () => {
  const t = await pulls()
  t.clock.advance(31 * MINUTE)
  await t.round()
  assert.deepEqual(await t.quiet(), [], 'offline')
  await t.beat()
  await t.machines.setPaused(t.accountId, t.desk.machineId, true)
  await t.round()
  assert.deepEqual(await t.quiet(), [], 'paused')
  await t.machines.setPaused(t.accountId, t.desk.machineId, false)
  await t.turn(t.person, false)
  await t.round()
  assert.deepEqual(await t.quiet(), [], 'off')
  await t.turn(t.person, true)
  t.mayBuild(t.person, false)
  await t.round()
  assert.deepEqual(await t.quiet(), [], 'gate')
  t.mayBuild(t.person, true)
  await t.round()
  assert.deepEqual(await t.quiet(), ['queued'])
})

test('while building is open to everybody, an account that no list names is asked for and may build', async () => {
  const t = await pulls()
  t.mayBuild(t.person, false)
  const mayBuild = async () => (await t.call<{ mayBuild: boolean }>(t.person, 'GET', '/factory')).body.mayBuild
  assert.equal(await mayBuild(), false)
  t.platform.config.factoryBuilders = 'all'
  assert.equal(await mayBuild(), true)
  const [run] = await t.after(30)
  assert.equal(run?.work?.action === 'deliver' && run.work.quiet, true)
})

test('a computer that was asleep for a day gets one check, not one for each time', async () => {
  const t = await pulls()
  await t.after(29)
  t.clock.advance(MINUTE)
  await t.beat()
  await t.round()
  for (let i = 0; i < 48; i++) {
    t.clock.advance(30 * MINUTE)
    await t.round()
  }
  assert.deepEqual(await t.quiet(), ['stopped'])
  await t.beat()
  await t.round()
  assert.deepEqual([(await t.beat()).length, await t.quiet()], [1, ['stopped', 'running']])
})

test('a check that is still running is not asked again', async () => {
  const t = await pulls()
  const [run] = await t.after(30)
  for (let i = 0; i < 40; i++) {
    t.clock.advance(50_000)
    assert.equal(await t.desk.report(run!, [{ seq: i + 1, type: 'step', id: `s${i}`, label: 'Looking' }]), 200)
    await t.desk.claim([run!.id])
    await t.round()
  }
  assert.deepEqual(await t.quiet(), ['running'])
})

test('a check that was lost blocks no later one, and its late answer changes nothing newer', async () => {
  const t = await pulls()
  const loseOne = async () => {
    const [run] = await t.after((await t.minutesLeft())!)
    assert.ok(run)
    assert.equal(await t.desk.report(run, [{ seq: 1, type: 'started' }]), 200)
    await t.lose()
    assert.equal((await t.quiet()).at(-1), 'lost')
    return run
  }
  const late = (run: Awaited<ReturnType<typeof loseOne>>, seenAt: string) => t.desk.report(run, [{ seq: 2, type: 'done', text: '', pullRequest: pullRequest({ state: 'merged', seenAt }) }])
  const first = await loseOne()
  const then = t.clock.now().toISOString()
  const [second] = await t.after((await t.minutesLeft())!)
  await t.answer(second)
  const newer = await t.delivery()
  assert.equal(await late(first, then), 409)
  assert.deepEqual(await t.delivery(), newer)
  const third = await loseOne()
  const before = t.clock.now().toISOString()
  t.clock.advance(MINUTE)
  assert.equal((await t.refresh(newer!.id, 'pressed')).status, 200)
  await t.answer((await t.beat())[0])
  const pressed = await t.delivery()
  assert.equal(await late(third, before), 200)
  assert.deepEqual([await t.delivery(), pressed?.pullRequest?.state], [pressed, 'open'])
})

test('two servers at once ask once', async () => {
  const t = await pulls()
  const jobs: Job[] = []
  const other = await setup(undefined, { database: t.platform.database, start: t.clock.now(), every: (ms, job) => void jobs.push({ ms, job }) })
  other.mayBuild(t.person, true)
  t.clock.advance(30 * MINUTE)
  other.platform.clock.advance(30 * MINUTE)
  await t.beat()
  await Promise.all([t.round(), roundOf(jobs)()])
  assert.equal((await t.beat()).length, 1)
})

test('a pull request that was asked while the round was starting is left alone', async () => {
  const t = await pulls()
  t.clock.advance(30 * MINUTE)
  await t.beat()
  const { query } = t.db
  t.db.query = (async (sql: string, params?: readonly unknown[]) => {
    const found = await query.call(t.db, sql, params)
    if (sql === DUE) await query.call(t.db, 'update factory_pulls set next_at = $1', [new Date(t.clock.now().getTime() + MINUTE)])
    return found
  }) as typeof query
  await t.round()
  t.db.query = query
  assert.deepEqual(await t.quiet(), [])
})

test('after a restart it goes on where it was', async () => {
  const t = await pulls()
  const jobs: Job[] = []
  const again = await setup(undefined, { database: t.platform.database, start: t.clock.now(), every: (ms, job) => void jobs.push({ ms, job }) })
  again.mayBuild(t.person, true)
  again.platform.clock.advance(29 * MINUTE)
  t.clock.advance(29 * MINUTE)
  await t.beat()
  await roundOf(jobs)()
  assert.deepEqual(await t.beat(), [])
  again.platform.clock.advance(MINUTE)
  t.clock.advance(MINUTE)
  await t.beat()
  await roundOf(jobs)()
  assert.equal((await t.beat()).length, 1)
})

test('a check a person pressed holds the timer back, and works beside a waiting one', async () => {
  const t = await pulls()
  const { id } = (await t.delivery())!
  t.clock.advance(30 * MINUTE)
  await t.beat()
  assert.equal((await t.refresh(id, 'r1')).status, 200)
  await t.round()
  assert.deepEqual([await t.quiet(), await t.minutesLeft()], [[], 5])
  await t.answer((await t.beat())[0])
  assert.equal(await t.minutesLeft(), 30)
  t.clock.advance(30 * MINUTE)
  await t.beat()
  await t.round()
  assert.equal((await t.refresh(id, 'r2')).status, 200)
  const both = await t.beat()
  assert.equal(both.length, 2)
  const pressed = both.find(run => run.work && !('quiet' in run.work))
  await t.answer(pressed, { state: 'merged' })
  assert.equal((await t.delivery())?.pullRequest?.state, 'merged')
  assert.deepEqual(await t.quiet(), ['stopping'])
})

test('GitHub out of reach makes the next check later, and an answer brings the time back', async () => {
  const t = await pulls()
  const waits = []
  let next = 30
  for (let i = 0; i < 5; i++) {
    await t.fail((await t.after(next))[0], 'github_unreachable')
    next = (await t.minutesLeft())!
    waits.push([next, (await t.delivery())?.unseen?.reason])
  }
  assert.deepEqual(waits, [[60, undefined], [120, undefined], [240, 'github_unreachable'], [360, 'github_unreachable'], [360, 'github_unreachable']])
  await t.answer((await t.after(next))[0])
  assert.deepEqual([await t.minutesLeft(), (await t.delivery())?.unseen], [30, undefined])
})

test('a computer signed out of GitHub is said once on the work order, with no notice', async () => {
  const t = await pulls()
  const notices = async () => (await t.records.list(t.accountId, 'inbox')).map(one => [one.id, one.rev])
  const before = await notices()
  await t.fail((await t.after(30))[0], 'gh_signed_out')
  const first = await t.delivery()
  assert.deepEqual([first?.unseen?.reason, first?.unseen?.error, first?.state, first?.pullRequest?.state], ['gh_signed_out', 'It said gh_signed_out.', 'delivered', 'open'])
  await t.fail((await t.after((await t.minutesLeft())!))[0], 'gh_signed_out')
  assert.deepEqual(await t.delivery(), first)
  assert.deepEqual(await notices(), before)
})

for (const same of [true, false]) {
  test(same ? 'a scheduled refresh follows the computer of the person who started the build' : 'a scheduled refresh stops when the new entry belongs to someone else', async () => {
    const t = await pulls()
    const next = await t.computer(t.person, 'New desk', t.desk.token)
    const starter = await factoryMember(t)
    await setStarter(t.db, t.accountId, starter, { build: true })
    await giveDeskTo(t, starter)
    if (same) await giveDeskTo(t, starter, next.machineId)
    const before = (await jobsOf(t, 'deliver')).length
    t.clock.advance(30 * MINUTE)
    assert.deepEqual(await next.claim(), [])
    await t.round()
    const delivery = await t.delivery()
    if (!same) {
      assert.deepEqual([delivery?.unseen?.reason, await t.minutesLeft(), await t.quiet()], ['machine_revoked', null, []])
      t.clock.advance(30 * MINUTE)
      await t.round()
      assert.deepEqual(await t.delivery(), delivery)
      assert.equal((await jobsOf(t, 'deliver')).length, before)
      assert.deepEqual(await next.claim(), [])
      return
    }
    assert.equal(delivery?.unseen, undefined)
    const [job, ...more] = (await jobsOf(t, 'deliver')).slice(before)
    assert.deepEqual([job?.person, more], [starter, []])
    const [run] = await next.claim()
    assert.ok(run?.work?.action === 'deliver')
    assert.deepEqual([run.id, run.work.quiet, run.work.pullRequest], [job?.id, true, 7])
    assert.equal(await next.report(run, [{ seq: 1, type: 'done', text: '', pullRequest: pullRequest({ seenAt: t.clock.now().toISOString(), state: 'merged' }) }]), 200)
    assert.deepEqual([(await t.delivery())?.pullRequest?.state, await t.minutesLeft()], ['merged', null])
  })
}

test('when the computer was removed, the work order says so once and the asking ends', async () => {
  const t = await pulls()
  await t.machines.revoke(t.accountId, t.desk.machineId)
  t.clock.advance(30 * MINUTE)
  await t.round()
  assert.deepEqual([(await t.delivery())?.unseen?.reason, await t.minutesLeft(), await t.quiet()], ['machine_revoked', null, []])
  assert.equal((await t.refresh((await t.delivery())!.id, 'after-removal')).status, 409)
})

test('one round asks at most three for an account, the oldest first, and a sleeping computer holds back no other', async t => {
  const s = await setup()
  const now = s.platform.clock.now()
  const at = (minutes: number) => new Date(now.getTime() - minutes * MINUTE)
  const insert = (account: string, order: string, machine: string, minutes: number) => s.platform.db.query(
    'insert into factory_pulls (account_id, order_id, delivery, machine, next_at, soon_until, until) values ($1, $2, $2, $3, $4, $5, $5)', [account, order, machine, at(minutes), at(-9999)])
  for (let i = 0; i < 5; i++) await insert('acct_a', `asleep-${i}`, 'asleep', 100 - i)
  for (let i = 0; i < 5; i++) await insert('acct_a', `awake-${i}`, 'awake', 50 - i)
  await insert('acct_closed', 'closed', 'awake', 500)
  await insert('acct_a', 'later', 'awake', -1)
  const { rows } = await s.platform.db.query<{ order_id: string }>(DUE, [now, ['acct_a']])
  assert.deepEqual(rows.map(row => row.order_id), ['asleep-0', 'asleep-1', 'asleep-2', 'awake-0', 'awake-1', 'awake-2'])
  await s.platform.db.query(`insert into factory_pulls (account_id, order_id, delivery, machine, next_at, soon_until, until) select 'acct_' || i % 50, 'wor_' || i, 'd', 'm', case when i <= 1000 then $1::timestamptz + (i % 30 - 1) * interval '1 minute' end, $1, $1 from generate_series(1, 20000) i`, [now])
  await s.platform.db.query('analyze factory_pulls')
  for (const builders of [Array.from({ length: 50 }, (_, i) => `acct_${i}`), null]) {
    const plan = (await s.platform.db.query<{ 'QUERY PLAN': string }>(`explain (analyze, buffers) ${DUE}`, [now, builders])).rows.map(row => row['QUERY PLAN']).join('\n')
    t.diagnostic(plan)
    assert.match(plan, /factory_pulls_due/)
    assert.doesNotMatch(plan, /Seq Scan/)
  }
})

async function copied(t: Awaited<ReturnType<typeof pulls>>, copies: readonly string[]) {
  const ids = [(await t.delivery())!.id]
  for (const name of copies) {
    const order = `${t.id}${name}`
    const delivery = (await t.delivery())!
    const attempt = await t.saved('workAttempts', t.attemptId)
    const put = (collection: string, id: string, data: object) => t.records.mutate(t.accountId as AccountId, 'server:factory', [{ mutationId: `factory:copy-${collection}-${name}`, collection, id, op: 'put', data: { ...data, id } }])
    await put('workOrders', order, { ...await t.order(), latestDelivery: `${delivery.id}${name}`, latestAttempt: `${order}:1`, acceptedAttempt: `${order}:1` })
    await put('workAttempts', `${order}:1`, { ...attempt, order })
    await put('workDeliveries', `${delivery.id}${name}`, { ...delivery, order, attempt: `${order}:1` })
    await t.db.query('insert into factory_attempts (account_id, id, body) select account_id, $2, body from factory_attempts where id = $1', [t.attemptId, `${order}:1`])
    await t.db.query('insert into factory_pulls (account_id, order_id, delivery, machine, next_at, soon_until, until) select account_id, $1, $2, machine, next_at, soon_until, until from factory_pulls where order_id = $3', [order, `${delivery.id}${name}`, t.id])
    ids.push(`${delivery.id}${name}`)
  }
  return ids
}

test('twelve open pull requests share ten looks a minute, and the other two follow a minute later', async () => {
  const t = await pulls()
  const ids = await copied(t, ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j', 'k'])
  t.clock.advance(5 * MINUTE)
  await t.beat()
  const round = async () => {
    const looked = []
    for (const id of ids) looked.push((await t.look(id)).body.looking)
    return looked.filter(Boolean).length
  }
  assert.deepEqual([await round(), (await t.quiet()).length], [10, 10])
  for (const run of await t.beat()) await t.answer(run, { number: 7 })
  t.clock.advance(30_000)
  await t.beat()
  assert.equal((await t.quiet()).length, 10)
  await round()
  assert.equal((await t.quiet()).length, 10)
  t.clock.advance(31_000)
  await t.beat()
  await round()
  assert.ok((await t.quiet()).length <= 20)
  assert.ok((await t.quiet()).length >= 12)
})

test('four open pull requests of one account are asked three in the first round and one in the next', async () => {
  const t = await pulls()
  await copied(t, ['a', 'b', 'c'])
  t.clock.advance(30 * MINUTE)
  await t.beat()
  await t.round()
  assert.equal((await t.quiet()).length, 3)
  await t.round()
  assert.equal((await t.quiet()).length, 4)
})

async function counted() {
  const t = await pulls()
  await t.waiting()
  const writes = async () => {
    const page = await t.records.changesSince(t.accountId, 0, { limit: 500 })
    assert.ok(!page.resync && !page.more)
    return page.changes.filter(one => one.collection === 'workDeliveries' || one.collection === 'workOrders').length
  }
  const next = async () => (await t.after((await t.minutesLeft())!))[0]
  const says = async (who = t.person) => {
    const { status, body } = await t.call<{ pullRequest?: { checkedAt: string | null } }>(who, 'GET', `/factory/attempts/${t.attemptId}/pull-request`)
    return [status, body.pullRequest?.checkedAt]
  }
  return { ...t, writes, next, says }
}

test('ten answers with nothing new write nothing to the workspace, and the time is told to the account only', async () => {
  const t = await counted()
  const [before, known] = [await t.writes(), await t.delivery()]
  assert.deepEqual(await t.says(), [200, known?.pullRequest?.seenAt])
  for (let i = 0; i < 10; i++) await t.answer(await t.next())
  assert.equal(await t.writes(), before)
  assert.deepEqual(await t.delivery(), known)
  const now = t.clock.now().toISOString()
  assert.notEqual(now, known?.pullRequest?.seenAt)
  assert.deepEqual(await t.says(), [200, now])
  assert.deepEqual(await t.says(await t.someone('binh@example.com')), [404, undefined])
})

test('a changed head, a merge and a check a person pressed are each written once', async () => {
  const t = await counted()
  const before = await t.writes()
  await t.answer(await t.next(), { head: 'd'.repeat(40) })
  assert.deepEqual([await t.writes(), (await t.delivery())?.pullRequest?.head], [before + 1, 'd'.repeat(40)])
  await t.answer(await t.next(), { head: 'd'.repeat(40) })
  assert.equal(await t.writes(), before + 1)
  t.clock.advance(MINUTE)
  await t.beat()
  await t.refresh((await t.delivery())!.id, 'pressed')
  await t.answer((await t.beat())[0], { head: 'd'.repeat(40) })
  assert.deepEqual([await t.writes(), (await t.delivery())?.pullRequest?.seenAt], [before + 2, t.clock.now().toISOString()])
  await t.answer(await t.next(), { head: 'd'.repeat(40), state: 'merged' })
  assert.deepEqual([await t.writes(), (await t.delivery())?.pullRequest?.state], [before + 3, 'merged'])
})

test('an older answer that comes late changes nothing after a newer one that said nothing new', async () => {
  const t = await counted()
  const older = t.clock.now().getTime() + MINUTE
  await t.answer(await t.next())
  const [before, told, known] = [await t.writes(), await t.says(), await t.delivery()]
  await t.answer(await t.next(), { state: 'closed', seenAt: new Date(older).toISOString() })
  assert.deepEqual([await t.writes(), await t.says(), await t.delivery()], [before, told, known])
  await t.refresh(known!.id, 'late')
  await t.answer((await t.beat())[0], { state: 'closed', seenAt: new Date(older).toISOString() })
  assert.deepEqual([await t.writes(), await t.delivery()], [before, known])
})

test('the first good answer clears why Legan couldn’t check, with one write', async () => {
  const t = await counted()
  await t.fail(await t.next(), 'gh_signed_out')
  assert.ok((await t.delivery())?.unseen)
  const before = await t.writes()
  await t.answer(await t.next())
  await t.answer(await t.next())
  assert.deepEqual([await t.writes(), (await t.delivery())?.unseen], [before + 1, undefined])
})

test('pull requests that were open before the server could ask are taken up once, and no others', async () => {
  const t = await pulls()
  const restart = async () => {
    const jobs: Job[] = []
    const again = await setup(undefined, { database: t.platform.database, start: t.clock.now(), every: (ms, job) => void jobs.push({ ms, job }) })
    again.mayBuild(t.person, true)
    await roundOf(jobs)()
  }
  await t.db.query('delete from factory_pulls')
  await restart()
  assert.equal(await t.minutesLeft(), 30)
  const [run] = await t.after(30)
  await restart()
  assert.equal((await t.row())?.run, run?.id)
  await t.answer(run, { state: 'merged' })
  await t.db.query('delete from factory_pulls')
  await restart()
  assert.equal(await t.row(), undefined)
})

test('while building is open to everybody, earlier pull requests are taken up once', async () => {
  const t = await pulls()
  await t.db.query('delete from factory_pulls')
  const jobs: Job[] = []
  const again = await setup(undefined, { database: t.platform.database, start: t.clock.now(), every: (ms, job) => void jobs.push({ ms, job }) })
  again.platform.config.factoryBuilders = 'all'
  await roundOf(jobs)()
  assert.equal(await t.minutesLeft(), 30)
  await t.db.query('delete from factory_pulls')
  await roundOf(jobs)()
  assert.equal(await t.row(), undefined)
})

test('odd text in a computer’s answer is stored whole, also when the answer comes again, and a failure keeps its text', async () => {
  const t = await counted()
  const title = `Hợp đồng 👨‍👩‍👧 \ud83d và\0 \udc4b`
  const kept = `Hợp đồng 👨‍👩‍👧 \ufffd và \ufffd`
  await t.answer(await t.next(), { title })
  assert.equal((await t.delivery())?.pullRequest?.title, kept)
  const written = await t.writes()
  await t.answer(await t.next(), { title })
  assert.equal(await t.writes(), written)
  await t.answer(await t.next(), { title: 'ă'.repeat(1001) })
  assert.deepEqual([(await t.delivery())?.pullRequest?.title, (await t.delivery())?.unseen], [kept, undefined])
  for (let i = 0; i < 3; i++) await t.fail(await t.next(), title)
  const unseen = (await t.delivery())?.unseen
  assert.deepEqual([unseen?.reason, unseen?.error], ['delivery_failed', `It said ${kept}.`])
  await t.answer(await t.next(), { state: 'merged', title })
  assert.deepEqual([(await t.delivery())?.pullRequest?.state, (await t.delivery())?.unseen], ['merged', undefined])
})

test('after 14 days Check GitHub starts the next work order when the pull request is merged', async () => {
  const s = await setupPresses()
  const delivery = await s.open()
  const next = await s.add([s.id])
  assert.deepEqual((await s.pressAll([next])).body.press.waiting, [next])
  s.platform.clock.advance(14 * 24 * 60 * MINUTE)
  await s.desk.claim()
  await s.askGitHub()
  assert.deepEqual(await s.desk.claim(), [])
  assert.equal(await s.stage(next), 'ready')
  await s.see(delivery, 'merged')
  assert.deepEqual([await s.stage(next), (await s.desk.claim()).map(orderIn)], ['queued', [next]])
})

const LIMITED = "GitHub's hourly limit is used up. Wait up to 23 minutes, then try again."
const LIMIT_SAVED = 'GitHub’s hourly limit was used up at the last check.'
const CANT_SEE = "The account signed in to gh on this computer can't see kestrel/client-portal. Sign in with one that can, then try again."

test('a saved check names the hourly limit without a wait that can expire', async () => {
  const t = await counted()
  for (let i = 0; i < 3; i++) await t.fail(await t.next(), 'pull_request_refused', LIMITED)
  assert.equal((await t.delivery())?.unseen?.error, LIMIT_SAVED)
})

for (const [name, first, last, saved] of [
  ['another refusal replaces a saved hourly limit', LIMITED, CANT_SEE, CANT_SEE],
  ['the hourly limit replaces another saved refusal', CANT_SEE, LIMITED, LIMIT_SAVED],
] as const) {
  test(name, async () => {
    const t = await counted()
    for (let i = 0; i < 3; i++) await t.fail(await t.next(), 'pull_request_refused', first)
    const before = (await t.delivery())?.unseen
    await t.fail(await t.next(), 'pull_request_refused', last)
    const after = (await t.delivery())?.unseen
    assert.deepEqual([after?.reason, after?.error], ['pull_request_refused', saved])
    assert.ok(before && after && after.at > before.at)
  })
}

test('the same kind of refusal at the next check writes nothing again', async () => {
  for (const [first, last] of [[LIMITED, LIMITED.replace('23 minutes', 'an hour')], [CANT_SEE, 'GitHub refused the pull request.']] as const) {
    const t = await counted()
    for (let i = 0; i < 3; i++) await t.fail(await t.next(), 'pull_request_refused', first)
    const [before, written] = [(await t.delivery())?.unseen, await t.writes()]
    assert.ok(before)
    await t.fail(await t.next(), 'pull_request_refused', last)
    assert.deepEqual([(await t.delivery())?.unseen, await t.writes()], [before, written])
  }
})

test('waiting checks are read every 5 minutes during the first day, and any other state keeps the 30 minute rhythm', async () => {
  const t = await pulls()
  const waiting = { state: 'waiting' as const, passed: 1, failed: 0, waiting: 2, failing: [] }
  const failed = { state: 'failed' as const, passed: 12, failed: 2, waiting: 0, failing: [{ name: 'Lint' }] }
  await t.answer((await t.after(30))[0], { checks: failed })
  assert.equal(await t.minutesLeft(), 30)
  await t.answer((await t.after(30))[0], { checks: { state: 'unreadable' } })
  assert.equal(await t.minutesLeft(), 30)
  await t.answer((await t.after(30))[0], { checks: { state: 'none' } })
  assert.equal(await t.minutesLeft(), 30)
  await t.answer((await t.after(30))[0], { checks: waiting })
  assert.equal(await t.minutesLeft(), 5)
  await t.answer((await t.after(5))[0], { checks: waiting })
  assert.equal(await t.minutesLeft(), 5)
  await t.answer((await t.after(24 * 60))[0], { checks: waiting })
  assert.equal(await t.minutesLeft(), 30)
})

test('a pull request that opens before GitHub lists its checks is read again half a minute later, once', async () => {
  const t = await pulls({ delivered: false })
  await t.deliverAs('d1', { seenAt: t.clock.now().toISOString(), checks: { state: 'none' } })
  assert.equal(await t.secondsLeft(), 30)
  await t.answer((await t.after(0.5))[0], { checks: { state: 'none' } })
  assert.equal(await t.minutesLeft(), 30)
})

test('an unknown merge state or running checks are read soon, less often as time passes, then at the usual times', async () => {
  const t = await pulls({ delivered: false })
  await t.deliverAs('d1', { seenAt: t.clock.now().toISOString(), merge: 'unknown' })
  const waits: number[] = []
  let next = await t.secondsLeft()
  while (waits.length < 20) {
    waits.push(next!)
    await t.answer((await t.after(next! / 60))[0], { merge: 'unknown' })
    next = await t.secondsLeft()
  }
  assert.deepEqual([waits.slice(0, 5), waits.at(-1)], [[30, 30, 30, 30, 30], 300])
  assert.ok(waits.every((one, i) => !i || one >= waits[i - 1]!), String(waits))
  await t.answer((await t.after(5))[0], { merge: 'clean' })
  assert.equal(await t.minutesLeft(), 30)
})

test('a look asks GitHub once however many tabs send it, and a merge then shows', async () => {
  const t = await pulls()
  const { id } = (await t.delivery())!
  const looked = async () => (await t.look(id)).body
  assert.deepEqual([(await looked()).looking, await t.quiet()], [false, []])
  t.clock.advance(26_000)
  await t.beat()
  const both = await Promise.all([looked(), looked()])
  assert.deepEqual([both.map(one => one.looking), await t.quiet()], [[true, true], ['queued']])
  await t.answer((await t.beat())[0], { state: 'merged' })
  assert.equal((await t.delivery())?.pullRequest?.state, 'merged')
  t.clock.advance(MINUTE)
  assert.deepEqual([(await looked()).looking, await t.quiet()], [false, ['done']])
})

test('a look that says nothing new writes nothing, and the next one says when it was', async () => {
  const t = await counted()
  const [before, known] = [await t.writes(), await t.delivery()]
  t.clock.advance(MINUTE)
  await t.beat()
  await t.look(known!.id)
  await t.answer((await t.beat())[0])
  const at = t.clock.now().toISOString()
  assert.deepEqual([(await t.look(known!.id)).body, await t.writes(), await t.delivery()], [{ checkedAt: at, looking: false }, before, known])
})

test('a look starts nothing for an offline or paused computer, or when the Factory is off, and a stranger finds nothing', async () => {
  const t = await pulls()
  const { id } = (await t.delivery())!
  const seen = (await t.delivery())?.pullRequest?.seenAt
  t.clock.advance(10 * MINUTE)
  assert.deepEqual((await t.look(id)).body, { checkedAt: seen, looking: false })
  await t.beat()
  await t.machines.setPaused(t.accountId, t.desk.machineId, true)
  assert.equal((await t.look(id)).body.looking, false)
  await t.machines.setPaused(t.accountId, t.desk.machineId, false)
  await t.turn(t.person, false)
  assert.equal((await t.look(id)).status, 403)
  await t.turn(t.person, true)
  assert.equal((await t.look(id, await t.someone('lan@example.com'))).status, 404)
  assert.deepEqual(await t.quiet(), [])
})

test('looks that fail come further apart, and the third says why', async () => {
  const t = await pulls()
  const { id } = (await t.delivery())!
  const said = []
  for (const seconds of [26, 51, 101]) {
    t.clock.advance((seconds - 2) * 1000)
    await t.beat()
    assert.equal((await t.look(id)).body.looking, false)
    t.clock.advance(2000)
    assert.equal((await t.look(id)).body.looking, true)
    await t.fail((await t.beat())[0], 'github_unreachable')
    said.push((await t.delivery())?.unseen?.reason)
  }
  assert.deepEqual(said, [undefined, undefined, 'github_unreachable'])
})

test('a good pull request state is kept, a bad field is dropped, and the same answer writes nothing', async () => {
  const t = await counted()
  const before = await t.writes()
  const failing = [
    ...Array.from({ length: 12 }, (_, i) => ({ name: `n${String(i).padStart(2, '0')}`, url: i === 3 ? 'http://nope.example' : `https://github.com/acme/app/runs/${i}` })),
    { name: '', url: 'https://github.com/acme/app/runs/empty' },
    { name: 'ok', url: 'javascript:alert(1)' },
  ]
  const checks = { state: 'failed' as const, passed: 3, failed: 12, waiting: 0, failing }
  await t.answer(await t.next(), { merge: 'conflicts', review: 'changes_requested', draft: false as unknown as true, checks: { state: 'passed' } as unknown as PullRequest['checks'] })
  const dropped = (await t.delivery())?.pullRequest
  assert.equal(dropped?.merge, 'conflicts')
  assert.equal(dropped?.review, 'changes_requested')
  assert.equal(dropped?.draft, undefined)
  assert.equal(dropped?.checks, undefined)
  assert.equal((await t.delivery())?.unseen, undefined)
  assert.equal(await t.writes(), before + 1)
  await t.answer(await t.next(), { merge: 'conflicts', review: 'changes_requested', checks })
  const kept = (await t.delivery())?.pullRequest?.checks
  assert.equal(kept?.state, 'failed')
  assert.deepEqual(kept && 'failing' in kept ? kept.failing.map(one => one.name) : [], ['n00', 'n01', 'n02', 'n03', 'n04', 'n05', 'n06', 'n07', 'n08', 'n09'])
  assert.equal(kept && 'failing' in kept ? kept.failing[3]?.url : 'kept', undefined)
  assert.equal(kept && 'failing' in kept ? kept.failing[0]?.url : '', 'https://github.com/acme/app/runs/0')
  const written = await t.writes()
  await t.answer(await t.next(), { merge: 'conflicts', review: 'changes_requested', checks })
  assert.equal(await t.writes(), written)
  await t.answer(await t.next(), { merge: 'conflicts', review: 'changes_requested' })
  assert.equal((await t.delivery())?.pullRequest?.checks, undefined)
  assert.equal(await t.writes(), written + 1)
})

test('a look that could not read the checks keeps what is known of the same commit, and forgets it for a new one', async () => {
  const t = await counted()
  const checks = { state: 'failed' as const, passed: 3, failed: 1, waiting: 0, failing: [{ name: 'Lint' }] }
  await t.answer(await t.next(), { merge: 'conflicts', review: 'changes_requested', checks })
  const written = await t.writes()
  await t.answer(await t.next())
  const kept = (await t.delivery())?.pullRequest
  assert.deepEqual([kept?.merge, kept?.review, kept?.checks], ['conflicts', 'changes_requested', checks])
  assert.equal(await t.writes(), written)
  await t.answer(await t.next(), { head: 'c'.repeat(40) })
  const newer = (await t.delivery())?.pullRequest
  assert.deepEqual([newer?.merge, newer?.review, newer?.checks], [undefined, undefined, undefined])
})

test('the hourly limit in GitHub’s own words is named, and gives way, like the computer’s sentence for it', async () => {
  const t = await counted()
  for (let i = 0; i < 3; i++) await t.fail(await t.next(), 'pull_request_refused', "GitHub couldn't answer about kestrel/client-portal. GraphQL: API rate limit already exceeded for user ID 1.")
  assert.equal((await t.delivery())?.unseen?.error, LIMIT_SAVED)
  await t.fail(await t.next(), 'pull_request_refused', CANT_SEE)
  assert.equal((await t.delivery())?.unseen?.error, CANT_SEE)
})

test('an automatic check of a known target waits for a runner that reports it', async () => {
  const t = await pulls({ delivered: false })
  await t.deliverAs('d1', { target: 'main', seenAt: t.clock.now().toISOString() })
  await t.waiting()
  t.clock.advance(5 * MINUTE)
  const old = () => t.desk.claim([], { version: '0.2.260' })
  assert.deepEqual(await old(), [])
  await t.round()
  assert.deepEqual(await old(), [])
  const [run] = await t.beat()
  assert.ok(run?.work?.action === 'deliver' && run.work.quiet && run.work.needsTarget)
  await t.answer(run, { state: 'merged' })
  assert.equal((await t.delivery())?.pullRequest?.state, 'open')
})
