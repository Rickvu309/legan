import assert from 'node:assert/strict'
import { test } from 'node:test'
import { an, onTelegram, settleAll, texts } from './testing/chatting.ts'
import { setLockWait } from './process.ts'
import { CLAIM_LEASE_MS } from './queue.ts'
import { fixture, linkBot, postUpdate, privateMessage, runner, sendEmail, setup, signIn } from './testing/support.ts'

const NEW = fixture('1-new-request.eml')

test('a chat that another server holds is left for later, and other messages are read meanwhile', async t => {
  const s = await setup(t)
  setLockWait(s.platform, 200)
  const { accountId } = await signIn(s, 'an@khachhang.vn')
  await linkBot(s, accountId, an)
  await runner(s, accountId)
  await postUpdate(s, privateMessage(an, { text: 'Write a memo' }))
  const titles = async () => (await s.records.list<string>(accountId, 'issues')).map(issue => issue.data?.['title'])
  await s.platform.db.tx(async held => {
    await held.query('select pg_advisory_xact_lock(hashtextextended($1, 0))', [`channels:chat:${accountId}:${an.id}`])
    assert.equal(await s.handle.processNext(), true)
    assert.deepEqual(await titles(), [])
    await sendEmail(s, NEW)
    assert.equal(await s.handle.processNext(), true)
    assert.equal((await titles()).length, 1)
  })
  s.platform.clock.advance(CLAIM_LEASE_MS + 1)
  assert.equal(await s.handle.processNext(), true)
  assert.ok((await titles()).includes('Write a memo'))
})

test('a message that fails each time is kept, ends as failed, and the person is told to send it again', async t => {
  const s = await setup(t)
  const { accountId } = await signIn(s, 'an@khachhang.vn')
  await runner(s, accountId)
  await onTelegram(s, accountId)
  await settleAll(s)
  s.telegramCalls.length = 0
  s.records.addActivity = async () => {
    throw new Error('The server stopped here.')
  }
  await postUpdate(s, privateMessage(an, { text: 'Write a memo' }))
  for (let n = 0; n < 6; n++) {
    await settleAll(s)
    s.platform.clock.advance(CLAIM_LEASE_MS + 1)
  }
  const { rows } = await s.platform.db.query("select status, payload->'message'->>'text' as text from channels_inbound where account_id = $1 and kind <> 'start'", [accountId])
  assert.deepEqual(rows, [{ status: 'failed', text: 'Write a memo' }])
  assert.equal(texts(s).length, 1)
  assert.match(texts(s)[0] ?? '', /could not read your message .*Please send it again\./)
})
