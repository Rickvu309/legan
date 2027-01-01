import assert from 'node:assert/strict'
import { AsyncLocalStorage } from 'node:async_hooks'
import { test } from 'node:test'
import type { RunSpec } from '../machines/index.ts'
import { LOOKS_FOR_A_STOP, turnsIn, WRITES_LINE } from '../runs/testing/turns.ts'
import { asker, askRun, asksOf, leaves, office, question, send, wakesOf } from './testing/asks.ts'
import type { Bench } from './testing/bench.ts'
import { laptopFor, movesTo } from './testing/moving.ts'
import { points, round, TEXT } from './testing/reviews.ts'
import { beforeQuery, beside, meetAtQuery, settle } from './testing/sideBySide.ts'
import { family } from './testing/turns.ts'
import { calm, give, PRICES, TASK, TO, turnsOf, working, workplace } from './testing/work.ts'

const stops = async (s: Bench, main: RunSpec) => {
  await s.runs.stop(s.me, main.id)
  await s.report(main, [{ type: 'stopped' }])
}
const linesOf = async (s: Bench, main: RunSpec) => (await s.runs.line.of(s.platform.db, s.me, main.sessionId)).map(({ state, reason }) => [state, reason])

const WRITTEN = {
  'a sub-agent in the queue': async () => {
    const s = await office()
    const main = await asker(s)
    const sub = await s.started(main.id)
    return { s, main, isOld: (spec: RunSpec) => spec.id === sub.run, ended: async () => (await s.run(sub.run)).state }
  },
  'a question': async () => {
    const { s, main } = await workplace()
    await leaves(question(s, main, PRICES))
    return { s, main, isOld: (spec: RunSpec) => spec.sessionId.startsWith('ask-'), ended: async () => {
      const [ask] = await asksOf(s, main)
      assert.equal(ask!.stopped, 'with_main')
      return (await s.runs.asks.read(s.platform.db, s.me, [ask!.run])).get(ask!.run)?.state
    } }
  },
  'work that started in another chat': async () => {
    const { s, main } = await workplace()
    await give(s, main)
    await calm(s)
    return { s, main, isOld: (spec: RunSpec) => spec.sessionId === TO, ended: async () => (await linesOf(s, main))[0]![0] }
  },
}

for (const [what, written] of Object.entries(WRITTEN)) for (const isWrittenOn of [false, true]) test(`Stop is written, its event isn’t handled yet${isWrittenOn ? ' and the person writes again' : ''}: no computer gets ${what}`, async () => {
  const { s, main, isOld, ended } = await written()
  await stops(s, main)
  const next = isWrittenOn ? await s.main({ sessionId: main.sessionId, message: 'Do it another way' }) : null
  for (let i = 0; i < 2; i++) assert.deepEqual((await s.poll(s.desk)).filter(isOld), [])
  await calm(s)
  assert.equal(await ended(), 'stopped')
  assert.deepEqual((await s.poll(s.desk)).filter(isOld), [])
  assert.deepEqual(await wakesOf(s, main), [])
  if (next) assert.equal((await s.run(next.id)).state, 'running')
})

const busyWork = async () => {
  const { s, main } = await workplace()
  const busy = await asker(s, { sessionId: TO })
  await give(s, main)
  return { s, main, busy }
}

test('work that waits for another chat doesn’t start there after Stop, also when that chat is free before the stop event is handled', async t => {
  const { s, main, busy } = await busyWork()
  await stops(s, main)
  await s.done(busy)
  const other = await beside(s)
  t.after(() => other.platform.close())
  await other.runs.line.begin({ order: 'none', owner: s.me, session: TO, after: busy.id })
  await settle(s, other)
  assert.deepEqual((await linesOf(s, main)).map(([, reason]) => reason), ['with_main'])
  assert.equal((await turnsOf(s)).at(-1)!.id, busy.id)
  assert.equal(await s.subagents.waits(s.me, s.me, main.sessionId).then(seen => seen?.asked?.[0]?.stoppedBy), 'with_main')
})

test('work that started in the other chat, but that no computer took, is taken out again after Stop, and that chat goes on with its own', async () => {
  const { s, main } = await workplace()
  const peer = await asker(s, { sessionId: TO })
  const own = await s.started(peer.id)
  const running = await s.works(own.run)
  await s.report(running, [])
  await give(s, main)
  await s.done(peer)
  await calm(s)
  assert.equal((await turnsOf(s)).at(-1)!.message, TASK)
  await stops(s, main)
  assert.equal((await s.poll(s.desk)).some(({ sessionId }) => sessionId === TO), false)
  await calm(s)
  assert.deepEqual(await linesOf(s, main), [['stopped', 'with_main']])
  assert.equal((await s.run(own.run)).state, 'running')
  await s.done(running, { text: 'Found 700' })
  s.platform.clock.advance(60_000)
  await calm(s)
  const wake = (await wakesOf(s, peer)).at(-1)
  assert.match(wake?.prompt ?? '', /Found 700/)
  assert.deepEqual(await wakesOf(s, main), [])
})

test('a stop of a later turn of the chat also holds back the work that an earlier turn gave', async () => {
  const { s, main, busy } = await busyWork()
  await s.done(main)
  const next = await s.main({ sessionId: main.sessionId, message: 'And the dates?' })
  await s.report(next, [])
  await stops(s, next)
  await s.done(busy)
  await s.runs.line.begin({ order: 'none', owner: s.me, session: TO, after: busy.id })
  assert.equal((await turnsOf(s)).at(-1)!.id, busy.id)
})

const GOES_ON = {
  'the turn that gave it moved to another computer': async ({ s, main }: Awaited<ReturnType<typeof busyWork>>) => void await movesTo(s, main, await laptopFor(s)),
  'Legan took back a wake of that chat, because the person wrote': async ({ s, main }: Awaited<ReturnType<typeof busyWork>>) => {
    const sub = await s.started(main.id, { each: true })
    const spec = await s.works(sub.run)
    await s.done(main)
    await s.done(spec)
    await calm(s)
    assert.equal((await wakesOf(s, main)).at(-1)?.state, 'queued')
    await s.runs.start(s.me, { sessionId: main.sessionId, requestId: 'req-dates', message: 'And the dates?', startedBy: s.me, work: null })
    assert.equal((await wakesOf(s, main)).at(-1)?.state, 'stopped')
  },
}
for (const [what, happens] of Object.entries(GOES_ON)) test(`work still starts in the other chat when ${what}`, async () => {
  const all = await busyWork()
  await happens(all)
  await all.s.done(all.busy)
  await working(all.s)
})

test('work that a computer already does in the other chat goes on after Stop', async () => {
  const { s, main } = await workplace()
  await give(s, main)
  const peer = await working(s)
  await s.report(peer, [])
  await stops(s, main)
  await calm(s)
  assert.equal((await s.run(peer.id)).state, 'running')
})

test('what a turn after the stopped one writes is given out', async () => {
  const { s, main } = await workplace()
  await stops(s, main)
  const next = await s.main({ sessionId: main.sessionId, message: 'Do it another way' })
  await s.report(next, [])
  await calm(s)
  const sub = await s.started(next.id)
  await give(s, next)
  await calm(s)
  const taken = (await s.poll(s.desk)).map(({ id, sessionId }) => [id, sessionId])
  assert.ok(taken.some(([id]) => id === sub.run))
  assert.ok(taken.some(([, session]) => session === TO))
  await leaves(question(s, next, PRICES))
  assert.ok(await askRun(s))
})

test('a poll looks for a stop only before a turn that an agent wrote', async () => {
  const s = await office()
  const looks: string[] = []
  const { tx } = s.platform.db
  s.platform.db.tx = ((work, ...more) => tx(held => {
    const query = held.query.bind(held)
    held.query = (async (sql: string, values?: unknown[]) => {
      if (LOOKS_FOR_A_STOP.test(String(sql))) looks.push(String(sql))
      return query(sql, values)
    }) as typeof held.query
    return work(held)
  }, ...more)) as typeof tx
  const main = await asker(s)
  assert.equal(looks.length, 0)
  const sub = await s.started(main.id)
  await s.works(sub.run)
  assert.equal(looks.length, 1)
})

for (const moment of ['first look', 'last look'] as const) test(`a next message doesn’t push away a question for the person that comes before the ${moment}`, async t => {
  const s = await office()
  const { main, specs: [spec], subs: [sub] } = await family(s, 1)
  if (moment === 'last look') await s.report(spec!, [])
  const other = await beside(s)
  t.after(() => other.platform.close())
  const asks = async (seq: number) => {
    const events = [...(seq === 1 ? [{ type: 'started', sessionId: 'agent-test' }] : []), { type: 'question', text: 'FOR THE PERSON: Which color do you prefer?' }]
    const res = await other.app.request(`/api/runner/runs/${spec!.id}/events`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${s.desk.token}` }, body: JSON.stringify({ leaseToken: spec!.leaseToken, events: events.map((event, i) => ({ seq: seq + i, ...event })) }) })
    assert.equal(res.status, 200)
  }
  const says = () => send(s, main, 'message_chat', { messages: [{ chat: 'A1', message: 'Next task: compare prices' }] }).told()
  if (moment === 'first look') {
    const times = beforeQuery(s, /pg_advisory_xact_lock\(hashtextextended\('subagents:/, () => asks(1))
    const reply = await says()
    assert.equal(times(), 1)
    assert.ok(reply.isError)
    assert.match(reply.text, /^A1 .*asks something that only the person can answer, and they see the question\. .* End your turn when you have nothing else to do/)
  } else assert.ok((await meetAtQuery(s, [WRITES_LINE, /never/], 0, says, () => asks(2))).isMet)
  await settle(s, other)
  const turns = await turnsIn(s.platform.db, s.me, sub!.session)
  assert.deepEqual(turns.map(({ state }) => state), ['waiting_input'])
  assert.equal((await s.poll(s.desk)).some(({ sessionId }) => sessionId === sub!.session), false)
  assert.equal((await s.subagents.waits(s.me, s.me, main.sessionId))?.subagents[0]?.state, 'asks_you')
})

test('a sub-agent gets the answer to its question while a review is open: the start opens no second transaction inside its own', async () => {
  const { s, main } = await workplace()
  const spec = await s.works((await s.started(main.id)).run)
  await round(s, main, TEXT, points(1))
  await s.report(spec, [{ type: 'question', text: 'Which date?' }])
  const { db } = s.platform
  const open = db.tx.bind(db)
  const inside = new AsyncLocalStorage<true>()
  let nested = 0
  db.tx = (work, ...more) => {
    if (inside.getStore()) nested++
    return open(tx => inside.run(true, () => work(tx)), ...more)
  }
  const { text, isError } = await send(s, main, 'message_chat', { messages: [{ chat: 'A1', message: 'Monday' }] }).told()
  assert.ok(!isError, text)
  assert.equal(nested, 0)
})
