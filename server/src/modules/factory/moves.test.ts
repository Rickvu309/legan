import assert from 'node:assert/strict'
import { test } from 'node:test'
import { HttpError, type RunId } from '../../platform/index.ts'
import { membersFor } from '../identity/testing/members.ts'
import type { RunSpec } from '../machines/index.ts'
import { permitsOf } from '../machines/testing/install.ts'
import { LOCK_ORDER } from '../runs/testing/locks.ts'
import { setupPresses } from './testing/presses.ts'
import { whileWaiting } from '../runs/testing/kept.ts'
import { checkCode, initialCode } from './moveCode.ts'
import { nextOf } from './moves.ts'
import { evidence, setupBuilds } from './testing/builds.ts'

const LEFT = 'd'.repeat(40)
const MINUTE = 60_000
const DAY = 24 * 60 * MINUTE
const ADDRESS = '100.64.0.9:47810'
const LENT = { proxy: { address: ADDRESS, name: null } }

const only = (specs: RunSpec[]): RunSpec => {
  assert.equal(specs.length, 1)
  return specs[0]!
}
const buildOf = (spec: RunSpec) => (spec.work?.action === 'build' ? spec.work : assert.fail())
const codeOf = ({ body }: { body: unknown }) => (body as { error?: { code: string } }).error?.code

async function bench() {
  const timed: (() => unknown)[] = []
  const s = await setupBuilds({}, { every: (ms, run) => { if (ms === MINUTE) timed.push(run) } })
  const laptop = await s.computer(s.person, 'Laptop')
  await s.desk.claim([], LENT)
  const move = async (requestId = 'move', n = 1, to: Record<string, unknown> = {}, who = s.person) => {
    const { machine, account, ...rest } = { machine: laptop.machineId, account: laptop.account, ...to }
    const moved = await s.call(who, 'POST', `/factory/attempts/${s.id}:${n}/move`, { requestId, pick: { source: `${String(account)}/1`, machine, model: 'haiku' }, ...rest })
    await s.platform.outbox.drain()
    return moved
  }
  const fresh = async () => {
    const pressed = await s.call(s.person, 'POST', `/factory/attempts/${s.id}:1/move/fresh`, { requestId: 'fresh' })
    await s.platform.outbox.drain()
    return pressed
  }
  const send = async (spec: RunSpec, facts: Record<string, unknown> = {}) => {
    const res = await s.request(`/api/runner/runs/${spec.id}/unfinished`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${s.desk.token}` }, body: JSON.stringify({ leaseToken: spec.leaseToken, ...facts }) })
    return res.status
  }
  const tell = (spec: RunSpec, facts?: Record<string, unknown>) => s.settle(send(spec, facts))
  const minute = async () => {
    for (const run of timed) await run()
    await s.platform.outbox.drain()
  }
  const working = async () => {
    await s.press('one')
    const spec = only(await s.desk.claim([], LENT))
    await s.desk.report(spec, [{ seq: 1, type: 'started', sessionId: 'agent-1' }])
    return spec
  }
  const stops = (spec: RunSpec, last: Record<string, unknown> = { type: 'stopped' }) => s.desk.report(spec, [{ seq: 2, ...last }])
  const inbox = async () => (await s.records.list(s.person.accountId, 'inbox')).flatMap(({ data }) => data?.line?.startsWith('This build') ? [data.line] : [])
  const states = async () => {
    const { attempts } = await s.order()
    return Promise.all(Array.from({ length: attempts }, async (_, i) => {
      const { state, moving } = await s.attempt(i + 1)
      return [state, moving?.state ?? null]
    }))
  }
  return { ...s, laptop, move, fresh, send, tell, minute, working, stops, inbox, states }
}

test('a build that works moves: it stops, its code is kept, and the next attempt starts from that code on the other computer', async () => {
  const s = await bench()
  const spec = await s.working()
  const asked = await s.move()
  assert.equal(asked.status, 200, JSON.stringify(asked.body))
  assert.deepEqual(await s.states(), [['stopping', 'stopping']])
  await s.stops(spec)
  assert.deepEqual(await s.states(), [['stopping', 'starting']])
  assert.equal((await s.order()).stage, 'running')
  assert.equal(codeOf(await s.press('beside')), 'work_order_building')
  assert.deepEqual(await s.laptop.claim(), [])
  assert.equal(await s.tell(spec), 200)
  assert.equal((await s.order()).attempts, 1)
  assert.equal(await s.tell(spec, { commit: LEFT }), 200)
  assert.deepEqual(await s.states(), [['stopped', 'moved'], ['queued', null]])
  const second = await s.attempt(2)
  assert.deepEqual([second.target.machine, second.builtOn, (await s.attempt(1)).moving?.next], [s.laptop.machineId, { attempt: 1, how: 'summary', computer: 'Desk', coming: true, unfinished: true }, second.run])
  assert.deepEqual(await s.desk.claim(), [])
  const next = only(await s.laptop.claim())
  assert.equal(buildOf(next).code?.commit, LEFT)
  assert.notEqual(await s.desk.report(spec, [{ seq: 3, type: 'done', text: 'Late.', evidence: evidence() }]), 200)
  await s.laptop.report(next, [{ seq: 1, type: 'code', how: 'commit', from: 'computer' }, { seq: 2, type: 'done', text: 'Done.', evidence: evidence({ branch: buildOf(next).branch ?? '' }) }])
  assert.equal((await s.order()).stage, 'review')
  assert.deepEqual(await s.inbox(), [])
})

const lentTo = async (s: Awaited<ReturnType<typeof bench>>, desk: string, laptop: string) => {
  await s.laptop.claim([], { ...LENT, version: laptop })
  assert.equal((await s.press('one', { account: s.laptop.account })).status, 200)
  const spec = only(await s.desk.claim([], { ...LENT, version: desk }))
  await s.desk.report(spec, [{ seq: 1, type: 'started', sessionId: 'agent-1' }])
  return spec
}
const NEW = '0.2.256'
const OLD = '0.2.255'

test('a build whose agent works on another computer moves with its files when both computers can bring them back', async () => {
  const s = await bench()
  const spec = await lentTo(s, NEW, NEW)
  assert.equal((await s.move()).status, 200)
  await s.stops(spec)
  await s.tell(spec, { commit: LEFT })
  assert.deepEqual([await s.states(), (await s.attempt(2)).builtOn?.unfinished], [[['stopped', 'moved'], ['queued', null]], true])
})

for (const [name, desk, laptop] of [['the build computer', OLD, NEW], ['the computer with the account', NEW, OLD]] as const) test(`the person hears that the files stay behind when Legan on ${name} is too old, and a move without them starts over`, async () => {
  const s = await bench()
  const spec = await lentTo(s, desk, laptop)
  assert.equal(codeOf(await s.move()), 'code_stays')
  assert.deepEqual(await s.states(), [['running', null]])
  assert.equal((await s.move('known', 1, { withoutCode: true })).status, 200)
  await s.stops(spec)
  await s.tell(spec, desk === OLD ? { why: 'nothing' } : { why: 'runner_outdated', there: true })
  assert.deepEqual([await s.states(), (await s.attempt(2)).builtOn], [[['stopped', 'moved'], ['queued', null]], null])
})

test('a move waits for the person when the files were lost on their way back', async () => {
  const s = await bench()
  const spec = await lentTo(s, NEW, NEW)
  await s.move()
  await s.stops(spec)
  await s.tell(spec, { why: 'proxy_cut', there: true })
  assert.deepEqual((await s.attempt(1)).moving?.waits, { why: 'not_kept', text: 'The agent worked on Laptop, and its files couldn’t be brought back from there, so they can’t come along.' })
  assert.equal((await s.order()).attempts, 1)
})

test('the same press twice, two pages and two looks give one next attempt', async () => {
  const s = await bench()
  const spec = await s.working()
  const [a, b, c] = await Promise.all([s.move('one-page'), s.move('one-page'), s.move('other-page')])
  assert.deepEqual([a.status, b.status, c.status], [200, 200, 200])
  assert.equal(codeOf(await s.move('elsewhere', 1, { machine: s.desk.machineId, account: s.desk.account })), 'already_moving')
  await s.stops(spec)
  await s.tell(spec, { commit: LEFT })
  await Promise.all([s.minute(), s.minute()])
  assert.deepEqual(await s.states(), [['stopped', 'moved'], ['queued', null]])
  assert.equal(codeOf(await s.move('late')), 'newer_attempt')
})

test('a build that waits for its turn ends, and the next one starts there at once', async () => {
  const s = await bench()
  await s.press('one')
  assert.equal((await s.move()).status, 200)
  assert.deepEqual(await s.states(), [['stopped', 'moved'], ['queued', null]])
  assert.equal((await s.attempt(2)).builtOn, null)
  assert.deepEqual(await s.desk.claim(), [])
  assert.equal(buildOf(only(await s.laptop.claim())).attempt, 2)
})

test('a build that waits for its turn keeps the unfinished code it was to start from', async () => {
  const s = await bench()
  const spec = await s.working()
  await s.call(s.person, 'POST', `/runs/${spec.id}/stop`, {})
  await s.stops(spec)
  await s.tell(spec, { commit: LEFT })
  await s.press('two', { from: 'unfinished' })
  assert.equal((await s.move('move', 2)).status, 200)
  assert.deepEqual((await s.attempt(3)).builtOn, { attempt: 1, how: 'summary', computer: 'Desk', coming: true, unfinished: true })
  assert.equal(buildOf(only(await s.laptop.claim())).code?.commit, LEFT)
})

test('when the first computer is off, the move waits for it, says so once, and goes on when it is back with the code', async () => {
  const s = await bench()
  const spec = await s.working()
  await s.lose()
  await s.laptop.claim()
  const asked = await s.move()
  assert.equal(asked.status, 200, JSON.stringify(asked.body))
  assert.deepEqual(await s.states(), [['stopping', 'starting']])
  await s.minute()
  assert.deepEqual(await s.inbox(), [])
  s.platform.clock.advance(5 * MINUTE)
  await s.minute()
  await s.minute()
  assert.deepEqual(await s.inbox(), ['This build waits to move to Laptop'])
  assert.equal((await s.order()).attempts, 1)
  await s.desk.claim([], LENT)
  await s.laptop.claim()
  assert.equal(await s.tell(spec, { commit: LEFT }), 200)
  assert.deepEqual(await s.states(), [['stopped', 'moved'], ['queued', null]])
  assert.equal(buildOf(only(await s.laptop.claim())).code?.commit, LEFT)
})

test('a way that is closed stops nothing; one that closes later makes the move wait until it is open', async () => {
  const s = await bench()
  const spec = await s.working()
  await s.desk.claim([spec.id], { proxy: null })
  assert.equal(codeOf(await s.move('early')), 'unfinished_out_of_reach')
  assert.deepEqual(await s.states(), [['running', null]])
  await s.desk.claim([spec.id], LENT)
  assert.equal((await s.move()).status, 200)
  await s.stops(spec)
  await s.desk.claim([], { proxy: null })
  await s.tell(spec, { commit: LEFT })
  const { moving } = await s.attempt(1)
  assert.deepEqual([moving?.state, moving?.waits?.why], ['starting', 'out_of_reach'])
  assert.match(moving?.waits?.text ?? '', /proxy is off on Desk/)
  await s.desk.claim([], LENT)
  await s.minute()
  assert.deepEqual(await s.states(), [['stopped', 'moved'], ['queued', null]])
})

test('code that couldn’t be kept never starts fresh by itself, and does when the person says so', async () => {
  const s = await bench()
  const spec = await s.working()
  await s.move()
  await s.stops(spec)
  await s.tell(spec, { why: 'change_holds_key' })
  await s.minute()
  assert.deepEqual([(await s.attempt(1)).moving?.waits?.why, (await s.order()).attempts], ['not_kept', 1])
  assert.equal((await s.fresh()).status, 200)
  assert.deepEqual(await s.states(), [['stopped', 'moved'], ['queued', null]])
  assert.equal((await s.attempt(2)).builtOn, null)
})

test('an agent that had changed nothing goes on there at once', async () => {
  const s = await bench()
  const spec = await s.working()
  await s.move()
  await s.stops(spec)
  await s.tell(spec, { why: 'nothing' })
  assert.deepEqual(await s.states(), [['stopped', 'moved'], ['queued', null]])
})

test('a build that finishes before the stop keeps its result, and nothing moves', async () => {
  const s = await bench()
  const spec = await s.working()
  await s.move()
  await s.stops(spec, { type: 'done', text: 'Done.', evidence: evidence({ branch: buildOf(spec).branch ?? '' }) })
  await s.minute()
  assert.deepEqual([await s.states(), (await s.order()).stage], [[['done', 'finished']], 'review'])
})

for (const [how, end] of Object.entries({
  'the person stops it': (s, spec) => s.call(s.person, 'POST', `/runs/${spec.id}/stop`, {}),
  'everything in the project is stopped': s => s.call(s.person, 'POST', '/factory/projects/portal/stop-all', { requestId: 'all' }),
  'the work order is canceled': s => s.call(s.person, 'POST', `/factory/work-orders/${s.id}/cancel`, { requestId: 'cancel' }),
} satisfies Record<string, (s: Awaited<ReturnType<typeof bench>>, spec: RunSpec) => Promise<{ status: number }>>)) for (const isStopped of [true, false]) test(`a move ${isStopped ? 'that waits' : 'whose build still stops'} ends when ${how}, and the code that comes later starts nothing`, async () => {
  const s = await bench()
  const spec = await s.working()
  await s.move()
  if (isStopped) await s.stops(spec)
  assert.equal((await end(s, spec)).status, 200)
  await s.platform.outbox.drain()
  if (!isStopped) await s.stops(spec)
  await s.tell(spec, { commit: LEFT })
  await s.minute()
  assert.deepEqual(await s.states(), [['stopped', 'canceled']])
  assert.deepEqual(await s.laptop.claim(), [])
})

test('a move is canceled until the first computer heard of the stop, and the build goes on', async () => {
  const s = await bench()
  const spec = await s.working()
  await s.move()
  const canceled = await s.call(s.person, 'POST', `/runs/${spec.id}/move/cancel`, {})
  assert.equal(canceled.status, 200, JSON.stringify(canceled.body))
  await s.platform.outbox.drain()
  assert.deepEqual(await s.states(), [['running', 'canceled']])
})

test('a move that can’t start its next attempt ends, says so once, and leaves the code to go on from', async () => {
  const s = await bench()
  const spec = await s.working()
  await s.move()
  await s.stops(spec)
  await s.settle(s.machines.revoke(s.person.accountId, s.laptop.machineId))
  await s.tell(spec, { commit: LEFT })
  await s.minute()
  assert.deepEqual(await s.states(), [['stopped', 'refused']])
  assert.deepEqual(await s.inbox(), ['This build didn’t move to Laptop'])
  assert.equal((await s.press('two', { from: 'unfinished' })).status, 200)
})

const OFF = 'The software factory is off. Turn it on in Settings, Software factory, then try again.'

for (const isSaved of [true, false]) test(`a Factory turned off ${isSaved ? 'after' : 'before'} the code is saved ends the move with its reason, and the code is there to go on from later`, async () => {
  const s = await bench()
  const spec = await s.working()
  await s.move()
  await s.stops(spec)
  if (isSaved) await s.crashAt('insert into factory_attempts', () => s.tell(spec, { commit: LEFT })).catch(() => {})
  assert.deepEqual(await s.states(), [['stopping', 'starting']])
  await s.turn(s.person, false)
  await s.minute()
  assert.deepEqual([await s.states(), (await s.attempt(1)).moving?.text], [[['stopped', 'refused']], OFF])
  assert.deepEqual(await s.inbox(), ['This build didn’t move to Laptop'])
  await s.turn(s.person, true)
  if (!isSaved) assert.equal(await s.tell(spec, { commit: LEFT }), 200)
  await s.minute()
  assert.equal((await s.order()).attempts, 1)
  assert.equal((await s.press('two', { from: 'unfinished' })).status, 200)
  assert.equal(buildOf(only(await s.desk.claim([], LENT))).code?.commit, LEFT)
})

test('a Factory turned off while the next attempt waits to start starts nothing', async () => {
  const s = await bench()
  const spec = await s.working()
  await s.move()
  await s.stops(spec)
  await s.crashAt('insert into factory_attempts', () => s.tell(spec, { commit: LEFT })).catch(() => {})
  await whileWaiting(s.platform, spec.id, s.minute, () => s.turn(s.person, false))
  assert.deepEqual([await s.states(), (await s.attempt(1)).moving?.text], [[['stopped', 'refused']], OFF])
})

test('code that is saved between the decision to start and the start comes along', async () => {
  const s = await bench()
  await s.press('one')
  const spec = only(await s.desk.claim([], LENT))
  await s.move()
  await s.desk.report(spec, [{ seq: 1, type: 'stopped' }])
  assert.deepEqual(await s.states(), [['stopping', 'starting']])
  s.platform.clock.advance(4 * MINUTE)
  await s.desk.claim([], LENT)
  await s.laptop.claim([], LENT)
  const { holdBuilds } = s.runs
  let reads = 0
  s.runs.holdBuilds = async (...args) => {
    if (++reads === 1) assert.equal(await s.send(spec, { commit: LEFT }), 200)
    return holdBuilds(...args)
  }
  await s.minute()
  assert.ok(reads >= 1)
  assert.deepEqual(await s.states(), [['stopped', 'moved'], ['queued', null]])
  assert.equal(buildOf(only(await s.laptop.claim())).code?.commit, LEFT)
})

test('a text that can’t be read just now leaves the move waiting with its reason, and it starts when it can be read', async () => {
  const s = await bench()
  const spec = await s.working()
  await s.move()
  await s.stops(spec)
  const { markdown } = s.documents
  s.documents.markdown = async () => { throw new HttpError(503, 'document_not_ready', 'Legan could not open this document. Try again.') }
  await s.tell(spec, { commit: LEFT })
  assert.deepEqual([await s.states(), (await s.attempt(1)).moving?.waits?.why], [[['stopping', 'starting']], 'not_yet'])
  s.documents.markdown = markdown
  await s.minute()
  assert.deepEqual(await s.states(), [['stopped', 'moved'], ['queued', null]])
})

for (const [what, last] of Object.entries({
  'a failure': { type: 'failed', error: 'disk full' },
  'a plan limit': { type: 'failed', error: 'Usage limit reached.', reason: 'plan_limit', limit: { window: 'five_hour', resetsAt: '2027-01-01T00:00:00.000Z' } },
  'a question': { type: 'question', text: 'Which file?' },
})) test(`${what} in the same moment as the move doesn’t hold it: the build goes on once, from the saved code`, async () => {
  const s = await bench()
  const spec = await s.working()
  await s.move()
  assert.equal(await s.stops(spec, last), 200)
  await s.tell(spec, { commit: LEFT })
  await s.minute()
  assert.deepEqual(await s.states(), [['stopped', 'moved'], ['queued', null]])
  assert.deepEqual([(await s.attempt(1)).reason, await s.inbox()], [null, []])
  assert.deepEqual(await s.desk.claim([], LENT), [])
  assert.equal(buildOf(only(await s.laptop.claim())).code?.commit, LEFT)
})

test('after seven days without the code the move ends and nothing starts', async () => {
  const s = await bench()
  const spec = await s.working()
  await s.move()
  await s.stops(spec)
  s.platform.clock.advance(7 * DAY + MINUTE)
  await s.minute()
  assert.deepEqual(await s.states(), [['stopped', 'refused']])
  assert.match((await s.attempt(1)).moving?.text ?? '', /within seven days/)
})

test('a question, the same place, an ended build and another person are refused, and nothing stops', async () => {
  const s = await bench()
  const spec = await s.working()
  assert.equal(codeOf(await s.move('here', 1, { machine: s.desk.machineId, account: s.desk.account })), 'works_there')
  const other = await s.someone('bo@example.com')
  assert.ok((await s.move('other', 1, {}, other)).status >= 400)
  assert.deepEqual(await s.states(), [['running', null]])
  await s.stops(spec, { type: 'question', text: 'Which one?' })
  assert.equal(codeOf(await s.move('asks')), 'answer_first')
  await s.call(s.person, 'POST', `/runs/${spec.id}/stop`, {})
  await s.platform.outbox.drain()
  assert.equal(codeOf(await s.move('ended')), 'already_ended')
  assert.equal((await s.order()).attempts, 1)
})

test('when the code doesn’t arrive after all, the next attempt ends before its agent starts, says so, and the code is still there to go on from', async () => {
  const s = await bench()
  const spec = await s.working()
  await s.move()
  await s.stops(spec)
  await s.tell(spec, { commit: LEFT })
  await s.laptop.report(only(await s.laptop.claim()), [{ seq: 1, type: 'code', how: 'summary', why: 'commit_missing' }])
  assert.deepEqual(await s.states(), [['stopped', 'moved'], ['failed', null]])
  const { reason, builtOn } = await s.attempt(2)
  assert.deepEqual([reason, builtOn], ['unfinished_not_here', { attempt: 1, how: 'summary', computer: 'Desk', why: 'commit_missing', unfinished: true }])
  assert.equal((await s.press('go', { from: 'unfinished', machine: s.laptop.machineId, account: s.laptop.account })).status, 200)
  assert.equal(buildOf(only(await s.laptop.claim())).code?.commit, LEFT)
})

test('the page hears when the first computer has been told to stop, and a later cancel says that the move goes on', async () => {
  const s = await bench()
  const spec = await s.working()
  await s.move()
  assert.equal((await s.attempt(1)).moving?.sent, undefined)
  await s.desk.claim([spec.id], LENT)
  await s.platform.outbox.drain()
  assert.equal((await s.attempt(1)).moving?.sent, true)
  const late = await s.call(s.person, 'POST', `/runs/${spec.id}/move/cancel`, {})
  assert.deepEqual([late.status, codeOf(late), (late.body as { error?: { message?: string } }).error?.message], [409, 'too_late', 'It’s too late to cancel. This is already being stopped, and the move to Laptop goes on.'])
  await s.stops(spec)
  assert.equal((await s.attempt(1)).moving?.sent, undefined)
})

test('another person of the workspace can’t move a build, cancel its move or start it fresh', async () => {
  const s = await bench()
  const lan = await s.someone('lan@example.com')
  assert.equal((await s.call(s.person, 'POST', '/auth/workspace', { name: 'Studio' })).status, 201)
  const members = membersFor(s.platform.db, s.person.accountId)
  await members.allowSeveral()
  await members.join(lan.accountId, 'Member')
  const there = { ...lan, headers: { ...lan.headers, 'x-legan-workspace': s.person.accountId } }
  const now = async () => {
    const { state, moving } = await s.attempt(1)
    return [state, moving?.state ?? null]
  }
  const spec = await s.working()
  const asked = { accountId: s.person.accountId, runId: spec.id as RunId, person: lan.accountId }
  const starterMoves = { status: 403, code: 'starter_moves' }
  const place = { machine: s.laptop.machineId, computer: 'Laptop', agent: 'claude' as const, account: s.laptop.account, model: null }
  assert.equal((await s.move('theirs', 1, {}, there)).status, 404)
  await assert.rejects(s.inTx(tx => s.runs.buildMoves.begin(tx, { ...asked, pick: null }, place, async () => assert.fail())), starterMoves)
  assert.deepEqual(await now(), ['running', null])
  await s.move()
  const canceled = await s.call(there, 'POST', `/runs/${spec.id}/move/cancel`, {})
  assert.deepEqual([canceled.status, codeOf(canceled)], [403, 'starter_moves'])
  assert.deepEqual(await now(), ['stopping', 'stopping'])
  await s.stops(spec)
  assert.equal((await s.call(there, 'POST', `/factory/attempts/${s.id}:1/move/fresh`, { requestId: 'theirs' })).status, 404)
  await assert.rejects(s.inTx(tx => s.runs.buildMoves.fresh(tx, asked)), starterMoves)
  await s.platform.outbox.drain()
  assert.deepEqual(await now(), ['stopping', 'starting'])
})

test('the permission of a build that moves ends when it stops, before the next attempt starts', async () => {
  const s = await bench()
  const spec = await s.working()
  assert.deepEqual(await permitsOf(s.platform.db, spec.id), { all: 1, open: 1 })
  await s.move()
  await s.stops(spec)
  assert.deepEqual(await s.states(), [['stopping', 'starting']])
  assert.deepEqual(await permitsOf(s.platform.db, spec.id), { all: 1, open: 0 })
})

test('what comes next follows from what the first computer said', () => {
  const at = new Date('2026-12-31T00:00:00Z')
  const attempt = { builtOn: null, target: { machineName: 'Desk' } } as Parameters<typeof nextOf>[1]
  const move = { attempt: 1, initial: { from: null }, taken: true, began: true, unfinished: null, endedAt: at } satisfies Parameters<typeof nextOf>[0]
  const later = new Date(at.getTime() + 4 * MINUTE)
  assert.deepEqual(nextOf(move, attempt, later), { waits: { why: 'no_word', text: 'Desk hasn’t handed over the unfinished code yet. Check that it’s on and connected.' } })
  assert.deepEqual(nextOf({ ...move, began: false }, attempt, at), { waits: null })
  assert.deepEqual(nextOf({ ...move, began: false }, attempt, later), { code: null })
  assert.equal((nextOf({ ...move, began: false, cut: true }, attempt, at) as { waits: { why: string } }).waits.why, 'no_word')
  assert.deepEqual(nextOf({ ...move, unfinished: { why: 'nothing' } }, { ...attempt, builtOn: { attempt: 1, how: 'summary' } }, at), { code: null })
})

test('a queued move keeps its chosen attempt and commit across later saves', async () => {
  const s = await bench()
  const first = await s.working()
  await s.call(s.person, 'POST', `/runs/${first.id}/stop`, {})
  await s.stops(first)
  await s.tell(first, { commit: LEFT })
  await s.press('two', { from: 'default_branch' })
  const second = only(await s.desk.claim([], LENT))
  await s.desk.report(second, [{ seq: 1, type: 'started', sessionId: 'second' }])
  await s.call(s.person, 'POST', `/runs/${second.id}/stop`, {})
  await s.stops(second)
  await s.press('three', { from: 'unfinished' })
  assert.equal((await s.attempt(3)).builtOn?.attempt, 1)
  assert.equal(await s.tell(second, { commit: 'e'.repeat(40) }), 200)
  assert.equal((await s.move('move', 3)).status, 200)
  const code = buildOf(only(await s.laptop.claim())).code
  assert.deepEqual([code?.attempt, code?.commit], [1, LEFT])
})

test('a move using a borrowed account asks before stopping even while the page shows queued', async () => {
  const s = await bench()
  const old = { ...LENT, version: OLD }
  await s.laptop.claim([], old)
  await s.press('one', { account: s.laptop.account })
  const spec = only(await s.desk.claim([], old))
  const events = [{ seq: 1, type: 'started', sessionId: 'one' }, { seq: 2, type: 'step', id: 'write', tool: 'Write', label: 'Wrote a file' }]
  const res = await s.request(`/api/runner/runs/${spec.id}/events`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${s.desk.token}` }, body: JSON.stringify({ leaseToken: spec.leaseToken, events }) })
  assert.equal(res.status, 200)
  assert.equal((await s.attempt(1)).state, 'queued')
  assert.equal(codeOf(await s.move()), 'code_stays')
  assert.deepEqual(await s.states(), [['running', null]])
  assert.equal((await s.move('confirmed', 1, { withoutCode: true })).status, 200)
})

for (const worked of [true, false]) test(`a claimed build reporting ${worked ? 'steps' : 'a stop'} waits for the save without a conversation ID`, async () => {
  const s = await bench()
  await s.press('one')
  const spec = only(await s.desk.claim([], LENT))
  if (worked) await s.desk.report(spec, [{ seq: 1, type: 'started' }, { seq: 2, type: 'step', id: 'write', tool: 'Write', label: 'Wrote a file' }])
  await s.move()
  await s.desk.report(spec, [{ seq: worked ? 3 : 1, type: 'stopped' }])
  s.platform.clock.advance(4 * MINUTE)
  await s.laptop.claim()
  await s.minute()
  assert.equal((await s.order()).attempts, 1)
  assert.equal(await s.tell(spec, { commit: LEFT }), 200)
  assert.equal((await s.attempt(1)).moving?.waits?.why, 'out_of_reach')
  assert.deepEqual(await s.laptop.claim(), [])
  await s.desk.claim([], LENT)
  await s.minute()
  assert.equal(buildOf(only(await s.laptop.claim())).code?.commit, LEFT)
})

test('a queued move respects the keep time of its exact starting commit', async () => {
  const s = await bench()
  const first = await s.working()
  await s.call(s.person, 'POST', `/runs/${first.id}/stop`, {})
  await s.stops(first)
  await s.tell(first, { commit: LEFT })
  await s.press('two', { from: 'unfinished' })
  s.platform.clock.advance(7 * DAY + 1)
  await s.laptop.claim()
  assert.equal((await s.move('move', 2)).status, 200)
  assert.equal((await s.attempt(2)).moving?.state, 'refused')
  assert.equal((await s.order()).attempts, 2)
})

test('the starting commit can travel in the main prompt alone', () => {
  const work = { action: 'build' as const, order: 'order', key: 'WO-1', attempt: 2, title: 'Add a reminder', repository: 'portal', from: LEFT, account: 'account', proxy: null }
  const expected = initialCode(work, { builtOn: { attempt: 1, how: 'commit' } })
  assert.deepEqual(expected, { attempt: 1, commit: LEFT })
  checkCode(expected, work)
  assert.throws(() => checkCode({ attempt: 1, commit: LEFT, unfinished: true }, work), { code: 'commit_missing' })
  assert.throws(() => checkCode(expected, { ...work, from: 'e'.repeat(40) }), { code: 'commit_missing' })
})

for (const across of [false, true]) for (const together of [false, true]) test(`a ${together ? 'group' : 'page'} stop follows a moved build ${across ? 'into another session' : 'in the same session'}`, async () => {
  const s = await bench()
  const first = await s.working()
  await s.move()
  await s.stops(first)
  const { buildSessions } = s.runs
  if (across) s.runs.buildSessions = async (...args) => {
    const sessions = await buildSessions(...args)
    sessions.get(s.id)!.sessionId = 'second-session'
    return sessions
  }
  await s.tell(first, { commit: LEFT })
  const next = await s.attempt(2)
  assert.equal(next.session, across ? 'second-session' : (await s.attempt(1)).session)
  if (together) {
    const stopped = await s.inTx(tx => s.runs.stopTogether(tx, s.person.accountId, [first.id as RunId], ({ runs }) => runs.at(-1) === next.run))
    assert.deepEqual(stopped, [{ asked: first.id, state: 'stopped', stopped: true }])
  } else {
    const end = await s.call<{ run: { id: string; state: string } }>(s.person, 'POST', `/runs/${first.id}/stop`, {})
    assert.equal(end.status, 200)
    assert.deepEqual([end.body.run.id, end.body.run.state], [next.run, 'stopped'])
  }
  assert.deepEqual(await s.laptop.claim(), [])
})

test('only the person who started a moved build can stop it', async () => {
  const s = await bench()
  const other = await s.someone('sam@example.com')
  await s.call(s.person, 'POST', '/auth/workspace', { name: 'Studio' })
  const members = membersFor(s.platform.db, s.person.accountId)
  await members.allowSeveral()
  await members.join(other.accountId, 'Member')
  const member = { ...other, headers: { ...other.headers, 'x-legan-workspace': s.person.accountId } }
  const spec = await s.working()
  await s.move()
  await s.stops(spec)
  await s.tell(spec, { commit: LEFT })
  assert.equal((await s.call(member, 'POST', `/runs/${spec.id}/stop`, {})).status, 404)
  assert.equal(only(await s.laptop.claim()).id, (await s.attempt(2)).run)
})

test('two servers move two orders together, each starting once with the conversations held before the rows and workspace', async () => {
  const s = await setupPresses()
  const laptop = await s.computer(s.person, 'Laptop')
  const ids = [await s.add(), await s.add()]
  assert.equal((await s.pressAll(ids)).body.press.started.length, 2)
  const other = await s.secondServer()
  const pick = { source: `${laptop.account}/1`, machine: laptop.machineId, model: 'haiku' }
  const responses = await Promise.all(ids.map((id, i) => (i ? other : s).call(s.person, 'POST', `/factory/attempts/${id}:1/move`, { requestId: id, pick })))
  assert.deepEqual(responses.map(r => r.status), [200, 200])
  const record = s.platform.recordLocks(LOCK_ORDER)
  await s.platform.outbox.drain()
  const starts = record().filter(tx => tx.kinds.includes('conversations') && tx.kinds.includes('workspace'))
  assert.equal(starts.length, 2)
  for (const tx of starts) assert.deepEqual(tx.locks, tx.sorted)
  for (const id of ids) {
    assert.equal((await s.orderOf(id)).data.attempts, 2)
    const next = await s.attemptOf(id, 2)
    assert.equal(next?.target.machine, laptop.machineId)
    assert.equal((await s.attemptOf(id))?.moving?.next, next?.run)
  }
})

test('a move checks the open builds again after locking their conversations', async () => {
  const s = await bench()
  await s.press('one')
  const { buildSessions } = s.runs
  let reads = 0
  s.runs.buildSessions = async (...args) => {
    const sessions = await buildSessions(...args)
    if (++reads === 2) sessions.get(s.id)!.sessionId = 'earlier-session'
    return sessions
  }
  assert.equal((await s.move()).status, 200)
  assert.equal((await s.attempt(2)).session, (await s.attempt(1)).session)
  assert.deepEqual(await s.states(), [['stopped', 'moved'], ['queued', null]])
})

for (const together of [false, true]) test(`a ${together ? 'group' : 'page'} stop follows a moved build through an answer`, async () => {
  const s = await bench()
  const first = await s.working()
  await s.move()
  await s.stops(first)
  await s.tell(first, { commit: LEFT })
  const question = only(await s.laptop.claim([], LENT))
  await s.laptop.report(question, [{ seq: 1, type: 'started', sessionId: 'two' }, { seq: 2, type: 'question', text: 'Which file?' }])
  const answer = await s.call<{ run: { id: string } }>(s.person, 'POST', `/runs/${question.id}/answer`, { requestId: 'answer', text: 'One.' })
  assert.equal(answer.status, 200)
  const current = answer.body.run.id
  if (together) {
    const stopped = await s.inTx(tx => s.runs.stopTogether(tx, s.person.accountId, [first.id as RunId], ({ runs }) => runs.at(-1) === current))
    assert.deepEqual(stopped, [{ asked: first.id, state: 'stopped', stopped: true }])
  } else {
    const end = await s.call<{ run: { id: string; state: string } }>(s.person, 'POST', `/runs/${first.id}/stop`, {})
    assert.equal(end.status, 200)
    assert.deepEqual([end.body.run.id, end.body.run.state], [current, 'stopped'])
  }
  assert.deepEqual(await s.laptop.claim(), [])
})

test('a new move after cancel uses its own request and a repeat stays canceled', async () => {
  const s = await bench()
  const first = await s.working()
  await s.move('first')
  assert.equal((await s.call(s.person, 'POST', `/runs/${first.id}/move/cancel`, {})).status, 200)
  await s.move('first')
  assert.deepEqual(await s.states(), [['running', 'canceled']])
  assert.equal((await s.move('second')).status, 200)
  assert.deepEqual(await s.states(), [['stopping', 'stopping']])
})

test('a move naming only the computer, account and model starts there', async () => {
  const s = await bench()
  await s.press('one')
  const choice = { machine: s.laptop.machineId, account: s.laptop.account, model: 'haiku' }
  const moved = await s.call(s.person, 'POST', `/factory/attempts/${s.id}:1/move`, { requestId: 'move', ...choice })
  assert.equal(moved.status, 200)
  await s.platform.outbox.drain()
  const { machine, account, model } = (await s.attempt(2)).target
  assert.deepEqual({ machine, account, model }, choice)
  assert.deepEqual(await s.desk.claim([], LENT), [])
  assert.equal(buildOf(only(await s.laptop.claim())).attempt, 2)
})

for (const running of [false, true]) test(`Stop on a question stops its ${running ? 'running' : 'queued'} answer on the same computer`, async () => {
  const s = await bench()
  const question = await s.working()
  await s.desk.report(question, [{ seq: 2, type: 'question', text: 'Which file?' }])
  const answer = await s.call<{ run: { id: string } }>(s.person, 'POST', `/runs/${question.id}/answer`, { requestId: 'answer', text: 'One.' })
  assert.equal(answer.status, 200)
  if (running) {
    const spec = only(await s.desk.claim([], LENT))
    assert.equal(spec.id, answer.body.run.id)
    await s.desk.report(spec, [{ seq: 1, type: 'started', sessionId: 'one' }])
  }
  const end = await s.call<{ run: { id: string; state: string } }>(s.person, 'POST', `/runs/${question.id}/stop`, {})
  assert.equal(end.status, 200)
  assert.deepEqual([end.body.run.id, end.body.run.state], [answer.body.run.id, running ? 'stopping' : 'stopped'])
  assert.deepEqual(await s.desk.claim([], LENT), [])
})

test('a move follows the chosen computer paired again while the first computer saves', async () => {
  const s = await bench()
  const first = await s.working()
  assert.equal((await s.move()).status, 200)
  await s.stops(first)
  const laptop = await s.computer(s.person, 'Laptop', s.laptop.token)
  assert.notEqual(laptop.machineId, s.laptop.machineId)
  assert.equal(await s.tell(first, { commit: LEFT }), 200)
  assert.deepEqual(await s.states(), [['stopped', 'moved'], ['queued', null]])
  assert.equal((await s.attempt(2)).target.machine, laptop.machineId)
  assert.equal(buildOf(only(await laptop.claim())).code?.commit, LEFT)
})
