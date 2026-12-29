import assert from 'node:assert/strict'
import { test } from 'node:test'
import { an, onTelegram, settleAll, texts } from './testing/chatting.ts'
import { postUpdate, privateMessage, runner, setup, signIn } from './testing/support.ts'
import { talking } from './testing/talking.ts'

const NEW = '/new and your request: always a new issue'
const NOW = '/now: what needs you, what is working and what is ready to check'
const PAUSE = '/pause: no notices until you send /pause off'

const HELD = ['Write what you need and I start work on it.', '', NEW, NOW, '/stop: stop the work you started here and your waiting messages']
const TALKS = ['Ask me a question, or write what you need and I start work on it.', '', NEW, NOW, '/stop: stop my answer, the work you started here and your waiting messages']

for (const thread of [undefined, 'on'] as const) {
  const state = `with the conversation ${thread ?? 'off'}`

  for (const notices of [true, false]) test(`/help says what to write and names the commands that work, ${state} and notices ${notices ? 'on' : 'off'}`, async t => {
    const s = await setup(t, thread ? { thread } : {})
    s.platform.config.bot.notices = notices
    const { accountId } = await signIn(s, 'an@khachhang.vn')
    const computer = await runner(s, accountId)
    await computer.claim()
    await onTelegram(s, accountId)
    s.telegramCalls.length = 0
    const asked = privateMessage(an, { text: '/help' })
    for (const update of [asked, asked]) assert.equal((await postUpdate(s, update)).status, 200)
    await settleAll(s)
    assert.deepEqual(texts(s), [[...(thread ? TALKS : HELD), ...(notices ? [PAUSE] : [])].join('\n')])
    assert.deepEqual(await computer.claim(), [])
    assert.deepEqual(await s.records.list(accountId, 'issues'), [])
  })

  test(`each command that /help names is answered and starts no work of its own, ${state}`, async t => {
    const s = await setup(t, thread ? { thread } : {})
    s.platform.config.bot.notices = true
    const { accountId } = await signIn(s, 'an@khachhang.vn')
    const computer = await runner(s, accountId)
    await computer.claim()
    await onTelegram(s, accountId)
    for (const command of ['/new', '/now', '/stop', '/pause', '/pause off']) {
      s.telegramCalls.length = 0
      await postUpdate(s, privateMessage(an, { text: command }))
      await settleAll(s)
      assert.equal(texts(s).length, 1, command)
      assert.deepEqual(await computer.claim(), [], command)
    }
  })
}

test('/help with a request behind it starts work, with the conversation off', async t => {
  const s = await setup(t)
  const { accountId } = await signIn(s, 'an@khachhang.vn')
  const computer = await runner(s, accountId)
  await computer.claim()
  await onTelegram(s, accountId)
  await postUpdate(s, privateMessage(an, { text: '/help me write the price list' }))
  await settleAll(s)
  assert.equal((await computer.claim()).length, 1)
})

test('/help with a request behind it is a message like any other, with the conversation on', async t => {
  const c = await talking(t)
  await c.write('/help me write the price list')
  await c.settle()
  const { prompt } = (await c.turn()).run
  assert.ok(prompt.endsWith('/help me write the price list'))
})
