import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ADDS_TURN, CHANGES_TURN } from '../runs/testing/turns.ts'
import { answer, asker, askRun, asksOf, leaves, question, wakesOf } from './testing/asks.ts'
import type { Bench } from './testing/bench.ts'
import { points, reviewsOf, round, TEXT } from './testing/reviews.ts'
import { beside, meetAtQuery, settle, type Other } from './testing/sideBySide.ts'
import { scene } from './testing/waiting.ts'
import { calm, give, news, PRICES, TO, working, workplace } from './testing/work.ts'

const DELETED = /didn’t answer your question, because that chat was deleted/g
const ANSWER = 'It costs 812.'

const deletes = async ({ records, platform }: Pick<Other, 'records' | 'platform'>, s: Bench) => {
  const [changed] = await records.mutate(s.me, 'browser', [{ mutationId: 'delete-asked', collection: 'agentSessions', id: TO, op: 'delete' }])
  assert.equal(changed!.status, 'applied')
  await platform.outbox.drain()
}
const copies = async (s: Bench) => (await s.poll(s.desk)).filter(({ sessionId }) => sessionId.startsWith('ask-'))

test('a question isn’t written when the asked chat is deleted at that moment on another server', async t => {
  const { s, main } = await workplace()
  const other = await beside(s)
  t.after(() => other.platform.close())
  let told: { text: string; isError: boolean } | null = null
  const race = await meetAtQuery(s, [ADDS_TURN, /insert into subagents_asks/], 0, async () => { told = await question(s, main, PRICES).told() }, () => deletes(other, s))
  await settle(s, other)
  assert.ok(race.isMet)
  assert.ok(told!.isError)
  assert.match(told!.text, /no chat named chat-prices00/)
  assert.deepEqual(await asksOf(s, main), [])
  assert.deepEqual(await copies(s), [])
})

test('a question isn’t given to a computer when the asked chat was deleted before, and the chat that asked hears it once', async () => {
  const { s, main } = await workplace()
  await leaves(question(s, main, PRICES))
  await s.write('agentSessions', TO, null)
  assert.deepEqual(await copies(s), [])
  await s.done(main)
  const told = await news(s, main)
  assert.equal(told.length, 1)
  assert.equal(told[0]!.match(DELETED)?.length, 1)
})

for (const says of ['nothing more', 'that it stopped', 'an answer after all'] as const) test(`the asked chat is deleted while its copy answers, and the computer says ${says}: the chat that asked is woken once`, async () => {
  const { s, main } = await workplace()
  await leaves(question(s, main, PRICES))
  const copy = await askRun(s)
  await s.report(copy, [])
  await s.done(main)
  await calm(s)
  await s.write('agentSessions', TO, null)
  await calm(s)
  const [ask] = await asksOf(s, main)
  assert.equal(ask!.stopped, null)
  if (says !== 'nothing more') await s.call(`/api/runner/runs/${copy.id}/events`, s.desk.token, { leaseToken: copy.leaseToken, events: [{ seq: 2, ...(says === 'that it stopped' ? { type: 'stopped' } : { type: 'done', text: ANSWER }) }] })
  s.platform.clock.advance(31 * 60_000)
  const told = await news(s, main)
  assert.equal(told.length, 1)
  assert.equal(told[0]!.match(DELETED)?.length, 1)
  assert.doesNotMatch(told[0]!, new RegExp(ANSWER))
  assert.equal((await news(s, main)).length, 1)
})

test('a call that still waits hears at once that the asked chat was deleted, and no turn says it again', async () => {
  const { s, main } = await workplace()
  const reply = question(s, main, PRICES).told()
  await s.report(await askRun(s), [])
  await s.write('agentSessions', TO, null)
  await calm(s)
  assert.match((await reply).text, DELETED)
  await s.done(main)
  assert.deepEqual(await news(s, main), [])
})

for (const first of ['answer', 'deletion'] as const) test(`the finished answer and the deletion meet, the ${first} is first: the chat that asked hears one of the two`, async t => {
  const { s, main } = await workplace()
  const other = await beside(s)
  t.after(() => other.platform.close())
  await leaves(question(s, main, PRICES))
  const copy = await askRun(s)
  await s.report(copy, [])
  await s.done(main)
  await calm(s)
  const answers = async ({ app }: Pick<Other, 'app'>) => (await app.request(`/api/runner/runs/${copy.id}/events`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${s.desk.token}` }, body: JSON.stringify({ leaseToken: copy.leaseToken, events: [{ seq: 2, type: 'done', text: ANSWER }] }) })).status
  const race = first === 'answer'
    ? await meetAtQuery(s, [CHANGES_TURN, /never/], 0, () => answers(s), () => deletes(other, s))
    : await meetAtQuery(other, [/ask is not null and state in \('queued', 'running'\) order by n for update/, /never/], 0, () => deletes(other, s), () => answers(s))
  assert.ok(race.isMet)
  await settle(s, other)
  s.platform.clock.advance(60_000)
  await settle(s, other)
  const told = await news(s, main)
  assert.equal(told.length, 1)
  assert.equal(Number(told[0]!.includes('that chat was deleted')) + Number(told[0]!.includes(ANSWER)), 1, told[0])
})

const undone = async (s: Bench, session = TO) => {
  const last = (await s.records.get(s.me, 'agentSessions', session))!.data!
  await s.write('agentSessions', session, null)
  s.platform.clock.advance(100)
  await s.write('agentSessions', session, { title: last['title'] })
}

test('a chat is deleted, comes back and is asked anew before the deletion is handled: the new question is answered', async () => {
  const { s, main } = await workplace()
  await undone(s)
  await s.done(await s.main({ sessionId: TO, message: 'Again' }))
  const reply = question(s, main, PRICES).told()
  const copy = await askRun(s)
  await s.report(copy, [])
  await calm(s)
  await s.call(`/api/runner/runs/${copy.id}/events`, s.desk.token, { leaseToken: copy.leaseToken, events: [{ seq: 2, type: 'done', text: ANSWER }] })
  assert.match((await reply).text, new RegExp(ANSWER))
})

test('a chat is deleted, comes back and gets new work before the deletion is handled: the work goes on and its result comes', async () => {
  const { s, main } = await workplace()
  await undone(s)
  await s.done(await s.main({ sessionId: TO, message: 'Again' }))
  await give(s, main)
  await calm(s)
  await s.done(main)
  await s.done(await working(s), { text: ANSWER })
  await calm(s)
  assert.match((await wakesOf(s, main)).at(-1)?.prompt ?? '', new RegExp(ANSWER))
})

test('a main chat is deleted, comes back and starts new work before the deletion is handled: its question and its sub-agent go on, and both are told', async () => {
  const { s, main: before } = await workplace()
  await s.done(before)
  await undone(s, before.sessionId)
  const main = await asker(s, { sessionId: before.sessionId, message: 'Again' })
  const sub = await s.works((await s.started(main.id)).run)
  await leaves(question(s, main, PRICES))
  const copy = await askRun(s)
  await calm(s)
  await s.done(main)
  await s.done(copy, { text: ANSWER })
  await s.done(sub, { text: 'Found 700' })
  await calm(s)
  const told = (await wakesOf(s, main)).map(({ prompt }) => prompt).join()
  assert.match(told, new RegExp(ANSWER))
  assert.match(told, /Found 700/)
})

test('a sub-agent is deleted, comes back and gets a message before the deletion is handled: it reads the message, and nobody is told of a deletion', async () => {
  const { s, main, sub, spec, says, own } = await scene()
  await s.done(spec)
  await undone(s, sub.session)
  assert.match(await says('Next').then(({ text }) => text), /A1/)
  await calm(s)
  const next = (await own()).at(-1)!
  assert.equal(next.message, 'Next')
  await s.done(main)
  await s.done(await s.works(next.id), { text: ANSWER })
  await calm(s)
  const told = (await wakesOf(s, main)).map(({ prompt }) => prompt).join()
  assert.match(told, new RegExp(ANSWER))
  assert.doesNotMatch(told, /was deleted/)
})

for (const restored of ['that asked', 'that was asked'] as const) test(`the chat ${restored} is deleted and comes back before the deletion is handled: both chats still show their talk`, async () => {
  const { s, main } = await workplace()
  await answer(s, main, PRICES, 'How much?', ANSWER)
  await s.done(main)
  await calm(s)
  const shown = async (session: string) => ((await s.records.get(s.me, 'agentSessions', session))!.data!['talks'] as { id: string }[]).map(({ id }) => id)
  const before = [await shown(main.sessionId), await shown(TO)]
  assert.deepEqual(before.map(({ length }) => length), [1, 1])
  await undone(s, restored === 'that asked' ? main.sessionId : TO)
  await calm(s)
  assert.deepEqual([await shown(main.sessionId), await shown(TO)], before)
})

for (const restored of ['that asked', 'that was asked'] as const) test(`the chat ${restored} is deleted and comes back before the deletion is handled: their open review goes on with the next round`, async () => {
  const { s, main } = await workplace()
  await round(s, main, TEXT, points(1))
  const before = await reviewsOf(s, main.sessionId)
  assert.equal(before.length, 1)
  await undone(s, restored === 'that asked' ? main.sessionId : TO)
  await calm(s)
  assert.deepEqual(await reviewsOf(s, main.sessionId), before)
  if (restored === 'that was asked') await s.done(await s.main({ sessionId: TO, message: 'Again' }))
  assert.match((await round(s, main, 'The offer: 690, on 3 May.', points(2))).told, /Round 2 of/)
})
