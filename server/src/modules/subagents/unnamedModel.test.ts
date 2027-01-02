import { time } from './choiceRules.ts'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { RunId } from '../../platform/index.ts'
import { turnsIn } from '../runs/testing/turns.ts'
import type { RunSpec } from '../machines/index.ts'
import { againId } from './goesOn.ts'
import { asker, askRun, office, question, refusal, wakesOf } from './testing/asks.ts'
import { bench, type Bench } from './testing/bench.ts'
import { review } from './testing/reviews.ts'
import { PRICES, TO } from './testing/work.ts'

const HOUR = 3_600_000
const SONNET = 'claude-sonnet-5-6'
const OPUS = 'claude-opus-5-6'
const ranOn = (model: string) => ({ type: 'started', sessionId: 'agent-own', model })
const FULL = { window: 'seven_day_opus', hours: 48 }

async function reaches(s: Bench, { window, hours }: typeof FULL = FULL, on: { agent: 'claude' } | { source: string } = { agent: 'claude' }): Promise<string> {
  s.platform.clock.advance(1)
  const other = await s.main({ pick: { ...on, model: OPUS, chosen: true } })
  const resetsAt = new Date(s.platform.clock.now().getTime() + hours * HOUR).toISOString()
  await s.report(other, [{ type: 'failed', error: 'Limit', reason: 'plan_limit', limit: { window, resetsAt } }])
  s.platform.clock.advance(1)
  return resetsAt
}

const CASES = [
  { on: 'Sonnet', ran: [ranOn(SONNET)], full: FULL, goes: true },
  { on: 'Opus', ran: [ranOn(OPUS)], full: FULL, goes: false },
  { on: 'a model that its program did not report', ran: [], full: FULL, goes: false },
  { on: 'Sonnet, at the five-hour limit of the whole plan', ran: [ranOn(SONNET)], full: { window: 'five_hour', hours: 4 }, goes: false },
]

for (const { on, ran, full, goes } of CASES) {
  const name = (what: string) => `nobody named a model, and the last turn ran on ${on}: after ${full === FULL ? 'the weekly limit of Opus' : 'that limit'} ${what} ${goes ? 'goes on' : 'is refused, with the time'}`

  test(name('a message to a sub-agent'), async () => {
    const s = await bench()
    const main = await s.main()
    const sub = await s.started(main.id)
    await s.report(await s.works(sub.run), [...ran, { type: 'question', text: 'Which shelf?' }])
    const until = await reaches(s, full)
    const answer = await s.start(main.id, { to: sub.session, task: 'The left one.' })
    assert.deepEqual(answer.ok ? 'started' : [answer.reason, answer.until], goes ? 'started' : ['plan_limit', until])
  })

  test(name('a message that waited for a sub-agent'), async () => {
    const s = await bench()
    const main = await s.main()
    const sub = await s.started(main.id)
    const spec = await s.works(sub.run)
    assert.ok((await s.start(main.id, { to: sub.session, task: 'The left one.' })).ok)
    await s.done(main)
    await s.report(spec, [...ran, { type: 'done', text: 'One.' }])
    await reaches(s, full)
    await s.drain()
    const [waited] = await s.runs.line.of(s.platform.db, s.me, main.sessionId)
    assert.deepEqual([waited?.state, waited?.reason ?? null, (await turnsIn(s.platform.db, s.me, sub.session)).length], goes ? ['started', null, 2] : ['refused', 'plan_limit', 1])
    s.platform.clock.advance((full.hours + 1) * HOUR)
    await s.drain()
    const [wake] = await wakesOf(s, main)
    assert.equal(/didn’t read the message that you sent while it worked, because its AI is at its plan limit/.test(wake?.prompt ?? ''), !goes)
  })

  for (const [what, send] of [['a question to another chat', (s: Bench, main: RunSpec) => question(s, main, PRICES)], ['a review by another chat', (s: Bench, main: RunSpec) => review(s, main)]] as const) test(name(what), async () => {
    const s = await office()
    const old = await s.main({ sessionId: TO, message: 'How much is it?' })
    await s.report(old, [...ran, { type: 'done', text: 'It costs 700.' }])
    const until = await reaches(s, full)
    const main = await asker(s)
    const sent = send(s, main)
    if (!goes) {
      const text = await refusal(sent)
      return assert.ok(text.includes(`at its plan limit until ${time(until)}`), text)
    }
    const copy = await askRun(s)
    await s.done(copy, { text: 'It says 700.' })
    assert.match((await sent.told()).text, /It says 700\./)
  })

  test(name('a sub-agent whose computer restarted'), async () => {
    const s = await bench()
    const main = await s.main()
    const sub = await s.started(main.id)
    const spec: RunSpec = await s.works(sub.run)
    await s.report(spec, ran)
    await s.done(main)
    await reaches(s, full)
    await s.report(await s.works(sub.run), [...ran, { type: 'failed', error: 'Raw words', reason: 'runner_restarted' }])
    await s.drain()
    const again = (await turnsIn(s.platform.db, s.me, sub.session)).filter(({ request }) => request === againId(spec.id as RunId))
    assert.equal(again.length, goes ? 1 : 0)
  })

  test(name('the next turn of the main chat'), async () => {
    const s = await bench()
    const main = await s.main()
    const sub = await s.started(main.id)
    const spec = await s.works(sub.run)
    await s.report(main, [...ran, { type: 'done', text: 'I wait.' }])
    await s.done(spec)
    await reaches(s, full)
    await s.drain()
    assert.equal((await wakesOf(s, main)).length, goes ? 1 : 0)
    s.platform.clock.advance((full.hours + 1) * HOUR)
    await s.drain()
    assert.equal((await wakesOf(s, main)).length, 1)
  })
}

test('somebody named the model of the last turn and nobody names one for the next: what the last turn reported is no sign, so the limit of Opus counts', async () => {
  const s = await bench()
  const main = await s.main()
  const sub = await s.started(main.id, { pick: { agent: 'claude', model: SONNET } })
  await s.report(await s.works(sub.run), [ranOn(SONNET), { type: 'question', text: 'Which shelf?' }])
  const until = await reaches(s)
  const same = await s.start(main.id, { to: sub.session, task: 'The left one.', pick: { agent: 'claude' } })
  assert.deepEqual(same.ok ? 'started' : [same.reason, same.until], ['plan_limit', until])
  await s.started(main.id, { to: sub.session, task: 'The left one.' })
})

test('the person sets Opus as the default model after the last turn: a chat that goes on keeps its own, and a new sub-agent is refused', async () => {
  const s = await bench()
  const main = await s.main()
  const sub = await s.started(main.id)
  await s.report(await s.works(sub.run), [ranOn(SONNET), { type: 'question', text: 'Which shelf?' }])
  await reaches(s)
  await s.settings({}, { models: { claude: 'opus' } })
  assert.equal((await s.refused(main.id)).reason, 'plan_limit')
  const next = await s.started(main.id, { to: sub.session, task: 'The left one.' })
  assert.equal((await s.works(next.run)).model ?? null, null)
})

for (const [ran, goes] of [[SONNET, true], [OPUS, false]] as const) test(`a check after the next turn is written, before a computer has it, still sees that the last turn ran on ${ran}`, async () => {
  const s = await bench()
  const main = await s.main()
  const sub = await s.started(main.id)
  await s.report(await s.works(sub.run), [ranOn(ran), { type: 'question', text: 'Which shelf?' }])
  const source = (await s.run(sub.run)).choice!.source!
  await reaches(s)
  const seen: (string | null)[] = []
  const next = await s.runs.start(s.me, { sessionId: sub.session, requestId: 'next', message: 'The left one.', startedBy: s.me }, {
    async also(tx, run) {
      const model = await s.runs.chats.nextModel(tx, s.me, sub.session, { source, model: run.requestedModel })
      const limit = await s.runs.chats.limit(tx, s.me, source, model, s.platform.clock.now())
      seen.push(model, limit?.window ?? null)
    },
  })
  assert.deepEqual(seen, [ran, goes ? null : FULL.window])
  await s.report(await s.works(next.id), [])
  assert.equal(await s.runs.chats.nextModel(s.platform.db, s.me, sub.session, { source, model: null }), null)
})

async function wakesAfter(s: Bench, pick: { agent: 'claude' } | { source: string }, model: string | null, ran: string): Promise<number> {
  const main = await s.main({ pick: { ...pick, model, chosen: true } })
  const sub = await s.started(main.id)
  const spec = await s.works(sub.run)
  await s.report(main, [ranOn(ran), { type: 'done', text: 'I wait.' }])
  await s.done(spec)
  await reaches(s, FULL, pick)
  await s.drain()
  return (await wakesOf(s, main)).length
}

for (const [named, ran, goes] of [['best', OPUS, false], ['sonnet', OPUS, false], ['best', SONNET, true], ['sonnet', SONNET, true]] as const) {
  const name = (what: string) => `a turn named ${named} ran on ${ran}: after the weekly limit of Opus ${what} ${goes ? 'starts' : 'waits'}`

  test(name('the next turn of the main chat'), async () => {
    assert.equal(await wakesAfter(await bench(), { agent: 'claude' }, named, ran), goes ? 1 : 0)
  })

  test(name('the turn after a restart'), async () => {
    const s = await bench()
    const main = await s.main({ message: `Use ${named}` })
    const sub = await s.started(main.id, { pick: { agent: 'claude', model: named } })
    const spec: RunSpec = await s.works(sub.run)
    await s.report(spec, [ranOn(ran)])
    await s.done(main)
    await reaches(s)
    await s.report(await s.works(sub.run), [ranOn(ran), { type: 'failed', error: 'Raw words', reason: 'runner_restarted' }])
    await s.drain()
    const again = (await turnsIn(s.platform.db, s.me, sub.session)).filter(({ request }) => request === againId(spec.id as RunId))
    assert.equal(again.length, goes ? 1 : 0)
  })

  test(name('a message to a sub-agent'), async () => {
    const s = await bench()
    const main = await s.main({ message: `Use ${named}` })
    const sub = await s.started(main.id, { pick: { agent: 'claude', model: named } })
    await s.report(await s.works(sub.run), [ranOn(ran), { type: 'question', text: 'Which shelf?' }])
    const until = await reaches(s)
    const answer = await s.start(main.id, { to: sub.session, task: 'The left one.' })
    assert.deepEqual(answer.ok ? 'started' : [answer.reason, answer.until], goes ? 'started' : ['plan_limit', until])
  })
}

test('another name than last time counts: a sub-agent that ran on Opus goes on with Sonnet after the weekly limit of Opus', async () => {
  const s = await bench()
  const main = await s.main({ message: 'Use best, then sonnet' })
  const sub = await s.started(main.id, { pick: { agent: 'claude', model: 'best' } })
  await s.report(await s.works(sub.run), [ranOn(OPUS), { type: 'question', text: 'Which shelf?' }])
  await reaches(s)
  await s.started(main.id, { to: sub.session, task: 'The left one.', pick: { agent: 'claude', model: 'sonnet' } })
})

for (const [named, ran, goes] of [[null, SONNET, false], ['sonnet', SONNET, true], ['best', OPUS, false]] as const) test(`on a hub, a main chat with ${named ?? 'no'} model named ran on ${ran}: after the weekly limit of Opus its next turn ${goes ? 'starts' : 'waits'}`, async () => {
  const s = await bench()
  assert.equal(await wakesAfter(s, { source: await s.hub('Hub box', ['local']) }, named, ran), goes ? 1 : 0)
})
