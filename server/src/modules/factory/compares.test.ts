import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { FitsUnknown, WorkDelivery, WorkSpec } from '../../../../shared/index.ts'
import { HttpError } from '../../platform/index.ts'
import type { RunSpec } from '../machines/index.ts'
import { COMPARES_FROM, oneBefore, SHARED_REPORT } from '../machines/testing/install.ts'
import { setStarter } from '../runs/testing/kept.ts'
import { evidence, HEAD, REPO } from './testing/builds.ts'
import { pullRequest } from './testing/deliveries.ts'
import { setupPresses } from './testing/presses.ts'
import { factoryMember, giveDeskTo, jobsOf } from './testing/twoPeople.ts'

type Compare = Extract<WorkSpec, { action: 'compare' }>

const MAIN = 'c'.repeat(40)
const NEWER = 'e'.repeat(40)
const MINUTE = 60_000

const unknown = (why: FitsUnknown) => ({ answer: 'unknown', branch: 'main', why })

const compareOf = (specs: RunSpec[]): { spec: RunSpec; work: Compare } | null => {
  const found = specs.filter(one => one.work?.action === 'compare')
  assert.ok(found.length <= 1)
  return found[0] ? { spec: found[0], work: found[0].work as Compare } : null
}

async function bench(count = 1, { paired = true } = {}) {
  const s = await setupPresses()
  const { clock, db } = s.platform
  const start = s.runs.start.bind(s.runs)
  const made: string[] = []
  s.runs.start = async (...input) => {
    const run = await start(...input)
    if (run.work?.action === 'compare') made.push(run.id)
    return run
  }
  const runsMade = () => made.length
  const press = async (id: string) => assert.equal((await s.post(`/factory/work-orders/${id}/attempts`, { pick: s.pick, anyway: true })).status, 200)
  const buildAgain = async (id: string, running: string[] = []) => {
    assert.equal((await s.decide(id)).status, 200)
    await press(id)
    const [run] = (await s.desk.claim(running)).filter(one => one.work?.action === 'build')
    assert.ok(run?.work?.action === 'build' && run.work.branch)
    assert.equal(await s.desk.report(run, [{ seq: 1, type: 'done', text: 'Done.', evidence: evidence({ branch: run.work.branch, head: NEWER }) }]), 200)
    assert.equal(await s.stage(id), 'review')
  }
  const open = await s.review(count)
  const first = open[0] ?? ''
  const allOf = async (id = first) => (await s.orderOf(id)).data.fits ?? null
  const fitsOf = async (id = first) => {
    const { others: _others, wait: _wait, ...fits } = (await allOf(id)) ?? {}
    return 'attempt' in fits && (fits.main || fits.old) ? fits : null
  }
  const handed = async (version = '9.0.0') => compareOf(await s.desk.claim([], { version }))
  const round = async (version?: string) => {
    await s.desk.claim([], { version: version ?? '9.0.0' })
    await s.askGitHub()
    return handed(version)
  }
  const later = async (minutes: number) => {
    clock.advance(minutes * MINUTE)
    return round()
  }
  const answer = ({ spec, work }: NonNullable<Awaited<ReturnType<typeof handed>>>, fits: object = { answer: 'yes', branch: 'main', commit: MAIN }, pair: (key: string, other: string) => object = () => ({ answer: 'yes' }), on: Pick<typeof s.desk, 'report'> = s.desk) =>
    on.report(spec, [{ seq: 1, type: 'done', text: '', compared: { results: work.results.map(({ key, attempt, commit, with: others }) => ({ key, attempt, commit, fits, ...(others && { others: others.map(other => ({ key: other, ...pair(key, other) })) }) })) } }])
  const fail = ({ spec }: NonNullable<Awaited<ReturnType<typeof handed>>>, reason = 'timed_out') => s.desk.report(spec, [{ seq: 1, type: 'failed', error: 'It took too long.', reason }])
  const moveOn = async (id: string) => {
    assert.equal((await s.decide(id, { decision: 'accepted', acceptUnproved: true, note: '' })).status, 200)
    await s.post(`/factory/attempts/${id}:1/deliver`)
    const [run] = await s.desk.claim()
    assert.ok(run?.work?.action === 'deliver')
    await s.desk.report(run, [{ seq: 1, type: 'done', text: 'Open.', pullRequest: pullRequest({ branch: run.work.branch, head: 'f'.repeat(40), seenAt: clock.now().toISOString() }) }])
  }
  const merge = async () => s.see(await s.open(), 'merged')
  const mergeAlso = async (id: string) => {
    assert.equal((await s.decide(id, { decision: 'accepted', acceptUnproved: true, note: '' })).status, 200)
    const { body } = await s.post<{ delivery: WorkDelivery }>(`/factory/attempts/${id}:1/deliver`)
    const [run] = (await s.desk.claim()).filter(one => one.work?.action === 'deliver')
    assert.ok(run?.work?.action === 'deliver')
    await s.desk.report(run, [{ seq: 1, type: 'done', text: 'Merged.', pullRequest: pullRequest({ branch: run.work.branch, state: 'merged', seenAt: clock.now().toISOString() }) }])
    return body.delivery
  }
  const row = async () => (await db.query<{ due_at: Date | null; misses: number; run: string | null }>('select due_at, misses, run from factory_compares')).rows[0]
  const minutesLeft = async () => {
    const due = (await row())?.due_at
    return due ? Math.round((due.getTime() - clock.now().getTime()) / MINUTE) : null
  }
  if (paired && count > 1) {
    const out = await round()
    assert.ok(out)
    assert.equal(await answer(out, unknown('not_fetched')), 200)
    made.length = 0
  }
  return { ...s, clock, first, results: open, allOf, fitsOf, handed, round, later, answer, fail, moveOn, merge, mergeAlso, press, buildAgain, made, runsMade, row, minutesLeft }
}

test('after a merge the results that wait in the same repository are compared again, and the answer names its two commits', async () => {
  const s = await bench(2)
  assert.deepEqual([await s.fitsOf(), await s.round()], [null, null])
  const updated = (await s.orderOf(s.first)).data.updatedAt
  await s.merge()
  const since = s.clock.now().toISOString()
  for (const id of s.results) assert.deepEqual(await s.fitsOf(id), { attempt: `${id}:1`, head: HEAD, main: null, old: { since, merged: s.id } })
  const out = await s.round()
  assert.ok(out)
  assert.deepEqual([out.work.repository, out.work.quiet, out.work.results.toSorted((a, b) => a.key.localeCompare(b.key))], [REPO, true, s.results.map((order, i) => ({ order, key: `WO-${i + 2}`, attempt: 1, commit: HEAD }))])
  assert.equal(await s.answer(out, { answer: 'no', branch: 'main', commit: MAIN, files: ['src/a.ts'] }), 200)
  for (const id of s.results) assert.deepEqual(await s.fitsOf(id), { attempt: `${id}:1`, head: HEAD, main: { answer: 'no', branch: 'main', commit: MAIN, files: ['src/a.ts'], at: s.clock.now().toISOString() } })
  const { stage, updatedAt } = (await s.orderOf(s.first)).data
  assert.deepEqual([stage, updatedAt], ['review', updated], 'the order keeps its stage and its place in a list')
  assert.equal(await s.later(24 * 60), null)
  assert.equal(s.runsMade(), 1)
})

test('while building is open to everybody, a result of an account that no list names is compared', async () => {
  const s = await bench()
  s.mayBuild(s.person, false)
  s.platform.config.factoryBuilders = 'all'
  await s.merge()
  assert.ok(await s.round())
})

test('comparisons wait without retrying while their computer is shared', async () => {
  const s = await bench(2, { paired: false })
  const { accountId } = s.person
  const { machineId } = s.desk
  s.platform.config.ownSourcesFor = { mode: 'on', accounts: new Set() }
  await s.desk.claim([], SHARED_REPORT)
  assert.equal(await s.machines.setAudience(accountId, machineId, 'workspace', null), true)
  const start = s.runs.start
  let asked = 0
  s.runs.start = async (...args) => {
    if (args[1].work?.action === 'compare') asked++
    return start(...args)
  }
  assert.equal(await s.round(), null)
  assert.deepEqual([asked, await s.minutesLeft(), (await s.row())?.run], [0, null, null])
  for (const id of s.results) assert.equal((await s.allOf(id))?.wait, 'shared_compare')
  const writes = await Promise.all(s.results.map(id => s.orderOf(id)))
  assert.equal(await s.later(10), null)
  assert.equal(asked, 0)
  assert.deepEqual(await Promise.all(s.results.map(id => s.orderOf(id))), writes)
  assert.equal(await s.machines.setAudience(accountId, machineId, 'person', null), true)
  await s.platform.outbox.drain()
  const job = await s.round()
  assert.ok(job)
  assert.equal(asked, 1)
  assert.equal(await s.answer(job), 200)
  for (const id of s.results) assert.equal((await s.allOf(id))?.wait, undefined)
})

test('an answer that was asked for before the last merge leaves the result marked as old, and it is asked again', async () => {
  const s = await bench(2)
  const [first = '', second = ''] = s.results
  await s.merge()
  const out = await s.round()
  assert.ok(out)
  await s.mergeAlso(second)
  assert.equal(await s.answer(out), 200)
  const fits = await s.fitsOf(first)
  assert.deepEqual([fits?.main?.answer, fits?.old?.merged], ['yes', second])
  assert.equal(await s.fitsOf(second), null, 'a merged result keeps no answer')
  const again = await s.round()
  assert.deepEqual(again?.work.results.map(one => one.order), [first])
  assert.equal(await s.answer(again!), 200)
  assert.equal((await s.fitsOf(first))?.old, undefined)
})

test('an answer about an attempt that was replaced meanwhile is dropped, and so is what was known about it', async () => {
  const s = await bench()
  await s.merge()
  const out = await s.round()
  assert.ok(out)
  assert.equal((await s.decide(s.first)).status, 200)
  assert.equal(await s.fitsOf(), null)
  assert.equal(await s.answer(out), 200)
  assert.equal(await s.fitsOf(), null)
})

test('a canceled result keeps no answer', async () => {
  const s = await bench()
  await s.merge()
  assert.ok(await s.fitsOf())
  assert.equal((await s.post(`/factory/work-orders/${s.first}/cancel`)).status, 200)
  assert.deepEqual([await s.fitsOf(), await s.round(), await s.minutesLeft()], [null, null, null])
})

test('an accepted result that isn’t merged is still compared', async () => {
  const s = await bench()
  assert.equal((await s.decide(s.first, { decision: 'accepted', acceptUnproved: true, note: '' })).status, 200)
  await s.merge()
  assert.deepEqual((await s.round())?.work.results.map(one => one.order), [s.first])
})

test('several merges while the computer is off give one comparison when it is back', async () => {
  const s = await bench(4)
  await s.merge()
  for (const id of s.results.slice(1)) await s.mergeAlso(id)
  for (let i = 0; i < 60; i++) {
    s.clock.advance(MINUTE)
    await s.askGitHub()
  }
  assert.equal(s.runsMade(), 0)
  const out = await s.round()
  assert.ok(out)
  assert.equal(await s.answer(out), 200)
  assert.deepEqual([await s.round(), s.runsMade()], [null, 1])
  assert.equal((await s.fitsOf())?.old, undefined)
})

test('a comparison that fails is asked again after 5, 10 and 20 minutes, and in the end waits for the next merge', async () => {
  const s = await bench(2)
  await s.merge()
  const waits: (number | null)[] = []
  let out = await s.round()
  for (let i = 0; i < 9; i++) {
    assert.ok(out, String(i))
    await s.fail(out)
    const left = await s.minutesLeft()
    waits.push(left)
    if (left !== null) {
      assert.equal(await s.later(left - 1), null)
      out = await s.later(1)
    }
  }
  assert.deepEqual(waits, [5, 10, 20, 40, 80, 160, 320, 360, null])
  assert.equal((await s.fitsOf())?.old?.why, 'failed')
  await s.mergeAlso(s.results[1] ?? '')
  assert.ok(await s.round())
})

test('while main can’t be read the old answer stays and says so, and the comparison is tried again', async () => {
  const s = await bench()
  await s.merge()
  await s.answer((await s.round())!, unknown('not_fetched'))
  const fits = await s.fitsOf()
  assert.deepEqual([fits?.main, fits?.old?.why, await s.minutesLeft()], [null, 'not_fetched', 5])
  await s.answer((await s.later(5))!)
  const after = await s.fitsOf()
  assert.deepEqual([after?.main?.answer, after?.old], ['yes', undefined])
})

test('while main can’t be read every open result keeps its earlier answer and is tried again, also beside one whose commit is gone', async () => {
  const s = await bench(3)
  const [first = '', second = '', third = ''] = s.results
  await s.merge()
  await s.answer((await s.round())!, { answer: 'no', branch: 'main', commit: MAIN, files: ['src/a.ts'] })
  const earlier = (await s.fitsOf(second))?.main
  assert.equal(earlier?.answer, 'no')
  await s.mergeAlso(third)
  const out = await s.round()
  assert.ok(out)
  const said = out.work.results.map(({ key, attempt, commit, order }) => ({ key, attempt, commit, fits: unknown(order === first ? 'gone' : 'not_fetched') }))
  assert.equal(await s.desk.report(out.spec, [{ seq: 1, type: 'done', text: '', compared: { results: said } }]), 200)
  for (const id of [first, second]) {
    const fits = await s.fitsOf(id)
    assert.deepEqual([fits?.main, fits?.old?.merged, fits?.old?.why], [earlier, third, 'not_fetched'])
  }
  assert.equal(await s.minutesLeft(), 5)
})

test('a comparison that is stopped each time is asked for again a limited number of times', async () => {
  const s = await bench()
  await s.merge()
  let out = await s.round()
  for (let i = 0; i < 9; i++) {
    assert.ok(out, String(i))
    await s.settle(s.runs.stop(s.person.accountId, out.spec.id))
    await s.desk.report(out.spec, [{ seq: 1, type: 'stopped' }])
    const left = await s.minutesLeft()
    if (left !== null) out = await s.later(left)
  }
  assert.deepEqual([s.runsMade(), await s.minutesLeft(), await s.later(24 * 60), (await s.fitsOf())?.old?.why], [9, null, null, 'failed'])
})

test('a commit that is gone from the computer is said, and not asked for again', async () => {
  const s = await bench()
  await s.merge()
  await s.answer((await s.round())!, unknown('gone'))
  const fits = await s.fitsOf()
  assert.deepEqual([fits?.main, fits?.old, await s.minutesLeft()], [unknown('gone'), undefined, null])
})

test('a computer with an older Legan gets no request, says why, and is asked once it is newer', async () => {
  const s = await bench()
  await s.merge()
  assert.equal(await s.round(oneBefore(COMPARES_FROM)), null)
  assert.deepEqual([s.runsMade(), (await s.fitsOf())?.old?.why], [0, 'runner_outdated'])
  assert.ok(await s.later(5))
})

test('a removed computer gets no request, and the result says why', async () => {
  const s = await bench()
  await s.merge()
  await s.settle(s.machines.revoke(s.person.accountId, s.desk.machineId))
  await s.askGitHub()
  assert.deepEqual([s.runsMade(), (await s.fitsOf())?.old?.why, await s.minutesLeft()], [0, 'machine_revoked', null])
})

test('nothing is asked while the Factory is off or builds are closed, and it goes on after', async () => {
  const s = await bench()
  await s.merge()
  await s.turn(s.person, false)
  assert.equal(await s.round(), null)
  await s.turn(s.person, true)
  s.mayBuild(s.person, false)
  assert.equal(await s.round(), null)
  assert.equal(s.runsMade(), 0)
  s.mayBuild(s.person, true)
  assert.ok(await s.round())
})

test('a result whose pull request got newer commits is not compared, and says so', async () => {
  const s = await bench()
  const [other] = await s.review(1)
  await s.moveOn(s.first)
  await s.merge()
  const out = await s.round()
  assert.deepEqual(out?.work.results.map(one => one.order), [other])
  assert.equal((await s.fitsOf())?.old?.why, 'branch_moved')
})

test('a result with newer commits says so also when nothing is left to compare', async () => {
  const s = await bench()
  await s.moveOn(s.first)
  await s.merge()
  assert.equal(await s.round(), null)
  assert.deepEqual([s.runsMade(), (await s.fitsOf())?.old?.why, await s.minutesLeft()], [0, 'branch_moved', null])
})

test('on a computer with an older Legan each result says its own reason', async () => {
  const s = await bench()
  const [other = ''] = await s.review(1)
  await s.moveOn(s.first)
  await s.merge()
  assert.equal(await s.round(oneBefore(COMPARES_FROM)), null)
  assert.deepEqual([s.runsMade(), (await s.fitsOf())?.old?.why, (await s.fitsOf(other))?.old?.why, await s.minutesLeft()], [0, 'branch_moved', 'runner_outdated', 5])
})

test('only the 20 newest results of a computer are compared, and the others say so', async () => {
  const s = await bench(21)
  await s.merge()
  const out = await s.round()
  assert.equal(out?.work.results.length, 20)
  const left = s.results.filter(id => !out?.work.results.some(one => one.order === id))
  assert.equal(left.length, 1)
  assert.equal((await s.fitsOf(left[0]))?.old?.why, 'too_many')
})

test('a conflict that a comparison finds stops neither Accept nor Deliver, and no agent and no pull request is told about it', async () => {
  const s = await bench(2)
  await s.merge()
  const out = await s.round()
  assert.ok(out)
  await s.answer(out, { answer: 'no', branch: 'trunk-of-theirs', commit: MAIN, files: ['src/collides.ts'] })
  const [first = '', second = ''] = s.results
  assert.equal((await s.decide(first, { decision: 'accepted', acceptUnproved: true, note: '' })).status, 200)
  const preview = await s.call(s.person, 'GET', `/factory/attempts/${first}:1/pull-request`)
  assert.equal((await s.post(`/factory/attempts/${first}:1/deliver`)).status, 200)
  assert.equal((await s.decide(second)).status, 200)
  assert.equal((await s.post(`/factory/work-orders/${second}/attempts`, { pick: s.pick, anyway: true })).status, 200)
  const runs = await s.desk.claim()
  assert.deepEqual(runs.map(run => run.work?.action).toSorted(), ['build', 'deliver'])
  const told = JSON.stringify([preview, runs.map(({ work, prompt }) => [work, prompt])])
  for (const word of ['trunk-of-theirs', MAIN, 'collides']) assert.ok(!told.includes(word), word)
})

test('a comparison counts nowhere as a delivery: orders keep their stage, and can be canceled and delivered while it waits and while it runs', async () => {
  const s = await bench(4)
  const [reviewed = '', accepted = '', canceled = '', later = ''] = s.results
  for (const id of [accepted, later]) assert.equal((await s.decide(id, { decision: 'accepted', acceptUnproved: true, note: '' })).status, 200)
  await s.merge()
  const deliveries = async () => (await s.records.snapshot(s.person.accountId)).records.filter(one => one.collection === 'workDeliveries').length
  const known = await deliveries()
  const seen = async () => {
    assert.deepEqual((await s.runs.latest(s.person.accountId)).filter(run => s.made.includes(run.id)), [])
    assert.equal(await deliveries(), known)
    return Promise.all([reviewed, accepted].map(async id => {
      const { stage, latestDelivery } = (await s.orderOf(id)).data
      return [stage, latestDelivery ?? null]
    }))
  }
  const untouched = [['review', null], ['accepted', null]]
  const cancel = async (id: string) => (await s.post(`/factory/work-orders/${id}/cancel`)).status

  await s.desk.claim([], { version: '9.0.0' })
  await s.askGitHub()
  assert.equal(s.runsMade(), 1)
  assert.deepEqual([await seen(), await cancel(canceled)], [untouched, 200])

  const out = await s.handed()
  assert.ok(out)
  assert.equal(await s.desk.report(out.spec, [{ seq: 1, type: 'started' }]), 200)
  assert.deepEqual([await seen(), await cancel(later)], [untouched, 200])
  assert.equal((await s.post(`/factory/attempts/${accepted}:1/deliver`)).status, 200)
  const [run, ...rest] = await s.desk.claim([out.spec.id])
  assert.ok(run?.work?.action === 'deliver')
  assert.deepEqual([rest.length, await s.stage(accepted)], [0, 'delivering'])
  await s.desk.report(run, [{ seq: 1, type: 'done', text: 'Open.', pullRequest: pullRequest({ branch: run.work.branch, seenAt: s.clock.now().toISOString() }) }])
  assert.equal(await s.stage(accepted), 'delivered')
})

test('a work order that has no room left for an answer never stops a merge from being recorded', async () => {
  const s = await bench(2, { paired: false })
  const [full = '', other = ''] = s.results
  const { data } = await s.orderOf(full)
  const outOfScope = 'x'.repeat(999_950 - Buffer.byteLength(JSON.stringify({ ...data, outOfScope: '' })))
  const [kept] = await s.records.mutate(s.person.accountId, 'server:factory', [{ mutationId: 'factory:full', collection: 'workOrders', id: full, op: 'patch', data: { outOfScope } }])
  assert.equal(kept?.status, 'applied')
  await s.merge()
  assert.equal((await s.orderOf(s.id)).data.stage, 'delivered')
  assert.equal(await s.answer((await s.round())!), 200)
  assert.deepEqual([await s.fitsOf(full), (await s.fitsOf(other))?.main?.answer, await s.minutesLeft()], [null, 'yes', null])
})

const askedPairs = ({ results }: Compare) => results.flatMap(one => (one.with ?? []).map(other => [one.key, other].toSorted().join(' '))).toSorted()

async function inTwoProjects(s: Awaited<ReturnType<typeof bench>>, team?: string) {
  const [one = '', two = ''] = s.results
  assert.equal((await s.sync(s.person, { mutationId: 'other-project', collection: 'projects', id: 'another', op: 'put', data: { name: 'Another project', ...(team && { team }) } }))?.status, 'applied')
  const [moved] = await s.records.mutate(s.person.accountId, 'server:factory', [{
    mutationId: 'factory:move-to-project', collection: 'workOrders', id: two, op: 'patch', data: { project: 'another' },
  }])
  assert.equal(moved?.status, 'applied')
  return [one, two] as const
}

test('a person on their own sees the comparison between their projects in one repository', async () => {
  const s = await bench(2, { paired: false })
  const [one, two] = await inTwoProjects(s)
  const job = await s.round()
  assert.ok(job)
  assert.deepEqual(askedPairs(job.work), ['WO-1 WO-2', 'WO-1 WO-3', 'WO-2 WO-3'])
  assert.equal(await s.answer(job), 200)
  assert.deepEqual((await s.allOf(one))?.others?.map(result => result.order).toSorted(), [s.id, two].toSorted())
  assert.deepEqual((await s.allOf(two))?.others?.map(result => result.order).toSorted(), [s.id, one].toSorted())
})

test('a comparison shows the pair only to a reader who may open both projects', async () => {
  const s = await bench(2, { paired: false })
  const member = await s.someone('member@example.com', 'their-project')
  await factoryMember(s, member.accountId)
  Object.assign(member.headers, { 'x-legan-workspace': s.person.accountId })
  assert.equal((await s.sync(s.person, { mutationId: 'private-team', collection: 'teams', id: 'private', op: 'put', data: { name: 'Private team', access: 'private', members: [s.person.accountId] } }))?.status, 'applied')
  const [one, two] = await inTwoProjects(s, 'private')
  const job = await s.round()
  assert.ok(job)
  assert.equal(await s.answer(job, undefined, (a, b) => [a, b].includes('WO-3') ? { answer: 'no', files: ['private.ts'] } : { answer: 'yes' }), 200)
  const fits = await s.allOf(one)
  assert.ok(fits?.others)
  assert.ok(fits.others.some(result => result.order === two && result.answer === 'no' && result.files.includes('private.ts')))
  const since = s.clock.now().toISOString()
  const [saved] = await s.records.mutate(s.person.accountId, 'server:factory', [{
    mutationId: 'factory:stale-comparison', collection: 'workOrders', id: one, op: 'patch', data: { fits: { ...fits, old: { since, merged: two } } },
  }])
  assert.equal(saved?.status, 'applied')
  assert.equal((await s.allOf(one))?.old?.merged, two)
  const visible = await s.record(member, 'workOrders', one)
  assert.deepEqual(visible?.data?.['fits'], { ...fits, old: { since }, others: fits.others.filter(result => result.order === s.id) })
  assert.equal(await s.record(member, 'workOrders', two), undefined)
})

test('results that wait are compared with each other, each pair once, and both keep the answer', async () => {
  const s = await bench(3, { paired: false })
  const [a = '', b = '', c = ''] = s.results
  const out = await s.round()
  assert.ok(out)
  assert.deepEqual(askedPairs(out.work), ['WO-1 WO-2', 'WO-1 WO-3', 'WO-1 WO-4', 'WO-2 WO-3', 'WO-2 WO-4', 'WO-3 WO-4'])
  await s.answer(out, unknown('failed'), (one, other) => [one, other].some(key => key === 'WO-4' || key === 'WO-1') ? { answer: 'yes' } : { answer: 'no', files: ['src/a.ts'], more: 2 })
  const at = s.clock.now().toISOString()
  const said = async (id: string) => new Map((await s.allOf(id))?.others?.map(({ order, ...rest }) => [order, rest]))
  const conflict = { answer: 'no', files: ['src/a.ts'], more: 2, head: HEAD, at }
  assert.deepEqual((await said(a)).get(b), { ...conflict, attempt: `${b}:1` })
  assert.deepEqual((await said(b)).get(a), { ...conflict, attempt: `${a}:1` })
  assert.deepEqual([...(await said(c))].map(([order, { answer }]) => [order, answer]).toSorted(), [[s.id, 'yes'], [a, 'yes'], [b, 'yes']].toSorted())
  assert.equal((await s.allOf(a))?.main, null, 'the answer from the end of the build stays the one that is shown')
  assert.deepEqual([await s.later(24 * 60), s.runsMade()], [null, 1])
})

test('a new result asks only for its own pairs, and a merge asks for none that are known', async () => {
  const s = await bench(2)
  await s.review(1)
  const out = await s.round()
  assert.ok(out)
  assert.deepEqual(askedPairs(out.work), ['WO-1 WO-4', 'WO-2 WO-4', 'WO-3 WO-4'])
  await s.answer(out)
  assert.equal((await s.allOf())?.main?.answer, 'yes', 'the results that waited get a new answer about main too')
  await s.merge()
  const again = await s.round()
  assert.ok(again)
  assert.deepEqual([again.work.results.length, askedPairs(again.work)], [3, []])
  await s.answer(again)
  assert.deepEqual((await s.allOf())?.others?.length, 2)
})

test('an answer about a pair of which one was replaced meanwhile is kept by neither', async () => {
  const s = await bench(3, { paired: false })
  const [a = '', b = '', c = ''] = s.results
  const out = await s.round()
  assert.ok(out)
  assert.equal((await s.decide(b)).status, 200)
  await s.answer(out)
  assert.deepEqual((await s.allOf(a))?.others?.map(one => one.order).toSorted(), [s.id, c].toSorted())
  assert.equal(await s.allOf(b), null)
})

test('a pair is answered also while main can’t be read, and an old answer about main stays old', async () => {
  const s = await bench(2, { paired: false })
  await s.merge()
  const out = await s.round()
  assert.ok(out)
  await s.answer(out, unknown('not_fetched'), () => ({ answer: 'no', files: ['src/a.ts'] }))
  const fits = await s.allOf()
  assert.deepEqual([fits?.others?.map(one => one.answer), fits?.old?.why, await s.minutesLeft()], [['no'], 'not_fetched', 5])
  assert.deepEqual(askedPairs((await s.later(5))!.work), [])
})

const others = async (s: Awaited<ReturnType<typeof bench>>, id: string) => (await s.allOf(id))?.others?.map(one => [one.order, one.attempt, one.head]) ?? []

test('a result that is built again during a comparison gets no answer about its earlier commit, and is compared again', async () => {
  const s = await bench(2, { paired: false })
  const [a = '', b = ''] = s.results
  const out = await s.round()
  assert.ok(out)
  await s.buildAgain(b, [out.spec.id])
  assert.equal(await s.answer(out), 200)
  assert.deepEqual([await others(s, a), await others(s, b)], [[[s.id, `${s.id}:1`, HEAD]], []])
  const again = await s.round()
  assert.ok(again)
  assert.deepEqual(askedPairs(again.work), ['WO-1 WO-3', 'WO-2 WO-3'])
  assert.equal(again.work.results.find(one => one.order === b)?.commit, NEWER)
  await s.answer(again)
  assert.deepEqual((await others(s, a)).toSorted(), [[s.id, `${s.id}:1`, HEAD], [b, `${b}:2`, NEWER]].toSorted())
})

test('what was known about a pair is dropped once the other result is built again', async () => {
  const s = await bench(2)
  const [a = '', b = ''] = s.results
  assert.equal((await others(s, a)).length, 2)
  await s.merge()
  const out = await s.round()
  assert.ok(out)
  assert.deepEqual(askedPairs(out.work), [])
  await s.buildAgain(b, [out.spec.id])
  assert.equal(await s.answer(out), 200)
  assert.deepEqual(await others(s, a), [])
  assert.deepEqual(askedPairs((await s.round())!.work), ['WO-2 WO-3'])
})

test('an answer about a pair is not kept once the pull request of the other result got newer commits', async () => {
  const s = await bench(2, { paired: false })
  const [a = '', b = ''] = s.results
  assert.equal((await s.decide(b, { decision: 'accepted', acceptUnproved: true, note: '' })).status, 200)
  const { body } = await s.post<{ delivery: WorkDelivery }>(`/factory/attempts/${b}:1/deliver`)
  const [run] = await s.desk.claim()
  assert.ok(run?.work?.action === 'deliver')
  const { branch } = run.work
  const pulled = (head: string) => pullRequest({ branch, head, seenAt: s.clock.now().toISOString() })
  await s.desk.report(run, [{ seq: 1, type: 'done', text: 'Open.', pullRequest: pulled(HEAD) }])
  const out = await s.round()
  assert.ok(out)
  assert.deepEqual(askedPairs(out.work), ['WO-1 WO-2', 'WO-1 WO-3', 'WO-2 WO-3'])
  assert.equal((await s.post(`/factory/deliveries/${body.delivery.id}/refresh`)).status, 200)
  const [look] = (await s.desk.claim([out.spec.id])).filter(one => one.work?.action === 'deliver')
  assert.ok(look)
  s.clock.advance(1000)
  await s.desk.report(look, [{ seq: 1, type: 'done', text: 'Seen.', pullRequest: pulled(NEWER) }])
  assert.equal(await s.answer(out), 200)
  assert.deepEqual(await others(s, a), [[s.id, `${s.id}:1`, HEAD]])
})

test('only a result that starts to wait asks for a comparison: a decision, a cancel and the start of a build ask for none', async () => {
  const s = await bench(3)
  const [accepted = '', changed = '', canceled = ''] = s.results
  assert.equal(await s.minutesLeft(), null)
  assert.equal((await s.decide(accepted, { decision: 'accepted', acceptUnproved: true, note: '' })).status, 200)
  assert.equal(await s.minutesLeft(), null)
  assert.equal((await s.post(`/factory/work-orders/${canceled}/cancel`)).status, 200)
  assert.equal(await s.minutesLeft(), null)
  assert.equal((await s.decide(changed)).status, 200)
  assert.equal(await s.minutesLeft(), null)
  await s.press(changed)
  assert.equal(await s.stage(changed), 'queued')
  assert.equal(await s.minutesLeft(), null)
})

type Bench = Awaited<ReturnType<typeof bench>>
type Linked = Bench['desk']

const YES = { answer: 'yes', branch: 'main', commit: MAIN }
const linkAgain = (s: Bench): Promise<Linked> => s.settle(s.computer(s.person, 'New desk', s.desk.token))

const roundOn = async (s: Bench, next: Linked) => {
  await next.claim()
  await s.askGitHub()
  return compareOf(await next.claim())
}

const mergeOn = async (s: Bench, next: Linked, delivery: string) => {
  assert.equal((await s.post(`/factory/deliveries/${delivery}/refresh`)).status, 200)
  const [look, ...more] = await next.claim()
  assert.ok(look?.work?.action === 'deliver')
  assert.deepEqual(more, [])
  s.clock.advance(1000)
  assert.equal(await next.report(look, [{ seq: 1, type: 'done', text: 'Merged.', pullRequest: pullRequest({ branch: look.work.branch, state: 'merged', seenAt: s.clock.now().toISOString() }) }]), 200)
}

for (const merged of ['before', 'after'] as const) {
  test(merged === 'before' ? 'a merge made before the computer is connected again still has the open results compared there' : 'a merge made after the computer is connected again has the open results compared there', async () => {
    const s = await bench(2)
    const delivery = await s.open()
    if (merged === 'before') await s.see(delivery, 'merged')
    const next = await linkAgain(s)
    assert.notEqual(next.machineId, s.desk.machineId)
    if (merged === 'after') await mergeOn(s, next, delivery)
    for (const id of s.results) assert.equal((await s.fitsOf(id))?.old?.merged, s.id)
    const out = await roundOn(s, next)
    assert.deepEqual(out?.work.results.map(one => one.order).toSorted(), s.results.toSorted())
    assert.equal(await s.answer(out!, YES, undefined, next), 200)
    for (const id of s.results) {
      const fits = await s.allOf(id)
      assert.deepEqual([fits?.main?.answer, fits?.old, fits?.wait], ['yes', undefined, undefined])
    }
    assert.deepEqual([await roundOn(s, next), s.runsMade()], [null, 1])
  })
}

test('a comparison that was running when its computer was connected again is asked for again there', async () => {
  const s = await bench()
  await s.merge()
  assert.ok(await s.round())
  const next = await linkAgain(s)
  assert.deepEqual([(await s.allOf())?.wait, (await s.fitsOf())?.old?.why], [undefined, undefined])
  s.clock.advance(5 * MINUTE)
  const out = await roundOn(s, next)
  assert.deepEqual(out?.work.results.map(one => one.order), [s.first])
  assert.equal(await s.answer(out!, YES, undefined, next), 200)
  const fits = await s.allOf()
  assert.deepEqual([fits?.main?.answer, fits?.old, fits?.wait, s.runsMade()], ['yes', undefined, undefined, 2])
})

test('a merge during a comparison on a computer that was connected again leaves the result marked as old, and it is asked again', async () => {
  const s = await bench(2)
  const [first = '', second = ''] = s.results
  await s.merge()
  const next = await linkAgain(s)
  const out = await roundOn(s, next)
  assert.ok(out)
  assert.equal((await s.decide(second, { decision: 'accepted', acceptUnproved: true, note: '' })).status, 200)
  assert.equal((await s.post(`/factory/attempts/${second}:1/deliver`)).status, 200)
  const [run] = await next.claim([out.spec.id])
  assert.ok(run?.work?.action === 'deliver')
  assert.equal(await next.report(run, [{ seq: 1, type: 'done', text: 'Merged.', pullRequest: pullRequest({ branch: run.work.branch, state: 'merged', seenAt: s.clock.now().toISOString() }) }]), 200)
  assert.equal(await s.answer(out, YES, undefined, next), 200)
  const fits = await s.fitsOf(first)
  assert.deepEqual([fits?.main?.answer, fits?.old?.merged], ['yes', second])
  const again = await roundOn(s, next)
  assert.deepEqual(again?.work.results.map(one => one.order), [first])
  assert.equal(await s.answer(again!, YES, undefined, next), 200)
  assert.deepEqual([(await s.fitsOf(first))?.old, s.runsMade()], [undefined, 2])
})

test('a result built after the computer was connected again is compared with the ones built there before', async () => {
  const s = await bench(2)
  const next = await linkAgain(s)
  const added = await s.add()
  assert.deepEqual((await s.pressAll([added])).body.press.started, [added])
  const [build, ...more] = await next.claim()
  assert.ok(build?.work?.action === 'build' && build.work.branch)
  assert.deepEqual(more, [])
  assert.equal(await next.report(build, [{ seq: 1, type: 'done', text: 'Done.', evidence: evidence({ branch: build.work.branch }) }]), 200)
  assert.deepEqual([(await s.attemptOf(s.first))?.target.machine, (await s.attemptOf(added))?.target.machine], [s.desk.machineId, next.machineId])
  const out = await roundOn(s, next)
  assert.deepEqual(out && askedPairs(out.work), ['WO-1 WO-4', 'WO-2 WO-4', 'WO-3 WO-4'])
  assert.equal(await s.answer(out!, YES, undefined, next), 200)
  assert.deepEqual((await others(s, added)).map(([order]) => order).toSorted(), [s.id, ...s.results].toSorted())
  assert.deepEqual([await roundOn(s, next), s.runsMade()], [null, 1])
})

for (const same of [true, false]) {
  test(same ? 'a comparison follows the computer of the person who started the build' : 'a comparison stops when the new entry of the computer belongs to someone else', async () => {
    const s = await bench()
    await s.merge()
    const next = await linkAgain(s)
    const starter = await factoryMember(s)
    await setStarter(s.platform.db, s.person.accountId, starter, { build: true })
    await giveDeskTo(s, starter)
    if (same) await giveDeskTo(s, starter, next.machineId)
    const out = await roundOn(s, next)
    const jobs = (await jobsOf(s, 'compare')).map(job => job.person)
    if (same) {
      assert.deepEqual([out?.work.results.map(one => one.order), jobs], [[s.first], [starter]])
      return
    }
    assert.deepEqual([out, jobs, (await s.fitsOf())?.old?.why, await s.minutesLeft()], [null, [], 'machine_revoked', null])
    s.clock.advance(30 * MINUTE)
    assert.deepEqual([await roundOn(s, next), s.runsMade()], [null, 0])
  })
}

const rowAt = (s: Bench, machine: string, due: number, misses = 0) =>
  s.platform.db.query(
    `insert into factory_compares (account_id, repository, machine, due_at, misses) values ($1, $2, $3, $4, $5)
     on conflict (account_id, repository, machine) do update set due_at = excluded.due_at, misses = excluded.misses`,
    [s.person.accountId, REPO, machine, new Date(s.clock.now().getTime() + due), misses],
  )

test('a look at open results ends when their comparison can’t start, and a later look asks for it again', { timeout: 60_000 }, async () => {
  const MOST_STARTS = 5
  const s = await bench()
  await s.merge()
  const next = await linkAgain(s)
  await rowAt(s, next.machineId, 0)
  await rowAt(s, s.desk.machineId, 1000)
  const { start } = s.runs
  let starts = 0
  s.runs.start = async (...input) => {
    if (input[1].work?.action !== 'compare') return start(...input)
    starts++
    s.clock.advance(1000)
    if (starts > MOST_STARTS) return start(...input)
    throw new HttpError(409, 'machine_paused', 'The computer is paused.')
  }
  assert.equal(await roundOn(s, next), null)
  assert.equal(starts, 1)
  s.runs.start = start
  s.clock.advance(MINUTE)
  assert.deepEqual((await roundOn(s, next))?.work.results.map(one => one.order), [s.first])
})

test('a computer that is connected again while Legan looks at open results still gets their comparison', async () => {
  const s = await bench()
  await s.merge()
  const { list } = s.machines
  const linked: Linked[] = []
  s.machines.list = async (...input) => {
    const found = await list(...input)
    s.machines.list = list
    linked.push(await linkAgain(s))
    return found
  }
  await s.askGitHub()
  const [next] = linked
  assert.ok(next)
  assert.deepEqual([(await s.allOf())?.wait, (await s.fitsOf())?.old?.why], [undefined, undefined])
  const early = compareOf(await next.claim())
  s.clock.advance(MINUTE)
  const out = early ?? await roundOn(s, next)
  assert.deepEqual(out?.work.results.map(one => one.order), [s.first])
})

for (const [first, before, present] of [['of the removed entry', 0, 60], ['of the present entry', 60, 0]] as const) {
  test(`a comparison handed to the present entry of a computer goes by the earlier time, here the one ${first}, and counts its failures anew`, async () => {
    const s = await bench()
    await s.merge()
    const next = await linkAgain(s)
    await rowAt(s, s.desk.machineId, before * MINUTE)
    await rowAt(s, next.machineId, present * MINUTE, 8)
    const out = await roundOn(s, next)
    assert.ok(out)
    assert.equal(await next.report(out.spec, [{ seq: 1, type: 'failed', error: 'It took too long.', reason: 'timed_out' }]), 200)
    const { rows } = await s.platform.db.query<{ due_at: Date | null; misses: number }>('select due_at, misses from factory_compares where machine = $1', [next.machineId])
    assert.deepEqual(rows, [{ due_at: new Date(s.clock.now().getTime() + 5 * MINUTE), misses: 1 }])
  })
}
