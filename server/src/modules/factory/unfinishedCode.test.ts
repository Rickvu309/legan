import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { RunSpec } from '../machines/index.ts'
import { ownedBy } from '../machines/testing/install.ts'
import { factoryMember } from './testing/twoPeople.ts'
import { evidence, HEAD, setupBuilds } from './testing/builds.ts'

const LEFT = 'd'.repeat(40)
const OTHER = 'e'.repeat(40)
const DAY = 24 * 60 * 60_000
const ADDRESS = '100.64.0.9:47810'
const only = (specs: RunSpec[]): RunSpec => {
  assert.equal(specs.length, 1)
  return specs[0]!
}
const buildOf = (spec: RunSpec) => (spec.work?.action === 'build' ? spec.work : assert.fail())

const codeOf = ({ body }: { body: unknown }) => (body as { error?: { code: string } }).error?.code

async function bench() {
  const s = await setupBuilds()
  const laptop = await s.computer(s.person, 'Laptop')
  const send = async (path: string, body: unknown, token = s.desk.token) => {
    const res = await s.request(`/api/runner${path}`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify(body) })
    await s.platform.outbox.drain()
    const answer = await res.json() as { keep?: true; error?: { code: string } }
    return answer.keep ? 'yes' : `${res.status} ${answer.error?.code}`
  }
  const tell = (spec: RunSpec, facts: Record<string, unknown> = {}, token = s.desk.token) => send(`/runs/${spec.id}/unfinished`, { leaseToken: spec.leaseToken, ...facts }, token)
  const started = async (requestId = 'one') => {
    await s.press(requestId)
    return only(await s.desk.claim())
  }
  const stopped = async (requestId = 'one') => {
    const spec = await started(requestId)
    await s.call(s.person, 'POST', `/runs/${spec.id}/stop`, {})
    await s.desk.report(spec, [{ seq: 1, type: 'stopped' }])
    return spec
  }
  const lend = () => s.desk.claim([], { proxy: { address: ADDRESS, name: null } })
  const finished = async (requestId: string) => {
    const spec = await started(requestId)
    await s.desk.report(spec, [{ seq: 1, type: 'done', text: 'Done.', evidence: evidence({ branch: buildOf(spec).branch ?? '' }) }])
    assert.equal((await s.attempt(2)).state, 'done')
  }
  const judged = (decision: 'accepted' | 'changes_requested') => s.inTx(tx => s.orders.record(tx, s.person.accountId, { review: { id: 'review-1', order: s.id, attempt: `${s.id}:2`, n: 1, decision, findings: decision === 'accepted' ? [] : ['defect'], note: '', criteria: [], unproved: [], proposal: null, guidance: null, at: s.platform.clock.now().toISOString(), by: 'an' } }))
  const there = { machine: laptop.machineId, account: laptop.account }
  return { ...s, laptop, there, tell, started, stopped, finished, judged, lend }
}

const ENDS: Record<string, { events?: unknown[]; lost?: true; stop?: true; answer: string }> = {
  'the person stops it': { stop: true, events: [{ seq: 1, type: 'stopped' }], answer: 'yes' },
  'the agent fails': { events: [{ seq: 1, type: 'failed', error: 'The agent stopped.' }], answer: 'yes' },
  'it runs out of time': { events: [{ seq: 1, type: 'failed', error: 'Too long.', reason: 'timed_out' }], answer: 'yes' },
  'it asks a question': { events: [{ seq: 1, type: 'question', text: 'Which one?' }], answer: 'yes' },
  'the connection is lost and may come back': { lost: true, answer: '409 run_going_on' },
  'the connection is lost and the person stops it': { lost: true, stop: true, answer: 'yes' },
  'it finishes': { events: [{ seq: 1, type: 'done', text: 'Done.', evidence: evidence() }], answer: '409 unfinished_refused' },
  'it still runs': { answer: '409 run_going_on' },
}

for (const [how, { events, lost, stop, answer }] of Object.entries(ENDS)) test(`unfinished code when ${how}: ${answer}`, async () => {
  const s = await bench()
  const spec = await s.started()
  if (lost) await s.lose()
  if (stop) await s.call(s.person, 'POST', `/runs/${spec.id}/stop`, {})
  if (events) await s.desk.report(spec, events)
  await s.platform.outbox.drain()
  assert.equal(await s.tell(spec), answer)
  assert.equal(await s.tell(spec, { commit: LEFT, files: 2 }), answer)
  const { unfinished, evidence: shown } = await s.attempt(1)
  assert.equal(unfinished && 'commit' in unfinished ? unfinished.commit : null, answer === 'yes' ? LEFT : null)
  assert.equal(shown?.head ?? null, how === 'it finishes' ? HEAD : null)
})

test('the same commit gets the same yes again, and another commit, computer or key gets none', async () => {
  const s = await bench()
  const spec = await s.stopped()
  assert.deepEqual([await s.tell(spec), await s.tell(spec)], ['yes', 'yes'])
  assert.equal((await s.attempt(1)).unfinished, undefined)
  assert.equal(await s.tell(spec, { commit: LEFT, files: 2, left: 1 }), 'yes')
  const kept = (await s.attempt(1)).unfinished
  assert.ok(kept && 'commit' in kept)
  assert.deepEqual({ ...kept, until: null }, { commit: LEFT, files: 2, left: 1, until: null })
  s.platform.clock.advance(DAY)
  assert.equal(await s.tell(spec, { commit: LEFT, files: 2, left: 1 }), 'yes')
  assert.equal(await s.tell(spec, { commit: OTHER }), '409 unfinished_refused')
  assert.equal(await s.tell(spec, { commit: LEFT }, s.laptop.token), '404 not_found')
  assert.equal(await s.tell({ ...spec, leaseToken: 'lease_other' }, { commit: LEFT }), '409 lease_lost')
  assert.equal(await s.tell(spec, { commit: LEFT, why: 'failed' }), '400 invalid_request')
  assert.deepEqual((await s.attempt(1)).unfinished, kept)
})

test('a key in the folder is said, without a commit, and there is nothing to go on from', async () => {
  const s = await bench()
  const spec = await s.stopped()
  assert.equal(await s.tell(spec, { why: 'change_holds_key' }), 'yes')
  assert.deepEqual((await s.attempt(1)).unfinished, { why: 'change_holds_key' })
  assert.equal(codeOf(await s.press('two', { from: 'unfinished' })), 'unfinished_gone')
})

test('a reason has the shape of a reason, and any other word is refused', async () => {
  const s = await bench()
  const spec = await s.stopped()
  for (const why of ['__proto__', '_', 'Failed', 'a b', '']) assert.equal(await s.tell(spec, { why }), '400 invalid_request', why)
  assert.equal((await s.attempt(1)).unfinished, undefined)
  assert.equal(await s.tell(spec, { why: 'something_new' }), 'yes')
})

for (const what of ['moved to another person', 'removed'] as const) test(`a computer that was ${what} can’t report unfinished code any more`, async () => {
  const s = await bench()
  const spec = await s.stopped()
  if (what === 'removed') await s.machines.revoke(s.person.accountId, s.desk.machineId)
  else await ownedBy(s.platform.db, s.desk.machineId, (await s.someone('lan@example.com')).accountId)
  assert.notEqual(await s.tell(spec), 'yes')
  assert.notEqual(await s.tell(spec, { commit: LEFT }), 'yes')
  assert.equal((await s.attempt(1)).unfinished, undefined)
})

for (const what of ['accepted', 'deleted'] as const) test(`a late report changes nothing of a work order that was ${what}, and nobody goes on from it`, async () => {
  const s = await bench()
  const spec = await s.stopped()
  if (what === 'accepted') {
    await s.finished('two')
    await s.judged('accepted')
    const before = await s.order()
    await s.tell(spec, { commit: LEFT })
    assert.deepEqual(await s.order(), before)
  } else {
    assert.equal((await s.records.mutate(s.person.accountId, 'server:factory', [{ mutationId: 'factory:order-gone', collection: 'workOrders', id: s.id, op: 'delete' }]))[0]?.status, 'applied')
    assert.equal(await s.tell(spec), '404 not_found')
    assert.equal(await s.tell(spec, { commit: LEFT }), '404 not_found')
  }
  assert.notEqual((await s.press('again', { from: 'unfinished' })).status, 200)
})

test('another person of the workspace can’t start from my unfinished code on their computer', async () => {
  const s = await bench()
  await s.tell(await s.stopped(), { commit: LEFT })
  await s.lend()
  const lan = await factoryMember(s)
  const theirs = await s.computer(s.person, 'Theirs', undefined, lan)
  const prepared = await s.parts.starts.prepare(s.person.accountId, s.id)
  const start = (more: { from?: 'unfinished' }) => s.inTx(tx => s.parts.starts.start(tx, s.person.accountId, lan, s.id, { pick: { source: `${theirs.account}/1`, machine: theirs.machineId }, ...more }, prepared))
  await assert.rejects(start({ from: 'unfinished' }), { code: 'unfinished_gone' })
  assert.equal((await start({})).builtOn, null)
  await s.platform.outbox.drain()
  assert.ok(!JSON.stringify(only(await theirs.claim())).includes(LEFT))
})

test('nothing is kept when the person lost the right between the stop and the save, or after seven days', async () => {
  const s = await bench()
  const spec = await s.stopped()
  await s.turn(s.person, false)
  assert.equal(await s.tell(spec), '403 factory_off')
  await s.turn(s.person, true)
  s.mayBuild(s.person, false)
  assert.equal(await s.tell(spec, { commit: LEFT }), '403 build_not_open')
  s.mayBuild(s.person, true)
  assert.equal(await s.tell(spec), 'yes')
  s.platform.clock.advance(7 * DAY)
  assert.equal(await s.tell(spec, { commit: LEFT }), '409 unfinished_refused')
  assert.equal((await s.attempt(1)).unfinished, undefined)
})

test('the next build goes on from the unfinished code on the same computer, and knows that nobody checked it', async () => {
  const s = await bench()
  await s.tell(await s.stopped(), { commit: LEFT })
  const pressed = await s.press('two', { from: 'unfinished' })
  assert.deepEqual(pressed.body.attempt.builtOn, { attempt: 1, how: 'commit', unfinished: true })
  const spec = only(await s.desk.claim())
  const { from, code } = buildOf(spec)
  const { prompt = '', branch: _branch, ...rest } = code ?? assert.fail()
  assert.equal(from, null)
  assert.deepEqual(rest, { attempt: 1, commit: LEFT, computer: 'Desk', unfinished: true })
  assert.match(prompt, /already holds the unfinished changes of attempt 1\. That build was cut off, so nobody checked these changes/)
  assert.match(spec.prompt, /You start from the repository’s default branch\. Changes from earlier attempts are not in this folder/)
  await s.desk.report(spec, [{ seq: 1, type: 'code', how: 'commit', from: 'here' }])
  assert.deepEqual([(await s.attempt(2)).state, (await s.attempt(2)).builtOn], ['running', { attempt: 1, how: 'commit', unfinished: true }])
})

test('without the choice the next build starts fresh, also while the save is not told yet', async () => {
  const s = await bench()
  const first = await s.stopped()
  assert.equal(codeOf(await s.press('early', { from: 'unfinished' })), 'unfinished_gone')
  await s.tell(first, { commit: LEFT })
  const pressed = await s.press('two')
  assert.equal(pressed.body.attempt.builtOn, null)
  assert.equal(buildOf(only(await s.desk.claim())).code, undefined)
})

test('another computer gets the permission for the unfinished commit, and an older Legan there starts nothing', async () => {
  const s = await bench()
  await s.tell(await s.stopped(), { commit: LEFT })
  await s.lend()
  const pressed = await s.press('two', { ...s.there, from: 'unfinished' })
  assert.deepEqual(pressed.body.attempt.builtOn, { attempt: 1, how: 'summary', computer: 'Desk', coming: true, unfinished: true })
  assert.deepEqual(await s.laptop.claim([], { version: '0.2.226' }), [])
  await s.platform.outbox.drain()
  const { state, reason, builtOn } = await s.attempt(2)
  assert.deepEqual([state, reason, builtOn?.why], ['failed', 'unfinished_not_here', 'runner_outdated_here'])
  const early = await s.press('early', { ...s.there, from: 'unfinished' })
  assert.deepEqual([early.status, codeOf(early)], [409, 'unfinished_out_of_reach'])
  await s.laptop.claim()
  await s.press('three', { ...s.there, from: 'unfinished' })
  const spec = only(await s.laptop.claim())
  assert.deepEqual([buildOf(spec).code?.other, buildOf(spec).code?.commit], [true, LEFT])
  const res = await s.request(`/api/runner/runs/${spec.id}/code`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${s.laptop.token}` }, body: JSON.stringify({ leaseToken: spec.leaseToken }) })
  assert.equal(res.status, 200)
})

for (const where of ['the same computer', 'another computer'] as const) for (const why of ['proxy_unreachable', 'commit_missing', 'repo_missing', 'commit_gone'] as const) test(`on ${where}, a build that went on from unfinished code ends when the code doesn’t come (${why})`, async () => {
  const s = await bench()
  await s.tell(await s.stopped(), { commit: LEFT })
  await s.lend()
  const taker = where === 'another computer' ? s.laptop : s.desk
  await s.press('two', { ...(taker === s.laptop && s.there), from: 'unfinished' })
  const spec = only(await taker.claim())
  await taker.report(spec, [{ seq: 1, type: 'step', id: 'legan-code', tool: 'Legan', label: 'Getting the code of attempt 1' }])
  await taker.report(spec, [{ seq: 2, type: 'code', how: 'summary', why }, { seq: 3, type: 'step', id: 'a', tool: 'Bash', label: 'npm ci' }])
  const { state, reason, builtOn, evidence: shown } = await s.attempt(2)
  assert.deepEqual([state, reason, builtOn, shown], ['failed', 'unfinished_not_here', { attempt: 1, how: 'summary', computer: 'Desk', why, unfinished: true }, null])
  assert.equal(await s.tell(spec, { commit: OTHER }, taker.token), '409 unfinished_refused')
  const again = await s.press('three', { from: 'unfinished' })
  if (why === 'commit_gone') return assert.equal(codeOf(again), 'unfinished_gone')
  assert.equal(buildOf(only(await s.desk.claim())).code?.commit, LEFT)
})

test('a stop that comes while the code is on its way stays a stop', async () => {
  const s = await bench()
  await s.tell(await s.stopped(), { commit: LEFT })
  await s.press('two', { from: 'unfinished' })
  const spec = only(await s.desk.claim())
  await s.call(s.person, 'POST', `/runs/${spec.id}/stop`, {})
  await s.desk.report(spec, [{ seq: 1, type: 'code', how: 'summary', why: 'proxy_cut' }, { seq: 2, type: 'stopped' }])
  assert.deepEqual([(await s.attempt(2)).state, (await s.attempt(2)).reason], ['stopped', null])
})

for (const [how, close, says] of [
  ['its proxy is off', async s => s.desk.claim([], { proxy: null }), /the proxy is off on Desk/i],
  ['it is offline', async s => { await s.lend(); s.platform.clock.advance(50_000); await s.laptop.claim() }, /Desk is offline/],
  ['its Legan is too old', async s => s.desk.claim([], { proxy: { address: ADDRESS, name: null }, version: '0.2.226' }), /Legan on Desk is too old/],
] satisfies [string, (s: Awaited<ReturnType<typeof bench>>) => Promise<unknown>, RegExp][]) test(`going on at another computer is refused at once when the code can’t leave the first one: ${how}`, async () => {
  const s = await bench()
  await s.tell(await s.stopped(), { commit: LEFT })
  await close(s)
  const refused = await s.press('two', { ...s.there, from: 'unfinished' })
  assert.deepEqual([refused.status, codeOf(refused)], [409, 'unfinished_out_of_reach'])
  assert.match(JSON.stringify(refused.body), says)
  assert.equal((await s.order()).attempts, 1)
  assert.equal((await s.press('three', s.there)).status, 200)
})

test('the choice ends after seven days', async () => {
  const s = await bench()
  await s.tell(await s.stopped(), { commit: LEFT })
  s.platform.clock.advance(7 * DAY + 1)
  await s.desk.claim()
  const late = await s.press('late', { from: 'unfinished' })
  assert.deepEqual([late.status, codeOf(late)], [409, 'unfinished_gone'])
})

test('the choice ends with a later attempt that finished, also when the review asks for changes', async () => {
  const s = await bench()
  await s.tell(await s.stopped(), { commit: LEFT })
  await s.finished('two')
  await s.judged('changes_requested')
  const three = await s.press('three', { from: 'unfinished' })
  assert.deepEqual([three.status, codeOf(three)], [409, 'unfinished_gone'])
  assert.equal((await s.press('four')).status, 200)
})

test('unfinished code is no result: nobody can review it', async () => {
  const s = await bench()
  await s.tell(await s.stopped(), { commit: LEFT })
  const review = await s.call(s.person, 'POST', `/factory/attempts/${s.id}:1/review`, { requestId: 'r', decision: 'accepted', criteria: [], findings: [], note: '' })
  assert.notEqual(review.status, 200)
  const attempt = await s.attempt(1)
  assert.deepEqual([attempt.evidence, attempt.review, attempt.state], [null, null, 'stopped'])
})

test('a build that was answered goes on without the earlier unfinished code, and keeps its own', async () => {
  const s = await bench()
  const spec = await s.started()
  await s.desk.report(spec, [{ seq: 1, type: 'question', text: 'Which one?' }])
  assert.equal(await s.tell(spec, { commit: LEFT }), 'yes')
  assert.equal((await s.call(s.person, 'POST', `/runs/${spec.id}/answer`, { requestId: 'a', text: 'The first.' })).status, 200)
  await s.platform.outbox.drain()
  assert.equal((await s.attempt(1)).unfinished, undefined)
})
