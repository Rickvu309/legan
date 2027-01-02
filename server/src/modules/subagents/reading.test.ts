import assert from 'node:assert/strict'
import { test } from 'node:test'
import { oldChat } from './testing/asks.ts'
import { sourceOf } from './testing/bench.ts'
import { hands, SAYS } from './testing/consent.ts'
import { open, TAKING } from './testing/messagesNow.ts'
import { laptopFor } from './testing/moving.ts'
import { pageOf } from './testing/talks.ts'
import { calm, give, TO, working, workplace } from './testing/work.ts'

for (const answer of ['yes', 'no'] as const) test(`a ${answer} lasts until the agent reads the next message`, async () => {
  const s = await open({ agents: TAKING.map(program => ({ ...program, forks: true })) })
  await oldChat(s, TO)
  await s.settings({}, { otherChats: 'ask' })
  const spec = await s.begin()
  const h = hands(s, spec.sessionId)
  await h.read(spec)
  await h.press(answer)
  const [id] = await s.handed(spec, 'Compare again')
  assert.equal((await h.read(spec)).isError, answer === 'no')
  assert.deepEqual(await h.states(), [answer === 'no' ? 'read no' : 'read sent'])
  await s.says(spec, s.about(id!, 'read'))
  assert.match((await h.read(spec)).text, /has to agree first/)
  assert.equal((await h.press('yes')).state, 'sent')
  assert.equal((await h.read(spec)).isError, false)
  assert.equal((await h.open()).length, 0)
})

for (const consent of [false, true]) test(`work waits for the person to ${consent ? 'allow a read' : 'answer a question'} in the linked chat`, async () => {
  const { s, main } = await workplace()
  await oldChat(s, 'ses-notes000')
  await give(s, main)
  const spec = await working(s)
  const page = pageOf(s)
  const before = await page.signs(main.sessionId)
  assert.equal((await page.talk(main.sessionId)).state, 'works')
  if (consent) {
    await s.settings({}, { otherChats: 'ask' })
    await s.report(spec, [])
    const h = hands(s, TO)
    const told = await h.read(spec, 'chat-notes000')
    assert.equal((await h.open()).length, 1, told.text)
    await s.done(spec)
  } else await s.report(spec, [{ type: 'question', text: 'Which date?' }])
  await s.done(main)
  await calm(s)
  const talk = await page.talk(main.sessionId)
  assert.deepEqual([talk.kind, talk.chat, talk.state, talk.mayStop], ['work', TO, 'waits', false])
  assert.notDeepEqual(await page.signs(main.sessionId), before)
  if (consent) {
    const sign = await page.signs(main.sessionId)
    await hands(s, TO).press('no')
    await calm(s)
    assert.notDeepEqual(await page.signs(main.sessionId), sign)
    assert.notEqual((await page.talk(main.sessionId)).state, 'waits')
  }
})

test('approved work keeps its place while the agent reads a new message', async () => {
  const s = await open()
  const busy = await s.main({ sessionId: TO, message: 'Check prices' })
  await s.report(busy, [])
  await s.settings({}, { otherChats: 'ask' })
  const main = await s.begin()
  const h = hands(s, main.sessionId)
  await h.write(main, 'work')
  assert.equal((await h.press('yes')).state, 'sent')
  assert.deepEqual(await h.there(), ['Check prices'])
  const [id] = await s.handed(main, 'Compare the dates too')
  await s.says(main, s.about(id!, 'read'))
  await s.done(busy)
  const work = await working(s, SAYS.work)
  assert.equal(work.sessionId, TO)
  assert.match((await h.write(main, 'work', 'Write a summary')).text, /has to agree first/)
})

test('a question approved before the next message reaches the other computer', async () => {
  const s = await open({ agents: TAKING.map(program => ({ ...program, forks: true })) })
  const laptop = await laptopFor(s)
  await s.runs.start(s.me, { sessionId: TO, requestId: 'prices', message: 'Check prices', startedBy: s.me, pick: { source: sourceOf('claude'), machine: laptop.machineId } })
  const [old] = await s.poll(laptop)
  assert.ok(old)
  const res = await s.tell(old, [{ type: 'started', sessionId: 'agent-prices' }, { type: 'done', text: '700' }], s, laptop)
  assert.equal(res.status, 200)
  await s.settings({}, { otherChats: 'ask' })
  const main = await s.begin()
  const h = hands(s, main.sessionId)
  await h.write(main, 'ask')
  assert.equal((await h.press('yes')).state, 'sent')
  const [id] = await s.handed(main, 'Compare the dates too')
  await s.says(main, s.about(id!, 'read'))
  const [copy] = await s.poll(laptop)
  assert.ok(copy)
  assert.match(copy.prompt, /What does it cost/)
  assert.equal((await s.tell(copy, [{ type: 'started', sessionId: 'agent-copy' }, { type: 'done', text: '700' }], s, laptop)).status, 200)
  assert.match((await h.write(main, 'ask', 'What is the date?')).text, /has to agree first/)
})
