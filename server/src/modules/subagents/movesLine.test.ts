import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { RunId } from '../../platform/index.ts'
import type { RunSpec } from '../machines/index.ts'
import { asker } from './testing/asks.ts'
import { sourceOf } from './testing/bench.ts'
import { beside } from './testing/sideBySide.ts'
import { calm, give, news, TASK, TO, turnsOf, workplace } from './testing/work.ts'

async function scene() {
  const { s, main } = await workplace()
  const laptop = await s.pair('Laptop')
  await s.poll(laptop)
  await s.roomy(laptop)
  await s.poll(laptop)
  const works = await asker(s, { sessionId: TO, message: 'Go' })
  const move = async () => {
    const res = await s.app.request(`/api/runs/${works.id}/move`, { method: 'POST', headers: s.person.headers, body: JSON.stringify({ pick: { source: sourceOf('claude'), machine: laptop.machineId } }) })
    assert.equal(res.status, 200, await res.text())
  }
  const stops = () => s.report(works, [{ type: 'stopped' }])
  const line = async () => (await s.runs.line.of(s.platform.db, s.me, main.sessionId)).map(({ state, reason }) => [state, reason])
  const held = async () => [...await s.runs.line.held(s.platform.db, s.me, [TO])]
  const tasks = async () => (await turnsOf(s)).filter(({ message }) => message === TASK).length
  const moved = async () => (await s.run(works.id)).moving?.state
  const takes = async (): Promise<RunSpec> => {
    const [spec, ...more] = (await s.poll(laptop)).filter(({ sessionId }) => sessionId === TO)
    assert.ok(spec && !more.length)
    return spec
  }
  const ends = async ({ id, leaseToken }: RunSpec) => assert.equal((await s.call(`/api/runner/runs/${id}/events`, laptop.token, { leaseToken, events: [{ seq: 1, type: 'started', sessionId: 'there-1' }, { seq: 2, type: 'done', text: 'Moved and done.' }] })).status, 200)
  return { s, main, laptop, works, move, stops, line, held, tasks, moved, takes, ends }
}

for (const when of ['before the move', 'after the press', 'after the stop', 'after the next turn started'] as const) {
  test(`work that comes ${when} waits while the chat moves, and starts once after the moved turn is done`, async () => {
    const { s, main, works, move, stops, line, held, tasks, moved, takes, ends } = await scene()
    const at = async (now: typeof when) => {
      if (now === when) assert.match(await give(s, main), /still does something else, so your work starts after that/)
    }
    await at('before the move')
    await move()
    await at('after the press')
    await stops()
    await at('after the stop')
    assert.equal(await moved(), 'starting')
    if (when !== 'after the next turn started') {
      assert.deepEqual(await held(), [])
      await s.runs.line.begin({ order: 'none', owner: s.me, session: TO, after: works.id as RunId })
    }
    assert.equal(await tasks(), 0)
    await calm(s)
    assert.equal(await moved(), 'moved')
    await at('after the next turn started')
    const next = await takes()
    await calm(s)
    assert.deepEqual([await tasks(), await held(), await line()], [0, [], [['waiting', null]]])
    await s.done(main)
    assert.deepEqual(await news(s, main), [])
    await ends(next)
    await calm(s)
    assert.deepEqual([await tasks(), await line()], [1, [['started', null]]])
    assert.deepEqual((await turnsOf(s)).map(({ message }) => message), ['How much is it?', 'Go', 'Go', TASK])
    assert.deepEqual(await news(s, main), [])
  })
}

test('a move that is refused leaves the work in line, and the chat that gave it hears that once', async () => {
  const { s, main, laptop, move, stops, line, held, tasks, moved } = await scene()
  await give(s, main)
  await move()
  await s.done(main)
  await s.machines.revoke(s.me, laptop.machineId)
  await stops()
  assert.deepEqual(await held(), [])
  const [wake, ...more] = await news(s, main)
  assert.equal(await moved(), 'refused')
  assert.equal(more.length, 0)
  assert.match(wake!, /can’t start the work that you gave it yet\. The work waits, because its last turn was stopped before it was done\. Send the same message again to start it now/)
  for (let i = 0; i < 3; i++) {
    s.platform.clock.advance(60_000)
    await calm(s)
  }
  assert.deepEqual([(await news(s, main)).length, await tasks(), await line(), (await held()).length], [1, 0, [['waiting', null]], 1])
})

test('Stop after the old computer stopped and before the next turn started ends the work in line too, and the chat that gave it hears that once', async () => {
  const { s, main, works, move, stops, line, tasks, moved } = await scene()
  await give(s, main)
  await move()
  await s.done(main)
  await stops()
  assert.equal(await moved(), 'starting')
  await s.runs.stop(s.me, works.id as RunId)
  const all = await news(s, main)
  assert.deepEqual([await moved(), await line(), await tasks(), all.length], ['canceled', [['stopped', 'chat_stopped']], 0, 1])
})

test('work that comes just as the moved turn starts, on two servers: it waits, and starts once after it', async t => {
  const { s, main, works, move, stops, tasks, takes, ends } = await scene()
  const other = await beside(s)
  t.after(() => other.platform.close())
  await move()
  await stops()
  const put = () => other.platform.db.tx(tx => other.runs.line.put(tx, s.me, { session: TO, person: s.me, from: main.sessionId, writtenBy: { by: 'agent', run: main.id as RunId }, key: 'just-then', countsFor: main.id, message: TASK, carries: [] }))
  await Promise.all([s.drain(), put(), other.runs.line.begin({ order: 'none', owner: s.me, session: TO, after: works.id as RunId })])
  await Promise.all([s.drain(), other.platform.outbox.drain()])
  assert.equal(await tasks(), 0)
  await ends(await takes())
  await Promise.all([s.drain(), other.platform.outbox.drain()])
  await calm(s)
  assert.equal(await tasks(), 1)
})
