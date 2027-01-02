import assert from 'node:assert/strict'
import { test } from 'node:test'
import { locksRun } from '../runs/testing/saved.ts'
import { FIRST, bench, onceAfter } from './testing/answers.ts'

type Bench = Awaited<ReturnType<typeof bench>>

async function somebodyWaits({ platform: { db } }: Bench): Promise<void> {
  for (let i = 0; i < 200; i++) {
    const { rows } = await db.query("select 1 from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'")
    if (rows.length) return
    await new Promise(next => setTimeout(next, 10))
  }
  assert.fail('The save did not wait for the other server.')
}

const isRead = (sql: string) => /where account_id = \$1 and id = \$2/.test(sql) && !sql.includes('for update')

for (const what of ['move', 'stop'] as const) test(`the code arrives at the moment of a ${what} of the build that waits for it: both go through`, async () => {
  const s = await bench()
  const other = await s.beside()
  const first = await s.asked()
  await s.answer(first)
  const { run } = await s.attempt(1)
  let save: Promise<unknown> | undefined
  onceAfter(other.platform, locksRun, async () => {
    save = s.tell(first, { commit: FIRST })
    save.catch(() => undefined)
    await somebodyWaits(s)
  })
  const { laptop } = s
  const sent = what === 'stop'
    ? await other.call(s.person, 'POST', `/runs/${run}/stop`, {})
    : await other.call(s.person, 'POST', `/factory/attempts/${s.id}:1/move`, { requestId: 'move', pick: { source: `${laptop.account}/1`, machine: laptop.machineId, model: 'haiku' }, machine: laptop.machineId, account: laptop.account })
  assert.ok(save)
  await save
  assert.equal(sent.status, 200)
})

test('a stop that lands while an answer is on its way: the answer hears that the build doesn’t wait any more', async () => {
  const s = await bench()
  const other = await s.beside()
  const first = await s.asked({ commit: FIRST })
  const isHit = onceAfter(other.platform, isRead, () => s.post(`/runs/${first.id}/stop`))
  const { status, body } = await other.call(s.person, 'POST', `/runs/${first.id}/answer`, { requestId: 'answer', text: 'The first.' })
  assert.ok(isHit())
  assert.deepEqual([status, body.error?.code], [409, 'not_waiting'])
  assert.equal((await s.attempt(1)).state, 'stopped')
  assert.deepEqual(await s.claim(), [])
})

test('a stop that lands while the second start is made: nothing starts any more', async () => {
  const s = await bench()
  const other = await s.beside()
  await s.answer(await s.asked({ commit: FIRST }))
  const spec = await s.run()
  await s.goneHere(spec)
  const isHit = onceAfter(s.platform, isRead, () => other.call(s.person, 'POST', `/runs/${spec.id}/stop`, {}))
  await s.platform.outbox.drain()
  assert.ok(isHit())
  assert.equal((await s.attempt(1)).state, 'stopped')
  assert.deepEqual(await s.claim(), [])
})
