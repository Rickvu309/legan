import assert from 'node:assert/strict'
import { test } from 'node:test'
import { HttpError, type RunId } from '../../platform/index.ts'
import type { RunSpec } from '../machines/index.ts'
import { asker, wakesOf } from './testing/asks.ts'
import type { Bench } from './testing/bench.ts'
import { calm, give, isRefused, news, newsTurn, PRICES, takeBack, TASK, TO, turnsOf, working, workplace } from './testing/work.ts'

test('work is the next turn of the other chat, and what it did starts the next turn of the chat that gave it', async () => {
  const { s, main } = await workplace()
  assert.match(await give(s, main), /^chat-prices00 has the work\. It starts now\. What it did comes with a later turn/)
  const its = await working(s)
  assert.deepEqual([its.sessionId, its.ask ?? null, its.mode, its.web], [TO, null, 'work', true])
  assert.match(its.prompt, /Another AI agent wrote the request[\s\S]*A question that you ask goes to the person here/)
  assert.doesNotMatch(its.prompt, /You work for another agent, which reads your question first/)
  await s.done(main)
  assert.deepEqual(await news(s, main), [])
  await s.done(its, { text: 'The offer is ready.' })
  const [wake, ...more] = await news(s, main)
  assert.equal(more.length, 0)
  assert.match(wake!, /^The work that you gave to another chat is done\.[\s\S]*chat-prices00 has done the work that you gave it\.[\s\S]*The offer is ready\./)
})

test('work for a chat that is busy waits until its turn is done, and the same work again in the meantime is not a second one', async () => {
  const { s, main } = await workplace()
  const busy = await asker(s, { sessionId: TO, message: 'The person first' })
  assert.match(await give(s, main), /still does something else, so your work starts after that/)
  assert.match(await give(s, main), /has this work already, so nothing was sent twice/)
  await s.done(main)
  assert.deepEqual(await news(s, main), [])
  await s.done(busy)
  const its = await working(s)
  await s.report(its, [])
  assert.deepEqual((await turnsOf(s)).map(({ message }) => message), ['How much is it?', 'The person first', TASK])
})

for (const [how, event, why, ways] of [
  ['failed', { type: 'failed', error: 'It broke.' }, /its last turn failed/, /Send the same message again to start it now, or take it back with stop_subagent and the name chat-prices00/],
  ['asks the person', { type: 'question', text: 'Which one?' }, /it asks the person something, and that comes first/, /It starts by itself after that\. You can also take it back/],
  ['reached the limit', { type: 'failed', error: 'No more.', reason: 'plan_limit', limit: { resetsAt: '2030-01-01T10:30:00.000Z' } }, /its AI reached its plan limit, which ends at 2030-01-01 10:30 UTC/, /Send the same message again/],
] as const) test(`work that waits for a chat whose turn ${how}: the chat that gave it hears once why and what it can do`, async () => {
  const { s, main } = await workplace()
  const busy = await asker(s, { sessionId: TO, message: 'Go', pick: { agent: 'codex', chosen: true } })
  await give(s, main)
  await s.done(main)
  await s.report(busy, [event])
  const [wake, ...more] = await news(s, main)
  assert.equal(more.length, 0)
  assert.match(wake!, why)
  assert.match(wake!, ways)
  const [seen] = (await s.subagents.waits(s.me, s.me, main.sessionId))?.asked ?? []
  assert.match(seen!.why!, why)
  assert.doesNotMatch(seen!.why!, /stop_subagent|message again/)
  await s.done(await newsTurn(s, main))
  assert.equal((await news(s, main)).length, 1)
  assert.ok(!(await turnsOf(s)).some(({ message }) => message === TASK))
})

test('the same message again starts the work that waited, and is not counted again', async () => {
  const { s, main } = await workplace()
  const busy = await asker(s, { sessionId: TO, message: 'Go' })
  await give(s, main)
  await s.done(main)
  await s.report(busy, [{ type: 'failed', error: 'It broke.' }])
  const next = await newsTurn(s, main)
  assert.match(await give(s, next), /The work that waited for chat-prices00 starts now/)
  const its = await working(s)
  const { rows } = await s.platform.db.query('select 1 from subagents_asks')
  assert.equal(rows.length, 1)
  await s.done(next)
  await s.done(its, { text: 'The offer is ready.' })
  assert.match((await news(s, main)).at(-1)!, /The offer is ready/)
})

test('work that waits is taken back and never starts, and work that started stays', async () => {
  const { s, main } = await workplace()
  const busy = await asker(s, { sessionId: TO, message: 'Go' })
  await give(s, main)
  assert.match((await takeBack(s, main)).text, /^The work that waited for chat-prices00 is taken back/)
  assert.match((await takeBack(s, main)).text, /No work of this chat waits for chat-prices00/)
  await s.done(busy)
  await calm(s)
  assert.ok(!(await turnsOf(s)).some(({ message }) => message === TASK))
  await give(s, main, 'Another task')
  await working(s, 'Another task')
  assert.ok((await takeBack(s, main)).isError)
  await s.done(main)
  assert.deepEqual(await news(s, main), [])
})

test('a chat whose computer is gone: the first message waits, the news comes after a minute, and the same message again starts beside it', async () => {
  const { s, main } = await workplace()
  const busy = await asker(s, { sessionId: TO, message: 'Go' })
  await give(s, main)
  await s.done(main)
  while ((await turnsOf(s)).at(-1)?.state !== 'lost') {
    s.platform.clock.advance(10_000)
    await s.runs.sweep()
  }
  assert.deepEqual(await news(s, main), [])
  s.platform.clock.advance(60_000)
  const [wake, ...more] = await news(s, main)
  assert.equal(more.length, 0)
  assert.match(wake!, /the computer of that chat is gone\. Send the same message again to start it now/)
  assert.equal((await turnsOf(s)).at(-1)?.id, busy.id)
  const next = await newsTurn(s, main)
  assert.match(await give(s, next), /starts now/)
  await working(s)
  assert.deepEqual((await turnsOf(s)).slice(-2).map(({ message, state }) => [message, state]), [['Go', 'lost'], [TASK, 'running']])
})

test('a person may also start beside a lost turn', async () => {
  const { s } = await workplace()
  await asker(s, { sessionId: TO, message: 'Go' })
  s.platform.clock.advance(6 * 60_000)
  await s.runs.sweep()
  await s.main({ sessionId: TO, message: 'The person goes on' })
  assert.deepEqual((await turnsOf(s)).slice(-2).map(({ message, state }) => [message, state]), [['Go', 'lost'], ['The person goes on', 'running']])
})

test('a turn that comes in between and fails is what the chat that gave the work hears about, once', async () => {
  const { s, main } = await workplace()
  const busy = await asker(s, { sessionId: TO, message: 'Go' })
  await give(s, main)
  await s.done(main)
  await s.done(busy)
  const between = await asker(s, { sessionId: TO, message: 'The person first' })
  assert.deepEqual(await news(s, main), [])
  await s.report(between, [{ type: 'failed', error: 'It broke.' }])
  const [wake, ...more] = await news(s, main)
  assert.equal(more.length, 0)
  assert.match(wake!, /its last turn failed/)
})

test('work that fails, is stopped by the person or asks something', async () => {
  for (const [how, says] of [['failed', /did not finish the work that you gave it/], ['stopped', /was stopped by the person before the work/], ['asks', null]] as const) {
    const { s, main } = await workplace()
    await give(s, main)
    const its = await working(s)
    await s.report(its, how === 'failed' ? [{ type: 'failed', error: 'It broke.' }] : how === 'asks' ? [{ type: 'question', text: 'Which client?' }] : [])
    if (how === 'stopped') {
      await s.runs.stop(s.me, its.id as RunId)
      await s.report(its, [{ type: 'stopped' }])
    }
    await s.done(main)
    const wakes = await news(s, main)
    if (says) assert.match(wakes.at(-1) ?? '', says, how)
    else {
      assert.equal(wakes.length, 1)
      assert.match(wakes[0]!, /asks something about the work that you gave it\. The person sees the question in that chat\.[\s\S]*Which client\?/)
      await s.done(await newsTurn(s, main))
      assert.equal((await news(s, main)).length, 1)
      await s.runs.answer(s.me, its.id as RunId, { text: 'Client B', startedBy: s.me })
      const answered = await working(s, 'Client B')
      await s.done(answered, { text: 'The offer for B is ready.' })
      const after = await news(s, main)
      assert.equal(after.length, 2)
      assert.match(after.at(-1)!, /The offer for B is ready/)
    }
  }
})

for (const [how, ends] of [
  ['the agent took it back', async (s, main) => { await takeBack(s, main) }],
  ['the person stopped the chat', async (s, main, busy) => {
    await s.runs.stop(s.me, busy.id as RunId)
    await s.report(busy, [{ type: 'stopped' }])
    assert.equal((await s.runs.line.of(s.platform.db, s.me, main.sessionId))[0]?.reason, 'chat_stopped')
  }],
] as const satisfies readonly (readonly [string, (s: Bench, main: RunSpec, busy: RunSpec) => Promise<void>])[]) test(`the same work again in one turn after ${how} is new work, and counts again`, async () => {
  const { s, main } = await workplace()
  const busy = await asker(s, { sessionId: TO, message: 'Go' })
  await give(s, main)
  await ends(s, main, busy)
  assert.match(await give(s, main), /has the work/)
  if (!(await s.run(busy.id)).endedAt) await s.done(busy)
  const its = await working(s)
  assert.match(await give(s, main), /has this work already/)
  await s.done(its, { text: 'The offer is ready.' })
  assert.match(await give(s, main), /has this work already/)
  assert.equal((await turnsOf(s)).filter(({ message }) => message === TASK).length, 1)
  assert.equal((await s.platform.db.query('select 1 from subagents_asks')).rows.length, 2)
})

test('the same work again in one turn after it was refused is new work', async () => {
  const { s, main } = await workplace()
  s.runs.line.mayStart(async () => {
    if (refusals-- > 0) throw new HttpError(409, 'not_for_work', 'No.')
  })
  let refusals = 1
  await give(s, main)
  await calm(s)
  assert.deepEqual(await turnsOf(s).then(turns => turns.some(({ message }) => message === TASK)), false)
  assert.match(await give(s, main), /has the work/)
  await working(s)
})

test('work whose question the person answered still goes on, so a later turn does not send it twice', async () => {
  const { s, main } = await workplace()
  await give(s, main)
  const its = await working(s)
  await s.report(its, [{ type: 'question', text: 'Which client?' }])
  await s.done(main)
  await s.runs.answer(s.me, its.id as RunId, { text: 'Client B', startedBy: s.me })
  await working(s, 'Client B')
  const next = await asker(s, { sessionId: main.sessionId, message: 'And now?' })
  assert.match(await give(s, next), /has this work already/)
})

async function lose(s: Bench): Promise<void> {
  while ((await turnsOf(s)).at(-1)?.state !== 'lost') {
    s.platform.clock.advance(10_000)
    await s.runs.sweep()
  }
  s.platform.clock.advance(60_000)
}

async function sentBesideLost() {
  const { s, main } = await workplace()
  const busy = await asker(s, { sessionId: TO, message: 'Go' })
  await give(s, main)
  await s.done(main)
  await lose(s)
  const next = await newsTurn(s, main)
  assert.match(await give(s, next), /starts now/)
  const before = (await wakesOf(s, main)).length
  const heard = async () => (await news(s, main)).slice(before)
  const tasks = async () => (await turnsOf(s)).filter(({ message }) => message === TASK).length
  return { s, busy, next, heard, tasks }
}

for (const [how, event] of [
  ['fails', { type: 'failed', error: 'It broke.' }],
  ['is stopped by its computer', { type: 'stopped' }],
] as const) test(`work sent again beside a lost turn that comes back and ${how} before the work starts: the work starts once, and the chat that gave it hears nothing else`, async () => {
  const { s, busy, next, heard, tasks } = await sentBesideLost()
  await s.report(busy, [event])
  await s.done(next)
  assert.deepEqual(await heard(), [])
  assert.equal(await tasks(), 1)
})

test('work sent again beside a lost turn that comes back and asks the person before the work starts: the chat that gave it hears that it waits, once', async () => {
  const { s, busy, next, heard, tasks } = await sentBesideLost()
  await s.report(busy, [{ type: 'question', text: 'Which one?' }])
  await s.done(next)
  const [wake, ...more] = await heard()
  assert.equal(more.length, 0)
  assert.match(wake!, /it asks the person something, and that comes first/)
  assert.equal(await tasks(), 0)
})

test('a second start notice does nothing after the first one found the lost turn at work again', async () => {
  const { s, busy, next, heard, tasks } = await sentBesideLost()
  await s.report(busy, [])
  await s.runs.line.begin({ order: 'none', owner: s.me, session: TO, after: busy.id as RunId })
  await s.report(busy, [{ type: 'failed', error: 'It broke.' }])
  await s.done(next)
  const [wake, ...more] = await heard()
  assert.equal(more.length, 0)
  assert.match(wake!, /its last turn failed\. Send the same message again/)
  assert.equal(await tasks(), 0)
})

for (const [how, event, why] of [
  ['fails', { type: 'failed', error: 'It broke.' }, /its last turn failed/],
  ['asks the person', { type: 'question', text: 'Which one?' }, /it asks the person something, and that comes first/],
  ['is lost again', null, /the computer of that chat is gone/],
] as const) test(`work sent again beside a lost turn that comes back and then ${how}: the chat that gave it hears it once`, async () => {
  const { s, main } = await workplace()
  const busy = await asker(s, { sessionId: TO, message: 'Go' })
  await give(s, main)
  await s.done(main)
  await lose(s)
  const next = await newsTurn(s, main)
  await give(s, next)
  await s.report(busy, [])
  assert.equal((await turnsOf(s)).at(-1)?.state, 'running')
  await calm(s)
  await s.done(next)
  const before = (await news(s, main)).length
  assert.equal((await turnsOf(s)).at(-1)?.id, busy.id)
  if (event) await s.report(busy, [event])
  else await lose(s)
  const after = await news(s, main)
  assert.equal(after.length, before + 1)
  assert.match(after.at(-1)!, why)
})

test('after the news that the chat asks the person, a failure of the answered turn is news again', async () => {
  const { s, main } = await workplace()
  const busy = await asker(s, { sessionId: TO, message: 'Go' })
  await give(s, main)
  await s.done(main)
  await s.report(busy, [{ type: 'question', text: 'Which one?' }])
  await s.done(await newsTurn(s, main))
  s.platform.clock.advance(1000)
  await s.runs.answer(s.me, busy.id as RunId, { text: 'The first', startedBy: s.me })
  const answered = await working(s, 'The first')
  assert.equal((await news(s, main)).length, 1)
  await s.report(answered, [{ type: 'failed', error: 'It broke.' }])
  const [, second, ...more] = await news(s, main)
  assert.equal(more.length, 0)
  assert.match(second!, /its last turn failed/)
})

test('a stop of either chat ends the work that waits between them', async () => {
  for (const which of ['the chat that gave it', 'the chat that got it'] as const) {
    const { s, main } = await workplace()
    const busy = await asker(s, { sessionId: TO, message: 'Go' })
    await give(s, main)
    const stopped = which === 'the chat that got it' ? busy : main
    await s.runs.stop(s.me, stopped.id as RunId)
    await s.report(stopped, [{ type: 'stopped' }])
    await calm(s)
    if (stopped === main) await s.done(busy)
    else await s.done(main)
    const wakes = await news(s, main)
    assert.ok(!(await turnsOf(s)).some(({ message }) => message === TASK), which)
    assert.equal(wakes.length, stopped === main ? 0 : 1, which)
    if (stopped === busy) assert.match(wakes[0]!, /didn’t start the work that you gave it, because what it did before was stopped/)
  }
})

test('a deleted chat gets no work: the chat that gave it hears it, and nothing of a deleted giver stays', async () => {
  for (const gone of [TO, 'main'] as const) {
    const { s, main } = await workplace()
    await asker(s, { sessionId: TO, message: 'Go' })
    await give(s, main, 'SECRETWORD')
    if (gone === TO) await s.done(main)
    await s.write('agentSessions', gone === TO ? TO : main.sessionId, null)
    const wakes = await news(s, main)
    if (gone === TO) assert.match(wakes[0]!, /couldn’t start the work that you gave it, because that chat was deleted/)
    const { rows } = await s.platform.db.query("select 1 from subagents_asks union all select 1 from subagents_told where main_session = $1", [gone === TO ? 'none' : main.sessionId])
    assert.equal(rows.length, gone === TO ? 1 : 0)
    assert.ok((await s.runs.line.of(s.platform.db, s.me, main.sessionId)).every(({ message }) => message === ''))
  }
})

test('more than a message can hold is refused', async () => {
  const { s, main } = await workplace()
  assert.match(await isRefused(s, main, PRICES, 'x'.repeat(100_001)), /longer than 100,000 characters/)
})
