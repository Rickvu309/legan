import assert from 'node:assert/strict'
import { test } from 'node:test'
import { asker, asksOf, leaves, question } from './testing/asks.ts'
import { agreeing } from './testing/consent.ts'
import { copyOf, points, review, round, TEXT } from './testing/reviews.ts'
import { calm, newsTurn, PRICES, workplace } from './testing/work.ts'

for (const text of ['', 'I still don’t like it.']) test(`an answer ${text ? 'without numbered points' : 'without a word'} counts as a round, and the points from before stay open`, async () => {
  const t = await workplace()
  await round(t.s, t.main, TEXT, points(1, 2))
  const two = await round(t.s, t.main, 'Better', text)
  if (text) assert.match(two.told, /Round 2 of 5\. It didn’t agree, and it gave no numbered points\. Its points from before are still open: 1 and 2\./)
  const three = await round(t.s, t.main, 'Better still', points(2))
  assert.match(three.copy.prompt, /round 3 of 5[^]*You left points open before[^]*a new point gets a number from 3 on[^]*1\. Point number 1\n2\. Point number 2/)
  assert.match(three.told, /over without agreement, because it left 2 open twice/)
})

for (const [how, end] of [['at the plan limit of its AI', 'plan_limit'], ['on a computer that is lost', 'lost']] as const) test(`a round that ends ${how} is no answered round, and doesn’t hide a point that is open twice`, async () => {
  const t = await workplace()
  await round(t.s, t.main, TEXT, points(1))
  const sent = review(t.s, t.main, 'Better')
  const copy = await copyOf(t.s)
  let main = t.main
  if (end === 'plan_limit') {
    await t.s.report(copy, [{ type: 'failed', reason: 'plan_limit', error: 'The plan limit is reached.' }])
    assert.match((await sent.told()).text, /couldn’t answer/)
  } else {
    await leaves(sent)
    await t.s.report(copy, [])
    await t.s.done(t.main)
    t.s.platform.clock.advance(10 * 60_000)
    await t.s.runs.sweep()
    await calm(t.s)
    main = await newsTurn(t.s, t.main)
    assert.match(main.prompt, /couldn’t answer[^]*lost contact/)
    assert.doesNotMatch(main.prompt, /Round \d of 5/)
  }
  const next = await round(t.s, main, 'Better still', points(1))
  assert.match(next.copy.prompt, /round 2 of 5[^]*1\. Point number 1/)
  assert.match(next.told, /Round 2 of 5\. Open: 1\. The review is over without agreement, because it left 1 open twice/)
  assert.equal((await asksOf(t.s, t.main)).length, 3)
})

test('a long review says only that it is shortened, and a long answer to a question says what helps', async () => {
  const t = await workplace()
  const long = `${'Long. '.repeat(6000)}\n${points(1)}`
  const { told } = await round(t.s, t.main, TEXT, long)
  assert.match(told, /1\. Point number 1\n\n\(Shortened, because it is long\.\)$/)
  const sent = question(t.s, t.main, PRICES)
  await t.s.done(await copyOf(t.s), { text: long })
  assert.match((await sent.told()).text, /\(Cut here, because it is long\. If you need more, ask that chat a new question about exactly the part you need\.\)$/)
  const later = review(t.s, t.main, 'Better')
  const copy = await copyOf(t.s)
  await leaves(later)
  await t.s.done(t.main)
  await t.s.done(copy, { text: `${'Long. '.repeat(6000)}\n${points(2)}` })
  const wake = await newsTurn(t.s, t.main)
  assert.match(wake.prompt, /\(Shortened, because it is long\.\)/)
  assert.match(wake.prompt, /2\. Point number 2/)
  assert.doesNotMatch(wake.prompt, /Cut|Ask for the rest/)
})

test('one yes covers questions and reviews to that chat until the request is done, and a new message of the person asks again', async () => {
  const t = await agreeing()
  assert.match((await review(t.s, t.main).told()).text, /The person has to agree first/)
  await t.press('yes')
  await t.s.done(await copyOf(t.s), { text: 'Agreed' })
  await t.s.done(t.main)
  const wake = await newsTurn(t.s, t.main)
  const asked = question(t.s, wake, PRICES)
  await t.s.done(await copyOf(t.s), { text: 'It costs 700.' })
  assert.match((await asked.told()).text, /It costs 700/)
  assert.match((await round(t.s, wake, 'A different text', 'Agreed')).copy.prompt, /round 1 of 5/)
  assert.deepEqual(await t.open(), [])
  await t.s.done(wake)
  const next = await asker(t.s, { sessionId: t.main.sessionId, message: 'And now this' })
  assert.match((await review(t.s, next, 'A third text').told()).text, /The person has to agree first/)
})
