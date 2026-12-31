import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { RunId } from '../../platform/index.ts'
import type { RunSpec } from '../machines/index.ts'
import { startSays } from '../runs/testing/turns.ts'
import { asker, office, oldChat } from './testing/asks.ts'
import type { Bench } from './testing/bench.ts'
import { calm, give, isRefused, news, PRICES, TASK, TO, turnsOf, working, workplace } from './testing/work.ts'

const MAIL = { issueId: 'OUT-1', message: 'Mail: how much?', quoted: [[0, 5]] as [number, number][] }
const KEY = { id: 'src-one', agent: 'claude', name: 'My gateway', kind: 'key', host: 'ai.example.net', model: 'big-model', rev: 1, problem: null }
const isGiven = async (s: Bench) => (await turnsOf(s)).some(({ message }) => message === TASK)

test('work from a turn with text from someone else is done without the web', async () => {
  const s = await office()
  await s.write('issues', 'OUT-1', { title: 'Mail', description: 'x', project: null, outside: true })
  await oldChat(s, TO)
  const main = await asker(s, MAIL)
  assert.deepEqual([main.mode, main.web], ['outside', false])
  await give(s, main)
  const its = await working(s)
  assert.deepEqual([its.mode, its.web], ['outside', false])
})

test('a chat whose AI can’t hold text from someone else does no work with it, and the chat that gave it hears why', async () => {
  const s = await office()
  await s.write('issues', 'OUT-1', { title: 'Mail', description: 'x', project: null, outside: true })
  await oldChat(s, TO, undefined, { pick: { agent: 'codex', chosen: true } })
  const main = await asker(s, MAIL)
  await give(s, main)
  await s.done(main)
  const wakes = await news(s, main)
  assert.equal(await isGiven(s), false)
  assert.match(wakes[0]!, /couldn’t start the work that you gave it, because its AI can’t take text from someone else/)
})

test('the work may change only the documents that both chats may change', async () => {
  const s = await office()
  for (const id of ['A', 'B', 'C']) await s.write('documents', id, { title: `Document ${id}`, blocks: [{ id: 'b1', type: 'paragraph', text: 'Own' }] })
  await oldChat(s, TO, undefined, { sources: ['A', 'B'], chosen: ['A', 'B'] })
  const main = await asker(s, { sources: ['B', 'C'], chosen: ['B', 'C'] })
  await give(s, main)
  await working(s)
  assert.deepEqual((await turnsOf(s)).at(-1)!.chosen, ['B'])
})

test('no work goes back to the chat that it came from, however long the way', async () => {
  const s = await office()
  for (const [session, message] of [['ses-first000', 'One'], ['ses-second00', 'Two'], ['ses-third000', 'Three']] as const) await oldChat(s, session, [[message, 'Yes.']])
  const next = async (from: RunSpec, chat: string, session: string) => {
    await give(s, from, TASK, chat)
    const its = await working(s, TASK, session)
    await s.report(its, [])
    return its
  }
  const first = await asker(s, { sessionId: 'ses-first000' })
  const second = await next(first, 'chat-second00', 'ses-second00')
  assert.match(await isRefused(s, second, 'chat-first000'), /comes from chat-first000, so you can’t give work back/)
  const third = await next(second, 'chat-third000', 'ses-third000')
  assert.match(await isRefused(s, third, 'chat-first000'), /can’t give work back/)
  assert.match(await isRefused(s, third, 'chat-second00'), /can’t give work back/)
  const { rows } = await s.platform.db.query<{ request_run: string }>('select request_run from subagents_asks')
  assert.deepEqual(rows.map(row => row.request_run), [first.id, first.id])
})

test('a build and the sub-agent of another chat take no work, and a build can still be asked', async () => {
  const s = await office()
  await oldChat(s, TO, undefined, { mode: 'chat' })
  const main = await asker(s)
  const other = await asker(s)
  const sub = await s.started(other.id)
  assert.match(await isRefused(s, main), /takes no work from other chats[\s\S]*still ask it a question/)
  assert.match(await isRefused(s, main, s.runs.search.nameOf(sub.session)), /no chat|is a sub-agent/)
})

test('a person who lets agents use only named chats gives no work to others, also when the setting comes while it waits', async () => {
  const s = await office()
  await oldChat(s, TO)
  const main = await asker(s)
  const busy = await asker(s, { sessionId: TO, message: 'Go' })
  await give(s, main)
  await s.settings({}, { otherChats: 'named' })
  assert.match(await isRefused(s, await asker(s)), /only the chats that they name with @/)
  await s.done(main)
  await s.done(busy)
  const wakes = await news(s, main)
  assert.equal(await isGiven(s), false)
  assert.match(wakes[0]!, /because the person lets you use only the chats that they name with @ in this chat/)
})

test('sub-agents turned off while work waits: it doesn’t start', async () => {
  const { s, main } = await workplace()
  const busy = await asker(s, { sessionId: TO, message: 'Go' })
  await give(s, main)
  await s.write('settings', 'computer', { agent: 'claude', models: {}, subagents: { on: false } })
  await s.done(busy)
  await calm(s)
  assert.equal(await isGiven(s), false)
  assert.deepEqual((await s.runs.line.of(s.platform.db, s.me, main.sessionId)).map(({ state, reason }) => [state, reason]), [['refused', 'subagents_off']])
})

test('a chat whose AI costs money gets work only when the person names it', async () => {
  const s = await office()
  s.platform.config.ownSourcesFor = { mode: 'on', accounts: new Set() }
  await s.poll(s.desk, { sources: [KEY] })
  const source = String((await s.records.list(s.me, 'aiSources'))[0]?.data?.['source'])
  await oldChat(s, TO, undefined, { pick: { source, chosen: true } })
  assert.match(await isRefused(s, await asker(s)), /cost money[\s\S]*@/)
  await give(s, await asker(s, { message: `Give it to @${PRICES}` }))
  await calm(s)
  assert.equal(await isGiven(s), true)
})

test('twenty messages for one request, and the ones of the chats that work for it count too', async () => {
  const s = await office()
  await oldChat(s, TO)
  await oldChat(s, 'ses-second00')
  const main = await asker(s)
  await give(s, main)
  const its = await working(s)
  await s.report(its, [])
  await s.platform.db.query(`insert into subagents_asks (account_id, main_session, request_key, started_by, main_run, request_run, asked_session, talk, run_id, created_at)
    select $1, 'main-x', 'k' || i, $1, $2, $2, 'x', 'ask-x', 'run_x' || i, now() from generate_series(1, 19) i`, [s.me, main.id])
  assert.match(await isRefused(s, its, 'chat-second00'), /already sent 20 messages/)
})

test('a start that Runs refuses for another reason is told in simple words', async () => {
  const { s, main } = await workplace()
  startSays(s.platform.db, 'work_order_run', TASK)
  await give(s, main)
  await s.done(main)
  assert.match((await news(s, main))[0]!, /because Legan couldn’t start it there\./)
  assert.equal((await turnsOf(s)).some(({ id }) => id === main.id as RunId), false)
})
