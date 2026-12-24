import assert from 'node:assert/strict'
import { test } from 'node:test'
import { an } from './testing/chatting.ts'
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
