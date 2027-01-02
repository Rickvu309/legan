import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { RunId } from '../../platform/index.ts'
import { writeInside } from '../runs/testing/turns.ts'
import { copyOf, points, review, round, TEXT } from './testing/reviews.ts'
import { TALKS_TOPIC } from './talks.ts'
import { pageOf } from './testing/talks.ts'
import { calm, news, PRICES, TO, workplace } from './testing/work.ts'

const WHY = 'Your settings let agents use only the chats that you name with @.'
const AGENT = /The person now lets you use only the chats that they name with @ in this chat, so don’t send another round unless they name that one\./

async function scene() {
  const { s, main } = await workplace()
  const page = pageOf(s)
  const now = async (chat = main.sessionId) => {
    await calm(s)
    const { state, why, mayStop, openPoints } = await page.talk(chat)
    return [state, why, mayStop, openPoints]
  }
  const revs = async () => {
    await calm(s)
    return (await Promise.all([main.sessionId, TO].map(page.signs))).map(([sign]) => sign!.rev)
  }
  return { s, main, page, now, revs, allows: (otherChats?: string) => s.settings({}, { otherChats }) }
}
const OPEN = ['open', null, true, 2]
const SHUT = ['stopped', WHY, false, 0]

test('a review under way ends on both pages when the person allows only the chats that they name, and goes on when they allow the others again', async () => {
  const t = await scene()
  await round(t.s, t.main, TEXT, points(1, 2))
  assert.deepEqual([await t.now(), await t.now(TO)], [OPEN, OPEN])
  const first = await t.revs()
  await t.allows('named')
  assert.deepEqual([await t.now(), await t.now(TO)], [SHUT, SHUT])
  const second = await t.revs()
  assert.ok(second.every((rev, i) => rev > first[i]!), 'both pages get a sign')
  await t.allows()
  assert.deepEqual([await t.now(), await t.now(TO)], [OPEN, OPEN])
  assert.ok((await t.revs()).every((rev, i) => rev > second[i]!), 'both pages get a sign')
})

test('the review goes on when the person names that chat, and while Legan asks first', async () => {
  const t = await scene()
  await round(t.s, t.main, TEXT, points(1, 2))
  await t.allows('ask')
  assert.deepEqual(await t.now(), OPEN)
  await t.allows('named')
  assert.deepEqual(await t.now(), SHUT)
  await writeInside(t.s.platform.db, t.main.id as RunId, `Go on with @${PRICES} please`)
  assert.deepEqual(await t.now(), OPEN)
  const { told } = await round(t.s, t.main, 'Better', 'Agreed')
  assert.match(told, /It agrees, after 2 rounds/)
})

test('another change of the settings gives no sign', async () => {
  const t = await scene()
  await round(t.s, t.main, TEXT, points(1, 2))
  const before = await t.revs()
  await t.s.settings({}, { models: { claude: 'opus' } })
  assert.deepEqual(await t.revs(), before)
  const looks = () => t.s.platform.outbox.waiting([TALKS_TOPIC])
  assert.deepEqual(await looks(), [])
  await t.s.settings({}, { models: { claude: 'sonnet' } })
  assert.deepEqual(await looks(), [], 'no talk is looked at')
  await t.allows('ask')
  assert.equal((await looks()).length, 1)
  assert.deepEqual(await t.revs(), before)
})

test('the agent gets the open points, and hears that no other round may go', async () => {
  const t = await scene()
  const sent = review(t.s, t.main)
  const copy = await copyOf(t.s)
  await t.s.done(t.main)
  sent.told().catch(() => undefined)
  await t.allows('named')
  await t.s.done(copy, { text: points(1, 2) })
  const text = (await news(t.s, t.main)).join('\n')
  assert.match(text, AGENT)
  assert.match(text, /Open: 1 and 2\./)
  assert.doesNotMatch(text, /Then send the next round/)
})

test('a review that has ended keeps its end', async () => {
  const t = await scene()
  await round(t.s, t.main, TEXT, 'Agreed')
  const agreed = await t.now()
  const before = await t.revs()
  await t.allows('named')
  assert.deepEqual([await t.now(), await t.revs()], [agreed, before])
})

test('a review that the agent left stays left', async () => {
  const t = await scene()
  await round(t.s, t.main, TEXT, points(1, 2))
  await t.s.done(t.main)
  assert.equal((await t.now())[0], 'left')
  await t.allows('named')
  assert.equal((await t.now())[0], 'left')
})
