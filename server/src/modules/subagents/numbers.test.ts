import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { bench, type Bench } from './testing/bench.ts'

const numbers = async (s: Bench, main: string) => (await s.subagents.list(s.me, main as never)).map(one => one.number)
const remove = async (s: Bench, sessions: readonly string[]) => {
  for (const session of sessions) await s.write('agentSessions', session, null)
  await s.drain()
}

const DELETED: { name: string; which: number[]; left: number[] }[] = [
  { name: 'the first', which: [0], left: [2, 3] },
  { name: 'the last', which: [2], left: [1, 2] },
  { name: 'all of them', which: [0, 1, 2], left: [] },
]
for (const { name, which, left } of DELETED) test(`after the chat of ${name} is deleted, the others keep their numbers and a new sub-agent gets one that was never given`, async () => {
  const s = await bench()
  const main = await s.main()
  const subs = [await s.started(main.id), await s.started(main.id), await s.started(main.id)]
  assert.deepEqual(subs.map(sub => sub.number), [1, 2, 3])
  await remove(s, which.map(i => subs[i]!.session))
  assert.deepEqual(await numbers(s, main.id), left)
  for (const id of await s.going()) await s.runs.stop(s.me, id)
  assert.equal((await s.started(main.id)).number, 4)
  assert.deepEqual(await numbers(s, main.id), [...left, 4])
})

test('a next message and the same key keep the number, and neither uses one up', async () => {
  const s = await bench()
  const main = await s.main()
  const [first, second] = [await s.started(main.id, { key: 'one' }), await s.started(main.id)]
  await s.done(await s.works(second.run))
  const next = await s.started(main.id, { key: 'more', to: second.session })
  assert.deepEqual([first.number, second.number, next.number], [1, 2, 2])
  for (const [key, more, number] of [['one', {}, 1], ['more', { to: second.session }, 2]] as const) assert.equal((await s.started(main.id, { key, ...more })).number, number)
  assert.deepEqual(await numbers(s, main.id), [1, 2])
  assert.equal((await s.started(main.id)).number, 3)
})

test('each main chat counts for itself, and one that was deleted and put back never gives a number again', async () => {
  const s = await bench()
  const main = await s.main({ sessionId: 'talk' })
  const other = await s.main()
  assert.deepEqual([(await s.started(main.id)).number, (await s.started(other.id)).number, (await s.started(main.id)).number], [1, 1, 2])
  const chat = await s.records.get(s.me, 'agentSessions', 'talk')
  assert.ok(chat?.data)
  await s.done(main)
  await remove(s, ['talk'])
  await s.write('agentSessions', 'talk', chat.data)
  await s.drain()
  const again = await s.main({ sessionId: 'talk' })
  assert.deepEqual(await numbers(s, again.id), [])
  assert.equal((await s.started(again.id)).number, 3)
})

test('a start that is refused uses no number', async () => {
  const s = await bench()
  const main = await s.main()
  await s.refused(main.id, { title: ' ' })
  await s.refused(main.id, { documents: ['NOT-MINE'] })
  assert.equal((await s.started(main.id)).number, 1)
})

test('sub-agents from before the numbers get theirs in the order of their first start, and the next one goes on after them', async () => {
  const s = await bench()
  const [main, other] = [await s.main(), await s.main()]
  const first = await s.started(main.id)
  await s.done(await s.works(first.run))
  await s.started(main.id)
  await s.started(main.id, { to: first.session })
  await s.started(other.id)
  const { db } = s.platform
  await db.query('drop table subagents_counts')
  await db.query('alter table subagents_starts drop column number')
  await db.query(await readFile(new URL('./migrations/004_number.sql', import.meta.url), 'utf8'))
  assert.deepEqual([await numbers(s, main.id), await numbers(s, other.id)], [[1, 2], [1]])
  assert.deepEqual([(await s.started(main.id)).number, (await s.started(other.id)).number], [3, 2])
})
