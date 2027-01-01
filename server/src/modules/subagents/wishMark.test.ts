import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { FileId, RunId } from '../../platform/index.ts'
import type { RunSpec } from '../machines/index.ts'
import { allMadeIn, askRowOf } from '../runs/testing/turns.ts'
import { askedWith, mark, sendWith, untilAsked } from './testing/askFiles.ts'
import { MESSAGES_PER_REQUEST } from './limits.ts'
import { asker } from './testing/asks.ts'
import { agreeing } from './testing/consent.ts'
import { makes } from './testing/makes.ts'
import { sentBefore } from './testing/messagesBefore.ts'
import { copyOf, points, review } from './testing/reviews.ts'
import { beside } from './testing/sideBySide.ts'
import { pageOf } from './testing/talks.ts'
import { calm, news, newsTurn, PRICES } from './testing/work.ts'

const WAITS = /The person has to agree first/
const PERSON = 'A file of this message now holds text from someone else, so Legan didn’t send it.'
const AGENT = /didn’t get your question, because a file of this message now holds text from someone else\. You can send the same message again, and then Legan asks the person again\./

async function scene(kind: 'ask' | 'review' = 'ask') {
  const t = await agreeing()
  const id = await makes(t.s, t.main, 'plan.md', 'Text of the plan') as FileId
  const ask = async (from: RunSpec = t.main) => (await sendWith(t.s, from, ['plan.md'], kind).told()).text
  const comes = async () => {
    await t.s.poll(t.s.desk)
    await calm(t.s)
  }
  const isMarked = async () => {
    await mark(t.s, { fileId: id, path: 'plan.md' })
    await comes()
  }
  const last = async () => askRowOf(t.s.platform.db, (await askedWith(t.s, t.main)).at(-1)!.run as RunId)
  return { ...t, id, ask, comes, isMarked, last }
}

for (const kind of ['ask', 'review'] as const) test(`a file that is marked after the yes stops the ${kind}, both read why, and the same message opens a new request and counts once`, async () => {
  const t = await scene(kind)
  await t.ask()
  await t.press('yes')
  await t.isMarked()
  const { state, reason, prompt } = await t.last()
  assert.deepEqual([state, reason, prompt], ['failed', 'mark_unseen', ''])
  const before = await pageOf(t.s).talk(t.main.sessionId)
  assert.deepEqual([before.state, before.why], ['failed', PERSON])
  await t.s.done(t.main)
  assert.match((await news(t.s, t.main)).join('\n'), AGENT)
  const next = await newsTurn(t.s, t.main)
  await allMadeIn(t.s.platform.db, next.id as RunId)
  assert.match(await t.ask(next), WAITS)
  const [wish] = await t.open()
  assert.deepEqual(wish!.files, [{ id: t.id, name: 'plan.md', outside: true }])
  assert.deepEqual(await t.press('yes'), { state: 'sent' })
  const copy = await copyOf(t.s)
  assert.equal(copy.mode, 'outside')
  assert.match(copy.prompt, /Text of the plan/)
  assert.equal(await t.copies(), 1)
  const after = await pageOf(t.s).talk(t.main.sessionId)
  assert.deepEqual([after.state, after.messages], ['waits', 1])
})

test('the talk says of the files that they wait, and not that they went, when the message was not sent', async () => {
  const t = await scene()
  const page = pageOf(t.s)
  const asks = async () => (await page.text((await page.talk(t.main.sessionId)).id)).messages.find(({ side }) => side === 'asks')!
  await t.ask()
  await t.press('yes')
  const waits = await asks()
  assert.deepEqual([waits.files!.length, waits.filesState], [1, 'waits'])
  await t.isMarked()
  const refused = await asks()
  assert.deepEqual([refused.files!.length, refused.filesState], [1, undefined])
  await t.ask()
  await t.press('yes')
  const copy = await copyOf(t.s)
  await t.s.report(copy, [{ type: 'failed', error: 'It broke.' }])
  await calm(t.s)
  assert.equal((await asks()).filesState, 'went')
})

test('a file that is marked while Legan prepares the message stops it before it is sent', async () => {
  const t = await scene()
  await t.ask()
  await t.press('yes')
  await t.s.done(await copyOf(t.s), { text: 'It is right.' })
  const { asks } = t.s.runs
  const { plan } = asks
  asks.plan = async (...asked) => {
    asks.plan = plan
    await mark(t.s, { fileId: t.id, path: 'plan.md' })
    return plan(...asked)
  }
  const { text } = await sendWith(t.s, t.main, ['plan.md'], 'ask', 'And now?').told()
  assert.match(text, /now holds text from someone else, so Legan didn’t send it\. Send the same message again/)
  assert.equal(await t.copies(), 1)
})

test('in the same turn too: a new request, one message, and its answer', async () => {
  const t = await scene()
  await t.ask()
  await t.press('yes')
  await t.isMarked()
  assert.match(await t.ask(), WAITS)
  await t.press('yes')
  const copy = await copyOf(t.s)
  const again = sendWith(t.s, t.main, ['plan.md']).told()
  await t.s.done(copy, { text: 'It is right.' })
  const { text } = await again
  assert.match(text, /has answered, but its answer holds text from someone else/)
  assert.equal(await t.copies(), 1)
})

test('a marked file that only an earlier round named stops the next round in the same way', async () => {
  const t = await scene('review')
  await t.ask()
  await t.press('yes')
  const copy = await copyOf(t.s)
  const answer = sendWith(t.s, t.main, ['plan.md'], 'review').told()
  await t.s.done(copy, { text: points(1) })
  await answer
  const second = review(t.s, t.main, 'Better').told()
  await untilAsked(t.s, t.main, 2)
  await t.isMarked()
  assert.match((await second).text, AGENT)
  assert.match((await review(t.s, t.main, 'Better').told()).text, WAITS)
  await t.press('yes')
  const next = await copyOf(t.s)
  assert.match(next.prompt, /round 2 of 5/)
  assert.equal(await t.copies(), 2)
})

test('at the limit of messages, the one that was not sent may go again, and no other one', async () => {
  const t = await scene()
  await t.ask()
  await t.press('yes')
  await t.isMarked()
  await sentBefore(t.s, t.main, MESSAGES_PER_REQUEST - 1)
  const other = async (message: string) => (await sendWith(t.s, t.main, ['plan.md'], 'ask', message).told()).text
  assert.match(await other('Another one?'), /already sent 20 messages to other chats/)
  assert.match(await t.ask(), WAITS)
  assert.deepEqual(await t.press('yes'), { state: 'sent' })
  await t.s.done(await copyOf(t.s), { text: 'It is right.' })
  await calm(t.s)
  assert.match(await other('One more?'), /already sent 20 messages to other chats/)
  assert.equal(await t.copies(), 1)
})

test('a review, or a new request, with the words of a question that was not sent leaves that question where it is', async () => {
  for (const isNew of [false, true]) {
    const t = await scene()
    await t.ask()
    await t.press('yes')
    await t.isMarked()
    let from = t.main
    if (isNew) {
      await t.s.done(t.main)
      from = await asker(t.s, { sessionId: t.main.sessionId, message: 'And now?' })
      await allMadeIn(t.s.platform.db, from.id as RunId)
    }
    assert.match((await sendWith(t.s, from, ['plan.md'], isNew ? 'ask' : 'review').told()).text, WAITS)
    assert.deepEqual(await t.press('yes'), { state: 'sent' })
    assert.equal(await t.copies(), 2)
  }
})

test('two presses on two servers send the message again once', async test_ => {
  const t = await scene()
  const other = await beside(t.s)
  test_.after(() => other.platform.close())
  await t.ask()
  await t.press('yes')
  await t.isMarked()
  await t.ask()
  const [wish] = await t.open()
  const said = await Promise.all([t.s, other, t.s, other].map(on => t.press('yes', on, wish!.id, wish!.shows)))
  assert.deepEqual([said.map(({ state }) => state), await t.copies()], [['sent', 'sent', 'sent', 'sent'], 1])
})

test('with a chat that the person named, the question is prepared again with the mark, and nobody is asked', async () => {
  const t = await agreeing(`Ask @${PRICES}`)
  const id = await makes(t.s, t.main, 'plan.md', 'Text of the plan') as FileId
  const told = sendWith(t.s, t.main, ['plan.md']).told()
  await untilAsked(t.s, t.main)
  await mark(t.s, { fileId: id, path: 'plan.md' })
  const copy = await copyOf(t.s)
  assert.equal(copy.mode, 'outside')
  await t.s.done(copy, { text: 'Fine.' })
  await told
  assert.deepEqual([await t.states(), await t.copies()], [[], 1])
})

test('once the person agreed to the file with its mark, the message that was not sent goes without another request', async () => {
  const t = await scene()
  await t.ask()
  await t.press('yes')
  await t.isMarked()
  assert.match((await sendWith(t.s, t.main, ['plan.md'], 'ask', 'Something else?').told()).text, WAITS)
  await t.press('yes')
  await t.s.done(await copyOf(t.s), { text: 'Yes.' })
  const again = sendWith(t.s, t.main, ['plan.md']).told()
  const copy = await copyOf(t.s)
  assert.match(copy.prompt, /Is the plan right\?/)
  await t.s.done(copy, { text: 'It is right.' })
  await again
  assert.deepEqual([await t.copies(), (await t.states()).length], [2, 2])
})
