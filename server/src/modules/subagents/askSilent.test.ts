import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import type { RunId } from '../../platform/index.ts'
import type { RunnerCommand, RunSpec } from '../machines/index.ts'
import { askRowOf, HOLDS_FOR_REPORT, TAKES_BACK } from '../runs/testing/turns.ts'
import { asker, askRun, asksOf, leaves, office, oldChat, question, wakesOf } from './testing/asks.ts'
import { PROGRAMS, type Bench } from './testing/bench.ts'
import { beside, meetAtWrite, type Other } from './testing/sideBySide.ts'

const PRICES = 'chat-prices00'
const SILENT = 5000
const STARTED = { seq: 1, type: 'started', sessionId: 'agent-copy' }
type At = Bench['desk']

async function given(second = true) {
  const s = await office()
  await oldChat(s, 'ses-prices00')
  const main = await asker(s)
  const laptop = second ? await s.pair('Laptop') : null
  if (laptop) await s.poll(laptop, { agents: PROGRAMS })
  const sent = question(s, main, PRICES, 'What does it cost?')
  return { s, main, laptop: laptop!, sent }
}

async function ended() {
  const at = await given()
  const copy = await askRun(at.s)
  await leaves(at.sent)
  await at.s.done(at.main)
  await at.s.drain()
  return { ...at, copy }
}

function ticks({ platform: { clock } }: Bench) {
  const [start, began] = [clock.now().getTime(), performance.now()]
  clock.now = () => new Date(start + performance.now() - began)
}

const asksAt = async (s: Bench, at: At) => (await s.poll(at)).filter(({ sessionId }) => sessionId.startsWith('ask-'))

async function askAt(s: Bench, at: At): Promise<RunSpec> {
  for (let i = 0; i < 480; i++) {
    const [spec] = await asksAt(s, at)
    if (spec) return spec
    await sleep(25)
  }
  throw new Error('No question came to that computer.')
}

const reports = async ({ app }: Pick<Other, 'app'>, at: At, spec: RunSpec, text: string | null) =>
  (await app.request(`/api/runner/runs/${spec.id}/events`, {
    method: 'POST',
    headers: { authorization: `Bearer ${at.token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ leaseToken: spec.leaseToken, events: text === null ? [] : [STARTED, { seq: 2, type: 'done', text }] }),
  })).status

async function commandsAt(s: Bench, at: At, running: readonly string[]): Promise<RunnerCommand[]> {
  const res = await s.call('/api/runner/poll', at.token, { agents: PROGRAMS, accounts: [], running, version: '9.9.9', commands: true, closes: true })
  assert.equal(res.status, 200)
  return ((await res.json()) as { commands: RunnerCommand[] }).commands
}

const triesOf = async (s: Bench, main: RunSpec) => (await asksOf(s, main)).map(({ tries }) => tries)

const endOf = async (s: Bench, { id }: RunSpec) => {
  const { state, reason } = await askRowOf(s.platform.db, id as RunId)
  return [state, reason ?? null]
}

const off = (s: Bench) => s.write('settings', 'computer', { agent: 'claude', models: {}, subagents: { on: false } })

async function looks(s: Bench) {
  await s.drain()
  await s.drain()
}

for (const isLast of [true, false]) test(`a question given to a computer that then says nothing is answered by another one, and the first one’s answer ${isLast ? 'after' : 'before'} it doesn’t count`, async () => {
  const { s, main, laptop, sent } = await given()
  ticks(s)
  const asked = performance.now()
  const copy = await askRun(s)
  const taken = performance.now()
  const saved = await askAt(s, laptop)
  const came = performance.now()
  assert.ok(came - asked >= SILENT - 100 && came - taken < SILENT + 2000, `${came - asked} ${came - taken}`)
  assert.deepEqual([saved.ask ?? null, saved.mode], [null, 'chat'])
  if (!isLast) assert.equal(await reports(s, s.desk, copy, 'It costs 900.'), 409)
  assert.equal(await reports(s, laptop, saved, 'It says 700.'), 200)
  const { text } = await sent.told()
  if (isLast) assert.equal(await reports(s, s.desk, copy, 'It costs 900.'), 409)
  assert.match(text, /only the messages of that chat[\s\S]*It says 700\./)
  assert.doesNotMatch(text, /900/)
  assert.deepEqual(await triesOf(s, main), [2])
})

test('a question that its computer took late and then says nothing about moves as well', async () => {
  const { s, main, laptop, sent } = await given()
  ticks(s)
  await sleep(4000)
  await askRun(s)
  const saved = await askAt(s, laptop)
  assert.equal(await reports(s, laptop, saved, 'It says 700.'), 200)
  assert.match((await sent.told()).text, /It says 700\./)
  assert.deepEqual(await triesOf(s, main), [2])
})

test('after the call the question moves too, not before its time, and the first computer hears stop when it is back', async () => {
  const { s, main, laptop, copy } = await ended()
  s.platform.clock.advance(SILENT - 1)
  await looks(s)
  assert.deepEqual([await asksAt(s, laptop), await triesOf(s, main)], [[], [1]])
  s.platform.clock.advance(1001)
  await looks(s)
  const [saved] = await asksAt(s, laptop)
  assert.deepEqual(await commandsAt(s, s.desk, [copy.id]), [{ type: 'stop', runId: copy.id }])
  assert.equal(await reports(s, s.desk, copy, null), 409)
  assert.equal(await reports(s, laptop, saved!, 'It says 700.'), 200)
  await looks(s)
  const [wake, ...more] = await wakesOf(s, main)
  assert.deepEqual([more.length, await triesOf(s, main)], [0, [2]])
  assert.match(wake!.prompt, /It says 700\./)
})

for (const [what, act] of [
  ['says it has the question', ({ s, copy }) => reports(s, s.desk, copy, null)],
  ['asks for its next work', ({ s, copy }) => commandsAt(s, s.desk, [copy.id])],
  ['reports other work', ({ s, other }) => s.report(other, [])],
] as readonly (readonly [string, (at: { s: Bench; copy: RunSpec; other: RunSpec }) => Promise<unknown>])[]) test(`a slow computer that ${what} keeps the question`, async () => {
  const { s, main, laptop, sent } = await given()
  const copy = await askRun(s)
  await leaves(sent)
  await s.drain()
  s.platform.clock.advance(500)
  await act({ s, copy, other: main })
  s.platform.clock.advance(SILENT + 1000)
  await looks(s)
  assert.deepEqual([await asksAt(s, laptop), await triesOf(s, main)], [[], [1]])
  assert.equal(await reports(s, s.desk, copy, 'It costs 700.'), 200)
})

test('without another computer the question stays, and the first one gets it again when it is back after 6 seconds', async () => {
  const { s, main, sent } = await given(false)
  const copy = await askRun(s)
  s.platform.clock.advance(SILENT + 1000)
  await looks(s)
  const again = await askRun(s)
  assert.equal(again.id, copy.id)
  await s.done(again, { text: 'It costs 700.' })
  assert.match((await sent.told()).text, /It costs 700\./)
  assert.deepEqual(await triesOf(s, main), [1])
})

test('a question that was given again counts from the last time it was given', async () => {
  const { s, main, laptop, copy } = await ended()
  s.platform.clock.advance(4000)
  assert.equal((await askRun(s)).id, copy.id)
  s.platform.clock.advance(SILENT - 1000)
  await looks(s)
  assert.deepEqual(await triesOf(s, main), [1])
  s.platform.clock.advance(2000)
  await looks(s)
  assert.deepEqual([(await asksAt(s, laptop)).length, await triesOf(s, main)], [1, [2]])
})

test('work that was given to a computer that then says nothing stays there', async () => {
  const s = await office()
  const main = await asker(s)
  const laptop = await s.pair('Laptop')
  await s.poll(laptop, { agents: PROGRAMS })
  await s.done(main)
  const build = await s.main({ message: 'Build it' })
  s.platform.clock.advance(SILENT + 1000)
  await looks(s)
  assert.deepEqual(await s.poll(laptop), [])
  assert.equal(await reports(s, s.desk, build, 'Built.'), 200)
})

const beginsAt = async (t: TestContext) => {
  const at = await ended()
  const other = await beside(at.s)
  t.after(() => other.platform.close())
  at.s.platform.clock.advance(SILENT + 1000)
  return { ...at, other }
}

test('at the same moment on two servers: the question is taken back first, so the first computer is refused', async t => {
  const { s, main, laptop, copy, other } = await beginsAt(t)
  const [, status] = await meetAtWrite(s, TAKES_BACK, () => looks(s), () => reports(other, s.desk, copy, 'It costs 900.'))
  assert.equal(status, 409)
  assert.deepEqual([(await asksAt(s, laptop)).length, await triesOf(s, main)], [1, [2]])
})

test('at the same moment on two servers: the first computer reports first, so the question stays', async t => {
  const { s, main, laptop, copy, other } = await beginsAt(t)
  const [status] = await meetAtWrite(other, HOLDS_FOR_REPORT, () => reports(other, s.desk, copy, null), () => looks(s))
  assert.equal(status, 200)
  assert.deepEqual([await asksAt(s, laptop), await triesOf(s, main)], [[], [1]])
  assert.equal(await reports(s, s.desk, copy, 'It costs 700.'), 200)
})

test('a question can’t be taken back before its 5 seconds are over', async () => {
  const { s, copy } = await ended()
  const { asks } = s.runs
  const takes = () => s.platform.db.tx(tx => asks.takeBack(tx, s.me, copy.id as RunId, SILENT))
  s.platform.clock.advance(SILENT - 1)
  assert.deepEqual([await takes(), await endOf(s, copy)], [false, ['running', null]])
  s.platform.clock.advance(1)
  assert.deepEqual([await takes(), await endOf(s, copy)], [true, ['stopped', null]])
})

for (const isTaken of [true, false]) test(`a question ${isTaken ? 'on a silent computer' : 'that no computer took'} ends when it may not go on any more, and the call says why`, async () => {
  const { s, main, laptop, sent } = await given()
  ticks(s)
  const copy = isTaken ? await askRun(s) : null
  if (!isTaken) while (!(await asksOf(s, main)).length) await sleep(10)
  await off(s)
  const began = performance.now()
  assert.match((await sent.told()).text, /didn’t get your question, because sub-agents were turned off/)
  assert.ok(performance.now() - began < SILENT + 2000)
  const [row] = await asksOf(s, main)
  assert.deepEqual([(await askRowOf(s.platform.db, row!.run)).reason, row!.tries, await asksAt(s, laptop)], ['subagents_off', 1, []])
  if (copy) assert.equal(await reports(s, s.desk, copy, 'It costs 900.'), 409)
})

test('stop in the call ends a question on a silent computer after its 5 seconds, and no second one starts', async () => {
  const { s, main, laptop, sent } = await given()
  ticks(s)
  const copy = await askRun(s)
  const began = performance.now()
  await s.subagents.stopAll(s.me, s.me, main.sessionId)
  assert.deepEqual(await endOf(s, copy), ['stopping', null])
  await sent.told()
  const waited = performance.now() - began
  assert.ok(waited > SILENT - 500 && waited < SILENT + 2000, `${waited}`)
  assert.deepEqual([await endOf(s, copy), await asksAt(s, laptop), await triesOf(s, main)], [['stopped', null], [], [1]])
})

const STOPS: readonly (readonly [string, (s: Bench, main: RunSpec) => Promise<unknown>, 'chat_deleted'?])[] = [
  ['the person stops it', (s, main) => s.subagents.stopAll(s.me, s.me, main.sessionId)],
  ['the chat that asked is deleted', (s, main) => s.write('agentSessions', main.sessionId, null)],
  ['the chat that is asked is deleted', s => s.write('agentSessions', 'ses-prices00', null), 'chat_deleted'],
]
for (const [what, act, endsAtOnce] of STOPS) for (const isLate of [false, true]) test(`when ${what} ${isLate ? 'after' : 'before'} the look, a question on a silent computer ends`, async () => {
  const { s, main, copy, laptop } = await ended()
  if (isLate) {
    s.runs.asks.plan = async () => ({ refused: { reason: 'not_held', text: 'No other computer.' } })
    s.platform.clock.advance(SILENT + 1000)
    await looks(s)
    assert.deepEqual(await endOf(s, copy), ['running', null])
  }
  await act(s, main)
  await looks(s)
  if (!isLate) {
    assert.deepEqual(await endOf(s, copy), endsAtOnce ? ['failed', endsAtOnce] : ['stopping', null])
    s.platform.clock.advance(SILENT + 1000)
    await looks(s)
  }
  assert.equal((await endOf(s, copy))[0], endsAtOnce ? 'failed' : 'stopped')
  const commands = (await commandsAt(s, s.desk, [copy.id])).filter(({ type }) => type === 'stop')
  assert.deepEqual([await asksAt(s, laptop), commands], [[], [{ type: 'stop', runId: copy.id }]])
})

test('a stopped question on a computer that is there ends as before, with its own report', async () => {
  const { s, main, copy } = await ended()
  await s.subagents.stopAll(s.me, s.me, main.sessionId)
  s.platform.clock.advance(1)
  assert.deepEqual(await commandsAt(s, s.desk, [copy.id]), [{ type: 'stop', runId: copy.id }])
  s.platform.clock.advance(SILENT + 1000)
  await looks(s)
  assert.deepEqual(await endOf(s, copy), ['stopping', null])
})

test('stopped work on a silent computer waits for its computer as before', async () => {
  const s = await office()
  const main = await asker(s)
  const sub = await s.started(main.id)
  const spec = await s.works(sub.run)
  await s.runs.stop(s.me, spec.id as RunId)
  s.platform.clock.advance(SILENT + 1000)
  await looks(s)
  assert.equal((await s.runs.get(s.me, spec.id as RunId))?.state, 'stopping')
})
