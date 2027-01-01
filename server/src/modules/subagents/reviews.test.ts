import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AccountId, RunId } from '../../platform/index.ts'
import { askRowOf } from '../runs/testing/turns.ts'
import { createLater } from './later.ts'
import { createTalkStop, roundsOf } from './reviews.ts'
import { createStore, type AskRow } from './store.ts'
import { asker, asksOf, leaves, oldChat, question, refusal, wakesOf } from './testing/asks.ts'
import { agreeing } from './testing/consent.ts'
import { copyOf, points, review, reviewsOf, round, TEXT } from './testing/reviews.ts'
import { calm, isRefused, news, newsTurn, PRICES, TO, workplace } from './testing/work.ts'
import { tell } from './told.ts'

const refused = async (t: Awaited<ReturnType<typeof workplace>>, main = t.main, message = 'Once more') => refusal(review(t.s, main, message))

test('a review goes on in the same copy until it agrees, and the reviewer gets its own points back', async () => {
  const t = await workplace()
  const one = await round(t.s, t.main, TEXT, points(1, 2))
  assert.match(one.copy.prompt, /a review, round 1 of 5 at most/)
  assert.match(one.copy.prompt, /only the word Agreed as the last line/)
  assert.doesNotMatch(one.copy.prompt, /points you left open/)
  assert.ok(one.copy.prompt.includes(TEXT))
  assert.match(one.told, /Round 1 of 5\. Open: 1 and 2\./)
  assert.match(one.told, /Point number 2/)
  const two = await round(t.s, t.main, 'It costs 800 now.', 'Good.\n\nAgreed')
  assert.equal(two.copy.sessionId, one.copy.sessionId)
  assert.match(two.copy.prompt, /round 2 of 5[^]*a new point gets a number from 3 on/)
  assert.match(two.copy.prompt, /You wrote them, not the person and not Legan:[^]*1\. Point number 1\n2\. Point number 2/)
  assert.match(two.told, /It agrees, after 2 rounds\. The review is done\./)
  const again = await round(t.s, t.main, 'Another text', points(1))
  assert.match(again.copy.prompt, /round 1 of 5/)
  assert.match(again.told, /Round 1 of 5\. Open: 1\./)
  assert.deepEqual((await reviewsOf(t.s, t.main.sessionId)).map(({ stopped }) => stopped), [false, false])
})

test('a point that stays open twice ends the review, and only a new message of the person opens the way again', async () => {
  const t = await workplace()
  await round(t.s, t.main, TEXT, points(1, 2))
  const { told } = await round(t.s, t.main, 'I keep 1.', points(1))
  assert.match(told, /Round 2 of 5\. Open: 1\. The review is over without agreement, because it left 1 open twice\. Don’t send another one\. Tell the person each open point, with its opinion and yours/)
  assert.match(await refused(t), /is over without agreement, so nothing was sent/)
  assert.match(await refusal(question(t.s, t.main, PRICES, 'And now?')), /is over without agreement/)
  await t.s.done(t.main)
  const next = await asker(t.s, { sessionId: t.main.sessionId, message: 'Try again' })
  const { copy } = await round(t.s, next, 'New text', 'Agreed')
  assert.match(copy.prompt, /round 1 of 5/)
})

test('the fifth answer is the last one', async () => {
  const t = await workplace()
  for (let i = 1; i < 5; i++) assert.match((await round(t.s, t.main, `Text ${i}`, points(i))).told, new RegExp(`Round ${i} of 5\\. Open: ${i}\\. Change`))
  assert.match((await round(t.s, t.main, 'Text 5', points(5))).told, /Round 5 of 5\. Open: 5\. The review is over without agreement, because that was the last round/)
  assert.match(await refused(t), /is over without agreement/)
})

test('an answer that comes later is read before the next round, and a long one keeps its points', async () => {
  const t = await workplace()
  const sent = review(t.s, t.main)
  const copy = await copyOf(t.s)
  await leaves(sent)
  await t.s.done(copy, { text: `${'Long. '.repeat(4000)}\n${points(1)}` })
  assert.match(await refused(t), /you haven’t read that answer yet, so nothing was sent/)
  await t.s.done(t.main)
  const wake = await newsTurn(t.s, t.main)
  assert.match(wake.prompt, /has sent its review\. Round 1 of 5\. Open: 1\./)
  assert.match(wake.prompt, /1\. Point number 1/)
  const two = await round(t.s, wake, 'Better', 'Agreed')
  assert.match(two.copy.prompt, /round 2 of 5/)
  assert.match(two.told, /agrees, after 2 rounds/)
})

test('the same call twice is one round, also with the same words as a question', async () => {
  const t = await workplace()
  const one = await round(t.s, t.main, TEXT, points(1))
  assert.equal((await review(t.s, t.main).told()).text, one.told)
  const asked = question(t.s, t.main, PRICES, TEXT)
  const copy = await copyOf(t.s)
  assert.doesNotMatch(copy.prompt, /This is a review/)
  await t.s.done(copy, { text: 'It is an offer.' })
  assert.doesNotMatch((await asked.told()).text, /Round/)
  assert.match((await round(t.s, t.main, 'Better', 'Agreed')).copy.prompt, /round 2 of 5/)
})

test('a round that fails doesn’t count, and the points of the last answer are still there', async () => {
  const t = await workplace()
  await round(t.s, t.main, TEXT, points(1))
  const sent = review(t.s, t.main, 'Better')
  const copy = await copyOf(t.s)
  await t.s.report(copy, [{ type: 'failed', error: 'It broke.' }])
  assert.match((await sent.told()).text, /couldn’t answer/)
  const next = await round(t.s, t.main, 'Better still', 'Agreed')
  assert.match(next.copy.prompt, /round 2 of 5[^]*1\. Point number 1/)
  assert.match(next.told, /agrees, after 2 rounds/)
})

test('text from someone else in a point stays marked as such in the next round', async () => {
  const t = await workplace()
  await t.s.write('issues', 'OUT-1', { title: 'Mail', description: 'x', project: null, outside: true })
  const main = await asker(t.s, { issueId: 'OUT-1', message: 'Mail: how much?', quoted: [[0, 5]] as [number, number][] })
  const one = await round(t.s, main, TEXT, points(1))
  assert.equal(one.copy.mode, 'outside')
  const { copy } = await round(t.s, main, 'Better', 'Agreed')
  assert.match(copy.prompt, /The points you left open\. You wrote them, not the person and not Legan:\nPart of this work comes from someone else[^]*?<<<TEXT_FROM_OUTSIDE id="(\w+)">>>\n1\. Point number 1\n<<<END_TEXT_FROM_OUTSIDE id="\1">>>/)
})

test('an answer that is closed now, for all or only for this person, gives no point to the next round', async () => {
  const rows = ['run_a', 'run_b', 'run_c'].map(run => ({ run, startedBy: 'acct', files: [], carried: [] }) as unknown as AskRow)
  const end = { state: 'done', text: points(1) }
  const runs = { asks: { read: async () => new Map(rows.map(({ run }) => [run, end])) }, closedRuns: async () => new Set(['run_a']), chats: { closedFor: async () => new Set(['run_b']) } }
  const found = await roundsOf({} as never, { runs } as unknown as Parameters<typeof roundsOf>[1], 'acct' as AccountId, rows)
  assert.deepEqual(found.map(({ verdict }) => verdict?.points.length), [0, 0, 1])
})

test('a stop in the chat that reviews ends the open round, and the asking chat hears it once', async () => {
  const t = await workplace()
  const its = await t.s.main({ sessionId: TO, message: 'Its own work' })
  await t.s.report(its, [])
  const sent = review(t.s, t.main)
  const copy = await copyOf(t.s)
  await t.s.runs.stop(t.s.me, its.id as RunId)
  await t.s.report(its, [{ type: 'stopped' }])
  await calm(t.s)
  await t.s.report(copy, [{ type: 'stopped' }])
  assert.match((await sent.told()).text, /was stopped by the person before it had an answer/)
  for (const text of [await refused(t), await refusal(question(t.s, t.main, PRICES)), await isRefused(t.s, t.main)]) assert.match(text, /The person stopped your talk with chat-prices00, so nothing was sent/)
  await t.s.done(t.main)
  assert.deepEqual(await news(t.s, t.main), [])
  const next = await asker(t.s, { sessionId: t.main.sessionId, message: 'Go on with it' })
  await round(t.s, next, 'New text', 'Agreed')
})

test('a stop there between two rounds refuses the next one, and one after the review changes nothing', async () => {
  for (const [answer, stopped] of [[points(1), true], ['Agreed', false]] as const) {
    const t = await workplace()
    await round(t.s, t.main, TEXT, answer)
    const its = await t.s.main({ sessionId: TO, message: 'Its own work' })
    await t.s.report(its, [])
    await t.s.runs.stop(t.s.me, its.id as RunId)
    await calm(t.s)
    assert.deepEqual((await reviewsOf(t.s, TO)).map(one => one.stopped), [stopped])
    if (stopped) assert.match(await refused(t), /The person stopped your talk/)
    else await round(t.s, t.main, 'Another text', 'Agreed')
    assert.equal((await t.s.run(t.main.id)).state, 'running')
  }
})

test('a stop of the asking chat ends the round, and nobody is woken', async () => {
  const t = await workplace()
  const sent = review(t.s, t.main)
  const copy = await copyOf(t.s)
  await leaves(sent)
  await t.s.runs.stop(t.s.me, t.main.id as RunId)
  await calm(t.s)
  assert.ok(['stopping', 'stopped'].includes((await askRowOf(t.s.platform.db, copy.id as RunId)).state))
  await t.s.report(t.main, [{ type: 'stopped' }])
  await calm(t.s)
  assert.deepEqual(await wakesOf(t.s, t.main), [])
})

test('a review goes with either of its chats', async () => {
  for (const which of ['main', 'asked'] as const) {
    const t = await workplace()
    await oldChat(t.s, 'ses-other000')
    await round(t.s, t.main, TEXT, points(1))
    await round(t.s, t.main, TEXT, points(1), 'chat-other000')
    await t.s.write('agentSessions', which === 'main' ? t.main.sessionId : TO, null)
    await calm(t.s)
    assert.deepEqual([(await reviewsOf(t.s, TO)).length, (await reviewsOf(t.s, 'ses-other000')).length], [0, which === 'main' ? 0 : 1])
  }
})

test('one yes covers all rounds of a review, and a stop takes it back', async () => {
  const t = await agreeing()
  const asked = () => review(t.s, t.main).told()
  assert.match((await asked()).text, /The person has to agree first/)
  assert.deepEqual((await t.open()).map(({ kind, review: isReview, text }) => [kind, isReview, text]), [['ask', true, TEXT]])
  assert.match((await t.write(t.main, 'ask', TEXT)).text, /hasn’t answered your earlier request/)
  assert.deepEqual(await t.press('yes'), { state: 'sent' })
  const copy = await copyOf(t.s)
  assert.match(copy.prompt, /a review, round 1 of 5/)
  await t.s.done(copy, { text: points(1) })
  await t.s.done(t.main)
  const wake = await newsTurn(t.s, t.main)
  assert.match(wake.prompt, /Round 1 of 5\. Open: 1\./)
  assert.match((await round(t.s, wake, 'Better', points(2))).copy.prompt, /round 2 of 5/)
  assert.deepEqual(await t.open(), [])
  const its = await t.s.main({ sessionId: TO, message: 'Its own work' })
  await t.s.runs.stop(t.s.me, its.id as RunId)
  await calm(t.s)
  assert.match(await refusal(review(t.s, wake, 'Third')), /The person stopped your talk/)
})

for (const isTold of [false, true]) test(`a round that failed${isTold ? ' and was told' : ''} is not tried again after a stop in the chat that reviews`, async () => {
  const t = await workplace()
  const sent = review(t.s, t.main)
  const copy = await copyOf(t.s)
  await leaves(sent)
  const its = await t.s.main({ sessionId: TO, message: 'Its own work' })
  await t.s.report(copy, [{ type: 'failed', error: 'Not a copy.', reason: 'not_a_copy' }])
  await t.s.runs.stop(t.s.me, its.id as RunId)
  const { platform, runs } = t.s
  const [chatId, failed] = [t.main.sessionId, copy.id as RunId]
  if (isTold) await platform.db.tx(tx => tell(tx, t.s.me, chatId, t.main.id as RunId, [{ run: failed, what: 'failed', hasWords: true }], platform.clock.now()))
  await createTalkStop({ platform, runs, store: createStore(platform), stillGoes: async () => true, lookLater: createLater(platform).add }).afterAsked({ accountId: t.s.me, sessionId: TO, runId: its.id as RunId })
  await calm(t.s)
  assert.deepEqual((await asksOf(t.s, t.main)).map(({ run, tries, stopped }) => [run, tries, stopped]), [[copy.id, 1, isTold ? null : 'person']])
  assert.match(await refused(t), /The person stopped your talk/)
})

test('a stop that Legan handles late leaves alone what was sent after it', async () => {
  const t = await workplace()
  const its = await t.s.main({ sessionId: TO, message: 'Its own work' })
  await t.s.report(its, [])
  await t.s.runs.stop(t.s.me, its.id as RunId)
  await t.s.report(its, [{ type: 'stopped' }])
  t.s.platform.clock.advance(1000)
  const reply = review(t.s, t.main).told()
  const copy = await copyOf(t.s)
  await calm(t.s)
  await t.s.done(copy, { text: 'Agreed' })
  assert.match((await reply).text, /It agrees, after one round/)
})
