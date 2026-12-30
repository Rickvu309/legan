import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { untilWaiting } from '../../platform/testing/index.ts'
import { startIds } from './store.ts'
import { bench } from './testing/bench.ts'

const ROUNDS = 40

test('a start against a stop of the main chat leaves nothing at work', async t => {
  const s = await bench()
  const seen = { 'started first': 0, refused: 0, 'stopped afterwards': 0 }
  for (let round = 0; round < ROUNDS * 2; round++) {
    const main = await s.main()
    const order: string[] = []
    const stop = async () => {
      await sleep((round % 27) * 8)
      await s.runs.stop(s.me, main.id)
      order.push('stop')
    }
    const start = async () => {
      const answer = await s.start(main.id)
      order.push('start')
      return answer
    }
    const [answer] = await Promise.all([start(), stop(), s.drain()])
    await s.drain()
    if (answer.ok) {
      seen['stopped afterwards']++
      if (order[0] === 'start') seen['started first']++
      assert.equal((await s.run(answer.subagent.run)).stopRequested, true)
    } else {
      assert.equal(answer.reason, 'stopped')
      seen.refused++
    }
    assert.deepEqual(await s.going(), [])
    await s.report(main, [{ type: 'stopped' }])
  }
  t.diagnostic(`start against stop: ${JSON.stringify(seen)}`)
  assert.ok(Object.values(seen).every(Boolean), JSON.stringify(seen))
})

test('a stop that comes while a start is being written waits for it, and stops what it wrote', async () => {
  const s = await bench()
  const main = await s.main({ sessionId: 'talk' })
  let answer: ReturnType<typeof s.start> | undefined
  let handled: Promise<unknown> | undefined
  await s.platform.db.tx(async tx => {
    await tx.query("select pg_advisory_xact_lock(hashtextextended('runs:' || $1 || ':' || $2, 0))", [s.me, startIds('talk', 'one').session])
    answer = s.start(main.id, { key: 'one' })
    await untilWaiting(s.platform, 1)
    await s.runs.stop(s.me, main.id)
    handled = s.drain()
    await Promise.race([handled, untilWaiting(s.platform, 2)])
  })
  const started = await answer
  await handled
  assert.ok(started?.ok)
  assert.equal((await s.run(started.subagent.run)).state, 'stopped')
})

test('a stop that is handled while a start waits for its turn leaves nothing at work', async () => {
  const s = await bench()
  const main = await s.main({ sessionId: 'talk' })
  let answer: ReturnType<typeof s.start> | undefined
  await s.platform.db.tx(async tx => {
    await tx.query("select pg_advisory_xact_lock(hashtextextended('subagents:' || $1 || ':' || $2, 0))", [s.me, 'talk'])
    answer = s.start(main.id)
    await untilWaiting(s.platform, 1)
    await s.runs.stop(s.me, main.id)
  })
  const said = await answer
  assert.equal(said?.ok === false && said.reason, 'stopped')
  await s.drain()
  assert.deepEqual(await s.going(), [])
})

test('a stop that is handled between any look of a start and its turn leaves nothing at work', async () => {
  let looks = 0
  for (let at = 0; ; at++) {
    const s = await bench()
    const main = await s.main()
    const { asker } = s.runs.chats
    let [seen, stopped] = [0, false]
    s.runs.chats.asker = async (q, ...asked) => {
      const found = await asker(q, ...asked)
      const { rows } = await q.query("select 1 from pg_locks where locktype = 'advisory' and pid = pg_backend_pid()")
      if (!rows.length && seen++ === at) {
        stopped = true
        await s.runs.stop(s.me, main.id)
        await s.drain()
      }
      return found
    }
    const answer = await s.start(main.id)
    if (!stopped) {
      assert.ok(answer.ok)
      break
    }
    looks += 1
    assert.equal(answer.ok === false && answer.reason, 'stopped')
    assert.deepEqual(await s.going(), [])
  }
  assert.ok(looks >= 2, `${looks} looks`)
})
