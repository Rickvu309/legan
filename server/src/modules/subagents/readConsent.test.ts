import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { RunId } from '../../platform/index.ts'
import { oldChat } from './testing/asks.ts'
import { hands, agreeing, SAYS } from './testing/consent.ts'
import { open, TAKING } from './testing/messagesNow.ts'
import { nowScene } from './testing/nowToSub.ts'
import { pageOf } from './testing/talks.ts'
import { copyOf, points, review } from './testing/reviews.ts'
import { calm, PRICES, TO, turnsOf, working } from './testing/work.ts'

const FORKING = TAKING.map(program => ({ ...program, forks: true }))
async function inTurn() {
  const s = await open({ agents: FORKING })
  await oldChat(s, TO, [['How much is it?', 'It costs 700.']])
  await s.settings({}, { otherChats: 'ask' })
  const spec = await s.begin()
  return { s, spec, h: hands(s, spec.sessionId) }
}
const reads = async (t: Awaited<ReturnType<typeof inTurn>>, text = 'And be quick.', also: string[] = []) => {
  const { id } = await t.s.writes(text)
  await t.s.polls([t.spec.id, ...also])
  await t.s.says(t.spec, t.s.about(id, 'read'))
}

for (const answer of ['yes', 'no'] as const) for (const kind of ['read', 'work'] as const) test(`${kind}: the message is written, then the person presses ${answer}, then the agent reads the message`, async () => {
  const { s, spec, h } = await inTurn()
  await h.use(spec, kind)
  const [id] = await s.handed(spec, 'And be quick.')
  s.platform.clock.advance(1000)
  await h.press(answer)
  await s.says(spec, s.about(id!, 'read'))
  const told = kind === 'read' ? await h.read(spec) : await h.write(spec, 'work', 'Write another one')
  if (answer === 'yes') assert.doesNotMatch(told.text, /has to agree first/)
  else assert.match(told.text, /said no/)
})

test('retry of a question after the message was read', async () => {
  const t = await inTurn()
  await t.h.write(t.spec, 'ask')
  assert.equal((await t.h.press('yes')).state, 'sent')
  const copy = await t.h.copy()
  await reads(t, 'And be quick.', [copy.id])
  await t.s.says(copy, { type: 'failed', reason: 'conversation_gone', error: 'It broke.' })
  await calm(t.s)
  const again = await t.h.copy([copy.id])
  assert.match(again.prompt, /What does it cost/)
})

test('repeat of approved work that still waits, after the message was read', async () => {
  const t = await inTurn()
  await t.s.main({ sessionId: TO, message: 'Busy' })
  await t.h.write(t.spec, 'work')
  await t.h.press('yes')
  await reads(t)
  const told = await t.h.write(t.spec, 'work')
  assert.match(told.text, /has this work already, so nothing was sent twice/)
  assert.deepEqual(await t.h.open(), [])
  assert.equal(await t.h.copies(), 1)
})

for (const answer of ['yes', 'no'] as const) test(`review: first round agreed, message read, ${answer}`, async () => {
  const t = await inTurn()
  const first = await review(t.s, t.spec).told()
  assert.match(first.text, /agree first/)
  await t.h.press('yes')
  const sent = review(t.s, t.spec).told()
  const copy = await copyOf(t.s)
  await t.s.says(copy, { type: 'started', sessionId: 'agent-copy' }, { type: 'done', text: points(1, 2) })
  assert.match((await sent).text, /Point number 1/)
  await calm(t.s)
  await reads(t)
  assert.match((await review(t.s, t.spec, 'I changed 1').told()).text, /agree first/)
  const page = pageOf(t.s)
  const sign = () => page.signs(t.spec.sessionId)
  const before = await sign()
  await t.h.press(answer)
  await calm(t.s)
  assert.notDeepEqual(await sign(), before)
  const { state, round } = await page.talk(t.spec.sessionId)
  assert.deepEqual([state, round], answer === 'yes' ? ['waits', 2] : ['stopped', 1])
  if (answer === 'no') {
    await reads(t, 'Another message')
    await calm(t.s)
    assert.equal((await page.talk(t.spec.sessionId)).state, 'open')
    assert.match((await review(t.s, t.spec, 'I changed 2').told()).text, /agree first/)
  }
})

test('named: a chat with @ in the first message needs no yes after a message was read', async () => {
  const s = await open({ agents: FORKING })
  await oldChat(s, TO)
  await s.settings({}, { otherChats: 'ask' })
  const spec = await s.begin(`Look at @${PRICES}`)
  const h = hands(s, spec.sessionId)
  assert.equal((await h.read(spec)).isError, false)
  const [id] = await s.handed(spec, 'And be quick.')
  await s.says(spec, s.about(id!, 'read'))
  const told = await h.read(spec)
  assert.equal(told.isError, false)
})

test('off: with messages now off a read message ends no yes', async () => {
  const t = await inTurn()
  await t.h.read(t.spec)
  await t.h.press('yes')
  await reads(t)
  t.s.platform.config.messagesNow = false
  assert.match((await t.h.read(t.spec)).text, /It costs 700/)
  t.s.platform.config.messagesNow = true
  assert.match((await t.h.read(t.spec)).text, /has to agree first/)
})

test('send then no: a question approved, then a no, then its copy is made again', async () => {
  const t = await agreeing()
  await t.write(t.main, 'ask')
  await t.press('yes')
  const copy = await t.copy()
  await t.write(t.main, 'work')
  await t.press('no')
  await t.s.report(copy, [{ type: 'failed', reason: 'conversation_gone', error: 'x' }])
  await calm(t.s)
  assert.match((await t.copy([copy.id])).prompt, /What does it cost/)
})

async function approved() {
  const s = await open()
  const busy = await s.main({ sessionId: TO, message: 'Busy' })
  await s.report(busy, [])
  await s.settings({}, { otherChats: 'ask' })
  const main = await s.begin()
  const h = hands(s, main.sessionId)
  await h.write(main, 'work')
  assert.equal((await h.press('yes')).state, 'sent')
  const { id } = await s.writes('And be quick.')
  await s.polls([main.id, busy.id])
  await s.says(main, s.about(id, 'read'))
  return { s, busy, main, h }
}
test('lost: approved work begins, its computer is lost, and it begins again', async () => {
  const { s, busy } = await approved()
  await s.done(busy)
  const work = await working(s, SAYS.work)
  await s.loses()
  await calm(s)
  const last = (await turnsOf(s)).at(-1)!
  const again = await s.works(last.id)
  assert.match(again.prompt, /Write the offer/)
  assert.ok(work)
})

test('stop of the busy chat, then the person goes on there', async () => {
  const { s, busy } = await approved()
  await s.runs.stop(s.me, busy.id as RunId)
  await s.report(busy, [{ type: 'stopped' }])
  await calm(s)
  const next = await s.main({ sessionId: TO, message: 'Go on' })
  await s.done(next)
  await calm(s)
  assert.ok(!(await turnsOf(s)).some(one => one.message === SAYS.work))
})

test('a message from another agent does not count as a new message from the person', async () => {
  const c = await nowScene()
  await c.says('Compare the dates')
  const [id] = await c.ids()
  await c.gets(c.spec)
  await c.reports(c.spec, { type: 'message', id, state: 'read' })
  assert.deepEqual(await c.states(), ['read'])
  assert.equal(await c.s.runs.chats.lastRead(c.s.platform.db, c.s.me, c.sub.session), null)
})

test('an edit written after a yes counts when it is read', async () => {
  const { s, h, spec } = await inTurn()
  await h.read(spec)
  const { id, requestId } = await s.writes('One')
  await s.press('remove', id)
  await h.press('yes')
  const edited = await s.writes('Two', { insteadOf: [requestId] })
  await s.gets(spec)
  assert.equal((await h.read(spec)).isError, false)
  await s.says(spec, s.about(edited.id, 'read'))
  assert.match((await h.read(spec)).text, /has to agree first/)
})

test('approved work that runs is not offered a second time after a new message', async () => {
  const { s, busy, h, main } = await approved()
  await s.done(busy)
  const work = await working(s, SAYS.work)
  await s.report(work, [])
  assert.match((await h.write(main, 'work')).text, /has this work already, so nothing was sent twice/)
  assert.deepEqual(await h.open(), [])
  assert.equal(await h.copies(), 1)
})

test('a message written at the time of a yes does not cancel it when read', async () => {
  const { s, h, spec } = await inTurn()
  await h.read(spec)
  const { id } = await s.writes('Compare again')
  await h.press('yes')
  await s.gets(spec)
  await s.says(spec, s.about(id, 'read'))
  assert.match((await h.read(spec)).text, /It costs 700/)
})
