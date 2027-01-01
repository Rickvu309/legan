import assert from 'node:assert/strict'
import { test } from 'node:test'
import { oldChat } from './testing/asks.ts'
import { hands } from './testing/consent.ts'
import { open, TAKING } from './testing/messagesNow.ts'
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
