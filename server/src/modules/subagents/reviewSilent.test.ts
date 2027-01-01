import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { RunId } from '../../platform/index.ts'
import type { RunSpec } from '../machines/index.ts'
import { askRowOf } from '../runs/testing/turns.ts'
import { asker, asksOf, leaves, office, oldChat, refusal } from './testing/asks.ts'
import { PROGRAMS, type Bench } from './testing/bench.ts'
import { copyOf, points, review, reviewsOf, round, TEXT } from './testing/reviews.ts'
import { pageOf } from './testing/talks.ts'
import { calm, newsTurn, TO } from './testing/work.ts'

const SILENT = 5000

async function given(second = true) {
  const s = await office()
  await oldChat(s, TO)
  const main = await asker(s)
  await round(s, main, TEXT, points(1))
  const laptop = second ? await s.pair('Laptop') : null
  if (laptop) await s.poll(laptop, { agents: PROGRAMS })
  const sent = review(s, main, 'Round two')
  const copy = await copyOf(s)
  await leaves(sent)
  await s.done(main)
  await calm(s)
  return { s, main, laptop: laptop!, copy }
}

const copiesAt = async (s: Bench, at: Bench['desk']) => (await s.poll(at)).filter(({ sessionId }) => sessionId.startsWith('ask-'))
const reports = async (s: Bench, at: Bench['desk'], spec: RunSpec, text: string) => (await s.call(`/api/runner/runs/${spec.id}/events`, at.token, { leaseToken: spec.leaseToken, events: [{ seq: 1, type: 'started', sessionId: 'agent-copy' }, { seq: 2, type: 'done', text }] })).status
const stateOf = async (s: Bench, { id }: RunSpec) => (await askRowOf(s.platform.db, id as RunId)).state

async function stop(s: Bench): Promise<void> {
  const own = await s.runs.start(s.me, { sessionId: TO, requestId: 'own-work', message: 'Its own work', startedBy: s.me })
  await s.runs.stop(s.me, own.id as RunId)
  await calm(s)
}

async function silent(s: Bench) {
  s.platform.clock.advance(SILENT + 1)
  await calm(s)
}

async function moved() {
  const t = await given()
  await silent(t.s)
  const [second] = await copiesAt(t.s, t.laptop)
  assert.ok(second)
  return { ...t, second }
}

test('a round that moves to another computer counts once, and the first computer’s late answer changes nothing', async () => {
  const { s, main, laptop, copy, second } = await moved()
  assert.match(second.prompt, /This is a review, round 2 of 5/)
  assert.match(second.prompt, /The points you left open[^]*Point number 1/)
  assert.deepEqual((await asksOf(s, main)).map(({ tries }) => tries), [1, 2])
  assert.equal(await reports(s, s.desk, copy, 'All is right.\n\nAgreed'), 409)
  assert.equal(await reports(s, laptop, second, points(2)), 200)
  const wake = await newsTurn(s, main)
  assert.match(wake.prompt, /Round 2 of 5\. Open: 2\./)
  assert.equal((await reviewsOf(s, TO)).length, 1)
  const sent = review(s, wake, 'Round three')
  const third = await copyOf(s)
  assert.match(third.prompt, /This is a review, round 3 of 5/)
  await leaves(sent)
})

test('a Stop in the chat that reviews finds a round that moved to another computer', async () => {
  const { s, main, laptop, second } = await moved()
  await stop(s)
  assert.deepEqual(await reviewsOf(s, TO).then(all => all.map(one => one.stopped)), [true])
  await calm(s)
  await silent(s)
  assert.deepEqual([(await asksOf(s, main)).map(one => one.stopped), await stateOf(s, second), await copiesAt(s, laptop)], [[null, 'person'], 'stopped', []])
  assert.match(await refusal(review(s, await newsTurn(s, main), 'Round three')), /The person stopped your talk/)
})

for (const when of ['before', 'after'] as const) test(`a Stop in the chat that reviews ends a round that a silent computer holds, ${when} its 5 seconds are over, and no other computer gets it`, async () => {
  const { s, main, copy } = await given(false)
  const laptop = await s.pair('Laptop')
  if (when === 'after') s.platform.clock.advance(SILENT + 1)
  await stop(s)
  assert.equal(await stateOf(s, copy), when === 'after' ? 'stopped' : 'stopping')
  await s.poll(laptop, { agents: PROGRAMS })
  await silent(s)
  await silent(s)
  assert.deepEqual([await stateOf(s, copy), await copiesAt(s, laptop), (await asksOf(s, main)).map(({ tries }) => tries)], ['stopped', [], [1, 1]])
  assert.match((await newsTurn(s, main)).prompt, /was stopped by the person/)
})

test('a Stop on the talk ends a round that a silent computer holds at once, without a later look', async () => {
  const { s, main, copy } = await given(false)
  const page = pageOf(s)
  const { id } = await page.talk(main.sessionId)
  s.platform.clock.advance(SILENT + 1)
  assert.equal(await page.stop(main.sessionId, id), 1)
  assert.equal(await stateOf(s, copy), 'stopped')
})
