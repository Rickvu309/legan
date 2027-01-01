import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { RunId } from '../../platform/index.ts'
import type { RunSpec } from '../machines/index.ts'
import { asker, asksOf, leaves, oldChat, question, refusal, wakesOf } from './testing/asks.ts'
import type { Bench } from './testing/bench.ts'
import { copyOf, points, review, reviewsOf, round, TEXT } from './testing/reviews.ts'
import { calm, give, newsTurn, TO, working, workplace } from './testing/work.ts'

const OTHER = 'ses-other000'
const stoppedIn = async (s: Bench, session = TO) => (await reviewsOf(s, session)).map(one => one.stopped)

async function stops(s: Bench, session = TO): Promise<void> {
  const its = await s.main({ sessionId: session, message: 'Its own work' })
  await s.report(its, [])
  await s.runs.stop(s.me, its.id as RunId)
  await s.report(its, [{ type: 'stopped' }])
  await calm(s)
}

type Ends = () => Promise<unknown>
const UNFINISHED: readonly (readonly [string, (s: Bench, main: RunSpec) => Promise<Ends>])[] = [
  ['a question to another chat', async (s, main) => {
    const sent = question(s, main, 'chat-other000')
    const copy = await copyOf(s)
    await leaves(sent)
    return () => s.done(copy, { text: 'Found it.' })
  }],
  ['work for another chat', async (s, main) => {
    await give(s, main, 'Look there', 'chat-other000')
    const its = await working(s, 'Look there', OTHER)
    return () => s.done(its, { text: 'Did it.' })
  }],
  ['a sub-agent', async (s, main) => {
    const its = await s.works((await s.started(main.id)).run)
    return () => s.done(its, { text: 'Made it.' })
  }],
]
for (const [what, starts] of UNFINISHED) test(`a stop in the chat that reviews, when the chat that asked has ended its turn and waits for ${what}, refuses the next round of the turn that follows`, async () => {
  const t = await workplace()
  await oldChat(t.s, OTHER)
  await round(t.s, t.main, TEXT, points(1))
  const ends = await starts(t.s, t.main)
  await t.s.done(t.main)
  await calm(t.s)
  await stops(t.s)
  assert.deepEqual(await stoppedIn(t.s), [true])
  await ends()
  const wake = await newsTurn(t.s, t.main)
  assert.match(await refusal(review(t.s, wake, 'Next round')), /The person stopped your talk/)
})

test('a stop there while work of the same request goes on in the chat that gave this chat its work counts too', async () => {
  const t = await workplace()
  await oldChat(t.s, OTHER)
  await give(t.s, t.main, 'Check the offer', 'chat-other000')
  const its = await working(t.s, 'Check the offer', OTHER)
  await t.s.report(its, [])
  await round(t.s, its, TEXT, points(1))
  await t.s.done(its, { text: 'Not agreed yet.' })
  await calm(t.s)
  await stops(t.s)
  assert.deepEqual(await stoppedIn(t.s), [true])
  await give(t.s, t.main, 'Try once more', 'chat-other000')
  const more = await working(t.s, 'Try once more', OTHER)
  await t.s.report(more, [])
  assert.match(await refusal(review(t.s, more, 'Next round')), /The person stopped your talk/)
})

test('a stop there when nothing of the request is left, or when the person has written again since, leaves the old review as it ended', async () => {
  for (const isNewRequest of [false, true]) {
    const t = await workplace()
    await round(t.s, t.main, TEXT, points(1))
    await t.s.done(t.main)
    await calm(t.s)
    if (isNewRequest) await asker(t.s, { sessionId: t.main.sessionId, message: 'Something else' })
    await stops(t.s)
    assert.deepEqual(await stoppedIn(t.s), [false])
    assert.deepEqual(await wakesOf(t.s, t.main), [])
  }
})

async function lateStop() {
  const t = await workplace()
  await round(t.s, t.main, TEXT, points(1))
  const its = await t.s.main({ sessionId: TO, message: 'Its own work' })
  await t.s.report(its, [])
  await t.s.runs.stop(t.s.me, its.id as RunId)
  await t.s.report(its, [{ type: 'stopped' }])
  t.s.platform.clock.advance(1000)
  return t
}

test('a round sent after the stop, before Legan has handled it, is stopped and says so', async () => {
  const t = await lateStop()
  const sent = review(t.s, t.main, 'After the stop')
  const copy = await copyOf(t.s)
  await calm(t.s)
  await t.s.report(copy, [{ type: 'stopped' }])
  const { text } = await sent.told()
  assert.match(text, /was stopped by the person before it had an answer/)
  assert.doesNotMatch(text, /It agrees/)
  assert.deepEqual([await stoppedIn(t.s), (await asksOf(t.s, t.main)).map(({ stopped }) => stopped)], [[true], [null, 'person']])
  assert.match(await refusal(review(t.s, t.main, 'And again')), /The person stopped your talk/)
})

test('a round of a newer request stays alone, also when it came before Legan has handled the stop', async () => {
  const t = await lateStop()
  await t.s.done(t.main)
  const next = await asker(t.s, { sessionId: t.main.sessionId, message: 'Go on with it' })
  const sent = review(t.s, next, 'New text')
  const copy = await copyOf(t.s)
  await calm(t.s)
  await t.s.done(copy, { text: 'Agreed' })
  assert.match((await sent.told()).text, /It agrees, after one round/)
  assert.deepEqual(await stoppedIn(t.s), [false, false])
  await round(t.s, next, 'Another text', 'Agreed')
})
