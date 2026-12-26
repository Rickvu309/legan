import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setup } from './testing/support.ts'

test('while two files are converted, messages about work with a file wait, also those that do not say, and all others go on', async t => {
  const s = await setup(t)
  const { db, outbox } = s.platform
  const held = Promise.withResolvers<void>()
  t.after(() => held.resolve())
  outbox.on('test.held', () => held.promise, () => ['converter'])
  const add = (topic: string, key: string, accountId: string, more: object) => db.tx(tx => outbox.add(tx, topic, key, { accountId, runId: 'run_gone', workItemId: 'gone', ...more }))
  for (const n of [1, 2]) await add('test.held', `held-${n}`, `acct_held_${n}`, {})
  const topics = ['runs.settled.documents', 'runs.settled.channels', 'channels.next']
  for (const topic of topics) {
    await add(topic, 'file', `acct_file_${topic}`, { converts: true })
    await add(topic, 'silent', `acct_silent_${topic}`, {})
    await add(topic, 'plain', `acct_plain_${topic}`, { converts: false })
  }
  const waiting = async () => (await outbox.waiting<{ accountId: string }>(topics)).map(({ accountId }) => accountId).toSorted()

  const running = outbox.drain()
  await new Promise(resolve => setTimeout(resolve, 500))
  const meanwhile = await waiting()
  held.resolve()
  await running
  assert.deepEqual(meanwhile, topics.flatMap(topic => [`acct_file_${topic}`, `acct_silent_${topic}`]).toSorted())
  assert.deepEqual(await waiting(), [])
})
