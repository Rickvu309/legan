import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Queryable, RunId } from '../../platform/index.ts'
import { turnsIn } from '../runs/testing/turns.ts'
import type { Bench } from './testing/bench.ts'
import { firstThen, settle, sideBySide, type Other } from './testing/sideBySide.ts'

let n = 0

async function scene(s: Bench) {
  const at = ++n
  const main = await s.main({ sessionId: `main-next-${at}`, requestId: `next-${at}` })
  const sub = await s.started(main.id)
  const spec = await s.works(sub.run)
  const message = (by: Pick<Other, 'subagents'>, task: string, key = task) => by.subagents.start(s.me, { run: main.id as RunId, key, title: 'Part', task, to: sub.session })
  const line = async (q: Queryable = s.platform.db) => (await s.runs.line.of(q, s.me, main.sessionId)).map(({ state }) => state)
  const own = async () => (await turnsIn(s.platform.db, s.me, sub.session)).map(({ state, message: text }) => `${text}: ${state}`)
  const tidy = async () => {
    await s.subagents.stopAll(s.me, s.me, main.sessionId)
    await s.report(main, [{ type: 'stopped' }])
  }
  return { main, sub, spec, message, line, own, tidy }
}

test('a stop against the start of a message that waits: after both nothing of the sub-agent goes on', async t => {
  await sideBySide(t, ['stopped first', 'started first'], async (s, other, want) => {
    const { main, sub, spec, message, line, own, tidy } = await scene(s)
    assert.ok((await message(s, 'Second')).ok)
    await s.done(spec)
    const stop = () => other.subagents.stop(s.me, s.me, main.sessionId, sub.session, 'main_agent')
    const starts = () => s.drain()
    if (want === 'stopped first') await firstThen(other, async tx => (await line(tx))[0] === 'stopped', stop, starts)
    else await firstThen(s, async tx => (await line(tx))[0] === 'started', starts, stop)
    await settle(s, other)
    assert.deepEqual([await own(), await line()], want === 'stopped first' ? [['Read it: done'], ['stopped']] : [['Read it: done', 'Second: stopped'], ['started']])
    await tidy()
    return want
  })
})

test('the same message on two servers at one moment waits once', async t => {
  await sideBySide(t, ['once'], async (s, other, want) => {
    const { spec, message, line, tidy } = await scene(s)
    const answers = await firstThen(other, async tx => (await line(tx)).length > 0, () => message(other, 'Second', 'one'), () => message(s, 'Second', 'two'))
    assert.deepEqual(answers.map(answer => answer.ok && answer.isNew), [true, false])
    assert.deepEqual(await line(), ['waiting'])
    await tidy()
    await s.report(spec, [{ type: 'stopped' }])
    return want
  })
})

test('a message against the end of the turn is never lost: it starts as the next turn', async t => {
  await sideBySide(t, ['message first', 'end first'], async (s, other, want) => {
    const { sub, spec, message, own, line, tidy } = await scene(s)
    const sends = () => message(other, 'Second')
    const ends = () => s.done(spec)
    const isDone = async (tx: Queryable) => (await turnsIn(tx, s.me, sub.session))[0]?.state === 'done'
    if (want === 'message first') await firstThen(other, async tx => (await line(tx)).length > 0, sends, ends)
    else await firstThen(s, isDone, ends, sends)
    await settle(s, other)
    assert.deepEqual(await own(), ['Read it: done', 'Second: queued'])
    await tidy()
    return want
  })
})
