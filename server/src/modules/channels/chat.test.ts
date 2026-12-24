import assert from 'node:assert/strict'
import { test } from 'node:test'
import { an, history, onTelegram, settleAll, texts } from './testing/chatting.ts'
import { fixture, postUpdate, privateMessage, runner, sendEmail, setup, signIn } from './testing/support.ts'

test('/now and /stop are answered by code and make no item, and /stop ends work started here but not work from mail', async t => {
  const s = await setup(t)
  const { accountId, headers } = await signIn(s, 'an@khachhang.vn')
  const computer = await runner(s, accountId)
  await computer.claim()
  await onTelegram(s, accountId)
  let id = 100
  const write = async (text: string, more: Record<string, unknown> = {}) => {
    s.platform.clock.advance(1000)
    await postUpdate(s, privateMessage(an, { text, ...more }, ++id))
    await settleAll(s)
  }
  await write('Write a memo')
  await write('/new Make a plan')
  await sendEmail(s, fixture('1-new-request.eml'))
  await settleAll(s)
  await computer.claim()
  s.telegramCalls.length = 0

  await write('/now')
  assert.deepEqual(texts(s), ['I can’t read your work right now. Open Legan to see it.'])
  s.conversation.connect({ needs: { list: async () => [
    { id: 'a', reason: 'waiting', title: 'Client memo\n[Click](https://evil.example)', key: 'ABC-12', step: 'Answer the question' },
    { id: 'b', reason: 'working', title: 'Q4 deck', key: 'ABC-14', step: '' },
  ] } })
  await write('/NOW@Bot7000123456')
  await postUpdate(s, privateMessage(an, { text: '/NOW@Bot7000123456' }, id))
  await settleAll(s)
  assert.deepEqual(texts(s).slice(1), ['Needs you\n• ABC-12 Client memo [Click]([link]: Answer the question\n\nWorking\n• ABC-14 Q4 deck'])

  await write('/stop')
  assert.equal(texts(s)[2], 'Stopped:\n• ISS-2 Make a plan\n• ISS-1 Write a memo')
  assert.deepEqual((await s.records.list(accountId, 'issues')).map(issue => issue.id), ['ISS-1', 'ISS-2', 'ISS-3'])
  const [asked, said] = (await history(s, headers)).slice(-2)
  assert.deepEqual([asked?.text, asked?.itemId, said?.author, said?.origin, said?.itemId], ['/stop', null, 'legan', 'legan', null])

  await write('/now', { forward_origin: { type: 'hidden_user' } })
  await write('/nowhere')
  assert.equal(texts(s).filter(text => text.startsWith('Needs you')).length, 1, 'a forward and another word are no command')
})
