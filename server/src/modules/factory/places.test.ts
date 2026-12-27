import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setup } from './testing/bench.ts'

for (const [what, needs, places] of [['another line', ['converter', 'line'], 1], ['two reports', ['converter'], 2]] as const) test(`a line waits while ${what} is at work, and what else there is goes on`, async t => {
  const s = await setup()
  const { db, outbox } = s.platform
  const held = Promise.withResolvers<void>()
  t.after(() => held.resolve())
  outbox.on('test.held', () => held.promise, () => needs)
  outbox.on('test.report', async () => {}, () => (places === 1 ? ['converter'] : []))
  const add = (topic: string, key: string, accountId: string) => db.tx(tx => outbox.add(tx, topic, key, { accountId }))
  const waiting = async () => (await outbox.waiting<{ accountId: string }>(['factory.line', 'test.report'])).map(({ accountId }) => accountId)
  for (let n = 0; n < places; n++) await add('test.held', `held-${n}`, `acct_held_${n}`)
  await add('factory.line', 'line', 'acct_line')
  await add('test.report', 'report', 'acct_report')

  const running = outbox.drain()
  await new Promise(resolve => setTimeout(resolve, 300))
  const meanwhile = await waiting()
  held.resolve()
  await running
  assert.deepEqual(meanwhile, ['acct_line'])
  assert.deepEqual(await waiting(), [])
})
