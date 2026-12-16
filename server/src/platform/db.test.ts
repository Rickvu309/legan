import assert from 'node:assert/strict'
import { test } from 'node:test'
import { testPlatform } from './testing/index.ts'

function inbox() {
  const got: Array<string | null> = []
  let wake: (() => void) | null = null
  return {
    got,
    push: (payload: string | null) => {
      got.push(payload)
      wake?.()
    },
    async next(count: number) {
      while (got.length < count) await new Promise<void>(resolve => (wake = resolve))
    },
  }
}

test('listen hears a notification from another connection once the sender commits', async t => {
  const listener = await testPlatform()
  t.after(() => listener.close())
  // A second platform on the same database stands in for the other process during a deploy.
  const sender = await testPlatform({ database: listener.database })
  t.after(() => sender.close())
  const box = inbox()
  await listener.db.listen('workspace_changes', box.push)

  await sender.db.tx(async tx => {
    await tx.query("select pg_notify('workspace_changes', 'acct_1')")
    await new Promise(resolve => setTimeout(resolve, 100))
    assert.deepEqual(box.got, [], 'nothing before commit')
  })
  await box.next(1)
  assert.deepEqual(box.got, ['acct_1'])
  await assert.rejects(sender.db.tx(async tx => {
    await tx.query("select pg_notify('workspace_changes', 'rolled back')")
    throw new Error('abort')
  }))
  await sender.db.query("select pg_notify('workspace_changes', 'acct_2')")
  await box.next(2)
  assert.deepEqual(box.got, ['acct_1', 'acct_2'])
})

test('a listener whose connection dies reconnects, says it may have missed some, and hears again', async t => {
  const platform = await testPlatform()
  t.after(() => platform.close())
  const box = inbox()
  const stop = await platform.db.listen('workspace_changes', box.push)

  await platform.db.query("select pg_terminate_backend(pid) from pg_stat_activity where query = 'listen workspace_changes'")
  await box.next(1)
  assert.deepEqual(box.got, [null])
  await platform.db.query("select pg_notify('workspace_changes', 'after')")
  await box.next(2)
  assert.deepEqual(box.got, [null, 'after'])

  await stop()
  await platform.db.query("select pg_notify('workspace_changes', 'stopped')")
  await new Promise(resolve => setTimeout(resolve, 100))
  assert.deepEqual(box.got, [null, 'after'])
})

test('listen refuses a channel name that is not a plain identifier', async t => {
  const platform = await testPlatform()
  t.after(() => platform.close())
  await assert.rejects(platform.db.listen('x; drop table y', () => {}), /Invalid channel name/)
})
