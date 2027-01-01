import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { FileId, RunId } from '../../platform/index.ts'
import { secondIn } from '../../platform/testing/index.ts'
import type { RunSpec } from '../machines/index.ts'
import { askRowOf, writeInside } from '../runs/testing/turns.ts'
import { askedWith, sendWith, untilAsked } from './testing/askFiles.ts'
import { asker } from './testing/asks.ts'
import { agreeing } from './testing/consent.ts'
import { makes } from './testing/makes.ts'
import { copyOf, points, review } from './testing/reviews.ts'
import { beside, deadlocksIn, meetAtWrite } from './testing/sideBySide.ts'
import { pageOf } from './testing/talks.ts'
import { calm, news, newsTurn, PRICES, TO } from './testing/work.ts'

const NO = /The person said no to your request about chat-prices00\. Go on without that chat\./
type Scene = Awaited<ReturnType<typeof agreeing>>

async function agreedOnce(t: Scene): Promise<void> {
  await t.write(t.main, 'ask')
  await t.press('yes')
  const told = t.write(t.main, 'ask')
  await t.s.done(await copyOf(t.s), { text: 'It is 700.' })
  await told
}

async function refusesWork(t: Scene, on: Parameters<Scene['press']>[1] = t.s): Promise<void> {
  await t.write(t.main, 'work')
  assert.deepEqual(await t.press('no', on), { state: 'no' })
}

test('a no closes the chat for questions, reviews, work and reading, whatever was agreed before', async () => {
  const t = await agreeing()
  await agreedOnce(t)
  assert.match((await t.read(t.main)).text, /It costs 700/)
  await refusesWork(t)
  for (const act of [() => t.write(t.main, 'ask', 'One more?'), () => t.write(t.main, 'work', 'Other work'), () => review(t.s, t.main).told(), () => t.read(t.main)]) assert.match((await act()).text, NO)
  assert.deepEqual([await t.copies(), await t.open()], [1, []])
})

test('a no to one file closes the chat for the files that the person agreed to', async () => {
  const t = await agreeing()
  for (const name of ['plan.md', 'prices.md']) await makes(t.s, t.main, name, `Text of ${name}`)
  await sendWith(t.s, t.main, ['plan.md']).told()
  await t.press('yes')
  await t.s.done(await copyOf(t.s), { text: 'Fine.' })
  await sendWith(t.s, t.main, ['prices.md'], 'ask', 'Two').told()
  await t.press('no')
  assert.match((await sendWith(t.s, t.main, ['plan.md'], 'ask', 'Three').told()).text, NO)
  assert.deepEqual((await askedWith(t.s, t.main)).map(({ names }) => names), [['plan.md']])
})

test('a new message of the person opens the way again, and a chat that they name needs no question', async () => {
  for (const message of ['And now?', `Ask @${PRICES}`]) {
    const t = await agreeing()
    await agreedOnce(t)
    await refusesWork(t)
    await t.s.done(t.main)
    const next = await asker(t.s, { sessionId: t.main.sessionId, message })
    const told = t.write(next, 'ask', 'And now?').then(({ text }) => text)
    if (message.includes('@')) {
      const first = (await askedWith(t.s, t.main))[0]!.run
      await t.s.done(await t.copy([first]), { text: 'Still 700.' })
      assert.match(await told, /Still 700/)
    } else assert.match(await told, /The person has to agree first/)
  }
})

test('a question that was sent before the no still arrives, and its answer is read', async () => {
  const t = await agreeing()
  await t.write(t.main, 'ask')
  await t.press('yes')
  await refusesWork(t)
  const told = t.write(t.main, 'ask')
  const copy = await copyOf(t.s)
  await t.s.done(copy, { text: 'It is 700.' })
  assert.match((await told).text, /It is 700/)
})

test('a question that was sent before the no and is prepared again after it still arrives', async () => {
  const t = await agreeing()
  const fileId = await makes(t.s, t.main, 'plan.md', 'Text of the plan') as FileId
  await sendWith(t.s, t.main, ['plan.md']).told()
  await t.press('yes')
  await t.s.done(await copyOf(t.s), { text: 'Fine.' })
  const told = t.write(t.main, 'ask', 'And the tax?')
  const first = await untilAsked(t.s, t.main, 2)
  t.s.platform.clock.advance(1_000)
  await refusesWork(t)
  await t.s.files.remove(t.s.me, fileId)
  const copy = await copyOf(t.s)
  assert.notEqual(copy.id, first)
  assert.match(copy.prompt, /And the tax\?/)
  await t.s.done(copy, { text: 'It has tax.' })
  assert.match((await told).text, /It has tax/)
  assert.deepEqual((await askedWith(t.s, t.main)).map(({ tries }) => tries), [1, 2])
})

test('work that was sent before the no still starts', async () => {
  const t = await agreeing()
  await makes(t.s, t.main, 'plan.md', 'The plan')
  const busy = await t.s.main({ sessionId: TO, message: 'Mine first' })
  await t.s.report(busy, [])
  await t.write(t.main, 'work')
  await t.press('yes')
  await sendWith(t.s, t.main, ['plan.md']).told()
  assert.deepEqual(await t.press('no'), { state: 'no' })
  await t.s.done(busy)
  assert.ok((await t.there()).includes('Write the offer'))
})

test('a message that is newer than the no doesn’t arrive once the setting asks first again', async () => {
  const t = await agreeing()
  await agreedOnce(t)
  await refusesWork(t)
  await t.s.settings({}, { otherChats: undefined })
  t.s.platform.clock.advance(1_000)
  const told = t.write(t.main, 'ask', 'One more?')
  const run = await untilAsked(t.s, t.main, 2)
  await t.s.settings({}, { otherChats: 'ask' })
  await t.s.poll(t.s.desk)
  assert.equal((await askRowOf(t.s.platform.db, run as RunId)).reason, 'said_no')
  assert.match((await told).text, /because the person said no to your request about that chat/)
  assert.equal((await pageOf(t.s).talk(t.main.sessionId)).why, 'You said no to this chat.')
})

const inReview = async (t: Scene): Promise<RunSpec> => {
  await review(t.s, t.main).told()
  await t.press('yes')
  return copyOf(t.s)
}

test('a no ends a review under way: the page and the agent read why', async () => {
  const t = await agreeing()
  const copy = await inReview(t)
  const told = review(t.s, t.main).told()
  await t.s.done(copy, { text: points(1) })
  assert.match((await told).text, /Then send the next round/)
  await calm(t.s)
  const page = pageOf(t.s)
  assert.equal((await page.talk(t.main.sessionId)).state, 'open')
  const [sign] = await page.signs(t.main.sessionId)
  await refusesWork(t)
  await calm(t.s)
  const { state, why, mayStop, openPoints } = await page.talk(t.main.sessionId)
  assert.deepEqual([state, why, mayStop, openPoints], ['stopped', 'You said no, so the review ended.', false, 0])
  assert.notEqual((await page.signs(t.main.sessionId))[0]!.rev, sign!.rev)
  assert.match((await review(t.s, t.main, 'Better').told()).text, NO)
})

for (const from of ['the person', 'Legan'] as const) test(`a turn that ${from} starts takes the answer of a round along on one connection, also after a no`, async () => {
  const t = await agreeing()
  const copy = await inReview(t)
  await refusesWork(t)
  await t.s.done(copy, { text: points(1) })
  let prompt = ''
  assert.deepEqual(await secondIn(t.s, async () => {
    await t.s.done(t.main)
    prompt = (from === 'Legan' ? await newsTurn(t.s, t.main) : await t.s.main({ sessionId: t.main.sessionId, message: 'And now?' })).prompt
  }), [])
  assert.match(prompt, /Point number 1/)
  assert.match(prompt, /The person said no to writing to that chat/)
})

test('after a yes to round 1 and a no to round 2, round 2 with only the file of round 1 is refused, and the talk is over', async () => {
  const t = await agreeing()
  for (const name of ['plan.md', 'prices.md']) await makes(t.s, t.main, name, `Text of ${name}`)
  const round = (names: readonly string[], message: string) => sendWith(t.s, t.main, names, 'review', message).told()
  await round(['plan.md'], 'One')
  await t.press('yes')
  const copy = await copyOf(t.s)
  const answer = round(['plan.md'], 'One')
  await t.s.done(copy, { text: points(1) })
  await answer
  await round(['prices.md'], 'Two')
  assert.deepEqual(await t.press('no'), { state: 'no' })
  assert.match((await round(['plan.md'], 'Two again')).text, NO)
  await calm(t.s)
  const { state, why, mayStop } = await pageOf(t.s).talk(t.main.sessionId)
  assert.deepEqual([state, why, mayStop, await t.copies(), await t.open()], ['stopped', 'You said no, so the review ended.', false, 1, []])
})

test('a chat that the person names is open whatever they answered before, and nobody is asked', async () => {
  const t = await agreeing()
  await refusesWork(t)
  await t.s.done(t.main)
  const next = await asker(t.s, { sessionId: t.main.sessionId, message: `Ask @${PRICES}` })
  await t.s.platform.db.query('update subagents_wishes set main_run = $1, request_run = $1 where main_session = $2', [next.id, t.main.sessionId])
  const told = t.write(next, 'ask')
  await t.s.done(await copyOf(t.s), { text: 'It is 700.' })
  assert.match((await told).text, /It is 700/)
  assert.deepEqual([await t.copies(), await t.open()], [1, []])
})

const OPENS = { '@ in a message of the same turn': (t: Scene) => writeInside(t.s.platform.db, t.main.id as RunId, `Go on with @${PRICES} please`), 'the setting': (t: Scene) => t.s.settings({}, { otherChats: undefined }) }
for (const [how, opens] of Object.entries(OPENS)) test(`a chat that the person opens again after a no, by ${how}: the sending, the agent and the page agree that the review goes on`, async () => {
  const t = await agreeing()
  const page = pageOf(t.s)
  const now = async () => {
    await calm(t.s)
    const { state, why, mayStop, openPoints } = await page.talk(t.main.sessionId)
    return [state, why, mayStop, openPoints]
  }
  const first = await inReview(t)
  const one = review(t.s, t.main).told()
  await t.s.done(first, { text: points(1) })
  await one
  await refusesWork(t)
  assert.deepEqual(await now(), ['stopped', 'You said no, so the review ended.', false, 0])
  await opens(t)
  assert.deepEqual(await now(), ['open', null, true, 1])
  const two = review(t.s, t.main, 'Better').told()
  await t.s.done(await copyOf(t.s), { text: points(2, 3) })
  const { text } = await two
  assert.match(text, /Then send the next round/)
  assert.doesNotMatch(text, /said no/)
  assert.deepEqual(await now(), ['open', null, true, 2])
  const three = review(t.s, t.main, 'Even better').told()
  await t.s.done(await copyOf(t.s), { text: 'Agreed' })
  assert.match((await three).text, /It agrees, after 3 rounds/)
})

test('a no still ends the review when the person then allows only the chats that they name', async () => {
  const t = await agreeing()
  const copy = await inReview(t)
  const told = review(t.s, t.main).told()
  await t.s.done(copy, { text: points(1) })
  await told
  await refusesWork(t)
  await t.s.settings({}, { otherChats: 'named' })
  await calm(t.s)
  const { state, why } = await pageOf(t.s).talk(t.main.sessionId)
  assert.deepEqual([state, why], ['stopped', 'You said no, so the review ended.'])
})

test('a round that was sent before the no is still answered, and asks for no other one', async () => {
  const t = await agreeing()
  const copy = await inReview(t)
  await refusesWork(t)
  assert.equal((await pageOf(t.s).talk(t.main.sessionId)).state, 'waits')
  await t.s.done(t.main)
  await t.s.done(copy, { text: points(1) })
  const text = (await news(t.s, t.main)).join('\n')
  assert.match(text, /Point number 1/)
  assert.match(text, /The person said no to writing to that chat, so don’t send another round/)
  assert.doesNotMatch(text, /Then send the next round/)
})

for (const kind of ['ask', 'work'] as const) test(`a no on one server and a message (${kind}) on another at the same time: nothing goes after the no`, async test_ => {
  const t = await agreeing()
  await t.write(t.main, 'work', 'First work')
  await t.press('yes')
  const other = await beside(t.s)
  test_.after(() => other.platform.close())
  await makes(t.s, t.main, 'plan.md', 'The plan')
  await sendWith(t.s, t.main, ['plan.md']).told()
  const before = await t.copies()
  const locks = deadlocksIn(t.s, other)
  const [said, told] = await meetAtWrite(other, /update subagents_wishes set state/, () => t.press('no', other), () => t.write(t.main, kind, 'Another one'))
  assert.deepEqual([said, locks, await t.copies()], [{ state: 'no' }, [], before])
  assert.match(told.text, /said no/)
})

for (const kind of ['ask', 'work'] as const) test(`a no that comes after Legan looked and before it sends (${kind}) still keeps the message back`, async test_ => {
  const t = await agreeing()
  for (const name of ['plan.md', 'prices.md']) await makes(t.s, t.main, name, `Text of ${name}`)
  await t.write(t.main, 'work', 'First work')
  await t.press('yes')
  const other = await beside(t.s)
  test_.after(() => other.platform.close())
  await sendWith(t.s, t.main, ['plan.md']).told()
  const before = await t.copies()
  const { db } = t.s.platform
  const query = db.query.bind(db)
  let said: unknown = null
  db.query = (async (sql: string, values?: unknown[]) => {
    const found = await query(sql, values)
    if (!said && /from subagents_wishes where account_id = \$1 and main_session = \$2 order by n/.test(sql)) {
      said = 'now'
      said = await t.press('no', other)
    }
    return found
  }) as typeof db.query
  const { text } = await t.write(t.main, kind, 'Another one')
  assert.deepEqual([said, await t.copies()], [{ state: 'no' }, before])
  assert.match(text, /said no/)
})
