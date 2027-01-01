import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Queryable, RunId } from '../../platform/index.ts'
import type { RunSpec } from '../machines/index.ts'
import { askRowOf, turnsIn } from '../runs/testing/turns.ts'
import { asker, FORKS, oldChat, wakesOf } from './testing/asks.ts'
import type { Bench } from './testing/bench.ts'
import { firstThen, settle, sideBySide, type Other } from './testing/sideBySide.ts'

const TASK = 'Write the offer'
let n = 0

async function tidy(s: Bench, to: string, specs: readonly RunSpec[]): Promise<void> {
  for (const { id, state } of await turnsIn(s.platform.db, s.me, to)) if (state === 'queued') await s.runs.stop(s.me, id)
  for (const spec of specs) {
    if ((await s.run(spec.id)).endedAt) continue
    await s.runs.stop(s.me, spec.id as RunId)
    await s.report(spec, [{ type: 'stopped' }])
  }
}


async function scene(s: Bench) {
  await s.poll(s.desk, { agents: FORKS })
  const at = ++n
  const to = `ses-work${String(at).padStart(4, '0')}`
  await oldChat(s, to)
  const main = await asker(s, { sessionId: `main-work-${at}`, requestId: `work-${at}` })
  return { at, main, to, chat: s.runs.search.nameOf(to) }
}

async function call({ app }: Pick<Other, 'app'>, { tools }: RunSpec, name: string, input: object): Promise<string> {
  const res = await app.request(tools!.path, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${tools!.token}` }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: input } }) })
  return res.text()
}
const give = (at: Pick<Other, 'app'>, main: RunSpec, chat: string) => call(at, main, 'message_chat', { messages: [{ chat, message: TASK, kind: 'work' }] })
const lineOf = async (q: Queryable, s: Bench, main: RunSpec) => (await s.runs.line.of(q, s.me, main.sessionId)).map(({ state }) => state)
const done = async (s: Bench, to: string) => (await turnsIn(s.platform.db, s.me, to)).filter(({ message }) => message === TASK).length

test('the same work on two servers at one moment is one piece of work', async t => {
  await sideBySide(t, ['one piece'], async (s, other, want) => {
    const { main, to, chat } = await scene(s)
    await firstThen(other, async tx => (await lineOf(tx, s, main)).length > 0, () => give(other, main, chat), () => give(s, main, chat))
    await settle(s, other)
    assert.equal(await done(s, to), 1)
    assert.deepEqual(await lineOf(s.platform.db, s, main), ['started'])
    await tidy(s, to, [main])
    return want
  })
})

test('taking work back against its start: it is either taken back or done, never both', async t => {
  await sideBySide(t, ['taken back first', 'started first'], async (s, other, want) => {
    const { at, main, to, chat } = await scene(s)
    const busy = await asker(s, { sessionId: to, requestId: `busy-${at}`, message: 'Go' })
    await give(s, main, chat)
    await s.done(busy)
    const back = () => call(other, main, 'stop_subagent', { chat })
    const starts = () => s.drain()
    const [text] = want === 'taken back first'
      ? await firstThen(other, async tx => (await lineOf(tx, s, main))[0] === 'stopped', back, starts)
      : (await firstThen(s, async tx => (await lineOf(tx, s, main))[0] === 'started', starts, back)).toReversed() as [string]
    await settle(s, other)
    const isBack = want === 'taken back first'
    assert.match(text, isBack ? /is taken back/ : /No work of this chat waits/)
    assert.deepEqual([await done(s, to), await lineOf(s.platform.db, s, main)], isBack ? [0, ['stopped']] : [1, ['started']])
    await tidy(s, to, [main])
    return want
  })
})

test('a stop of the chat that gives work against its message: nothing waits afterwards', async t => {
  await sideBySide(t, ['the message first', 'the stop first'], async (s, other, want) => {
    const { at, main, to, chat } = await scene(s)
    const busy = await asker(s, { sessionId: to, requestId: `busy-${at}`, message: 'Go' })
    const sends = () => give(other, main, chat)
    const stops = async () => { await s.runs.stop(s.me, main.id as RunId); await s.drain() }
    if (want === 'the message first') await firstThen(other, async tx => (await lineOf(tx, s, main)).length > 0, sends, stops)
    else await firstThen(s, async tx => ['stopping', 'stopped'].includes((await askRowOf(tx, main.id as RunId)).state), stops, sends)
    await s.report(main, [{ type: 'stopped' }])
    await settle(s, other)
    assert.ok((await lineOf(s.platform.db, s, main)).every(state => state === 'stopped'), want)
    assert.deepEqual(await wakesOf(s, main), [], want)
    await tidy(s, to, [main, busy])
    return want
  })
})
