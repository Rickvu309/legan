import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AccountId } from '../../platform/index.ts'
import { testSignIn } from '../identity/index.ts'
import { chat } from './testing/chat.ts'

test('a formatted answer that waits for a place goes before the plain one after it, and a plain one of another account goes at once', async t => {
  const c = await chat(t)
  const { db, outbox, clock } = c.platform
  const other = await testSignIn(c.app, c.platform, 'binh@khachhang.vn')
  const held = Promise.withResolvers<void>()
  t.after(() => held.resolve())
  outbox.on('test.formatted', () => held.promise, () => ['chat'])
  const say = (accountId: AccountId, key: string, more: object = {}) => db.tx(async tx => {
    await c.handle.record(tx, accountId, { key, kind: 'message', author: 'legan', origin: 'legan', channel: 'telegram', text: key, content: { files: [] }, at: clock.now() })
    await outbox.add(tx, 'bot.say', key, { accountId, key, ...more })
  })
  for (const n of [1, 2, 3]) await db.tx(tx => outbox.add(tx, 'test.formatted', `busy-${n}`, { accountId: `acct_busy_${n}` }))
  await say(c.accountId, 'formatted', { markdown: true })
  await say(c.accountId, 'Stopped.')
  await say(other.accountId, 'elsewhere')
  const heard = () => c.spoken.map(({ key, answer }) => [key, answer !== null])

  const running = outbox.drain()
  await new Promise(resolve => setTimeout(resolve, 300))
  const meanwhile = heard()
  held.resolve()
  await running
  assert.deepEqual(meanwhile, [['elsewhere', false]])
  assert.deepEqual(heard(), [['elsewhere', false], ['formatted', true], ['Stopped.', false]])
})
