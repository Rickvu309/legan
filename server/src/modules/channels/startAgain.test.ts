import assert from 'node:assert/strict'
import { test } from 'node:test'
import { an, settleAll, texts } from './testing/chatting.ts'
import { linkBot, postUpdate, privateMessage, runner, setup, signIn, startCodeOf } from './testing/support.ts'

const ALREADY = 'This chat is linked. Write what you need, or send /now to see your work.'

for (const thread of [undefined, 'on'] as const) test(`a linked person who presses Start again hears that the chat is linked and what to write, with the conversation ${thread ?? 'off'}`, async t => {
  const s = await setup(t, thread ? { thread } : {})
  const { accountId } = await signIn(s, 'an@khachhang.vn')
  const computer = await runner(s, accountId)
  await computer.claim()
  const bot = await linkBot(s, accountId, an)
  await settleAll(s)
  s.telegramCalls.length = 0
  const again = privateMessage(an, { text: '/start' })
  for (const update of [again, again, privateMessage(an, { text: `/start ${startCodeOf(bot.startUrl)}` })]) assert.equal((await postUpdate(s, update)).status, 200)
  await settleAll(s)
  assert.deepEqual(texts(s), [ALREADY, ALREADY], 'one answer for each press, also when Telegram delivers one twice')
  s.telegramCalls.length = 0
  await postUpdate(s, privateMessage(an, { text: '/now' }))
  await settleAll(s)
  assert.deepEqual(texts(s), ['Nothing is working, and nothing waits for you.'], '/now is answered in this state')
  assert.deepEqual(await computer.claim(), [])
})
