import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { Platform, Tx } from '../../platform/index.ts'
import { MAX_CLAIM_ATTEMPTS } from './queue.ts'
import { settleAll } from './testing/chatting.ts'
import { talking } from './testing/talking.ts'

function sideBySide(t: TestContext, { db }: Pick<Platform, 'db'>): string[] {
  const tx = db.tx.bind(db)
  const found: string[] = []
  t.mock.method(db, 'tx', <T>(fn: (tx: Tx) => Promise<T>): Promise<T> => tx(inside => {
    const running = new Set<{ sql: string }>()
    return fn({
      ...inside,
      async query<R extends Record<string, unknown>>(sql: string, params?: readonly unknown[]) {
        const asked = { sql: sql.replace(/\s+/g, ' ').slice(0, 120) }
        if (running.size) found.push(`${asked.sql} started during ${[...running].map(one => one.sql).join(' and ')}`)
        running.add(asked)
        try {
          return await inside.query<R>(sql, params)
        } finally {
          running.delete(asked)
        }
      },
    })
  }))
  return found
}

test('a transaction gets one query at a time: a turn with steps, the question before them, the yes, and stuck messages', async t => {
  const c = await talking(t)
  await c.mailed()
  const found = sideBySide(t, c.platform)

  await c.write('Make the memo shorter')
  await c.write('Add the dates too')
  const turn = await c.turn()
  for (const id of turn.ids) {
    c.platform.clock.advance(1)
    assert.match(await turn.use('continue_work', { item: 'ISS-1', messages: [id] }), /^Noted\./)
  }
  await turn.use('read_work', { id: 'ISS-1' })
  assert.equal(await turn.done('I add both to ISS-1.'), 200)
  assert.match((await c.settle()).join('\n'), /Do this\?\n• Add “Make the memo shorter” to ISS-1 .*\n• Add “Add the dates too” to ISS-1 /)
  c.platform.clock.advance(1000)
  await c.write('yes')
  await c.settle()
  assert.equal((await c.work()).length, 1, 'the yes starts the work')

  await c.write('One', { document: { file_id: 'f1', file_unique_id: 'u1', file_name: 'one.txt', file_size: 19 } })
  await c.write('Two', { document: { file_id: 'f2', file_unique_id: 'u2', file_name: 'two.txt', file_size: 19 } })
  const { rowCount } = await c.platform.db.query("update channels_inbound set attempts = $1 where status = 'accepted'", [MAX_CLAIM_ATTEMPTS])
  assert.equal(rowCount, 2)
  await settleAll(c.s)
  assert.deepEqual((await c.platform.db.query('select status from channels_inbound where attempts = $1', [MAX_CLAIM_ATTEMPTS])).rows, [{ status: 'failed' }, { status: 'failed' }])

  assert.deepEqual(found, [])
})
