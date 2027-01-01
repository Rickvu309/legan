import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import type { RunId } from '../../platform/index.ts'
import type { RunSpec } from '../machines/index.ts'
import { addMarks, addRead, clearMarks, marksOf, markUsedWeb, setReach, whileTurnHeld, type Marks } from '../runs/testing/turns.ts'
import { oldChat, send } from './testing/asks.ts'
import type { Bench } from './testing/bench.ts'
import { heard, nowScene, type NowScene } from './testing/nowToSub.ts'

const AGAIN = 'In euros'
type Act = (c: NowScene) => Promise<unknown>

const before = (s: Bench) => oldChat(s, 'ses-budget00', [['How much?', 'The budget is 700.']])
const readsOther: Act = async c => {
  const { text } = await send(c.s, c.main, 'read_chat', { chat: 'chat-budget00' }).told()
  assert.match(text, /700/)
}
const MARKS: Record<string, { options?: object; act: Act; holds: (marks: Marks) => boolean }> = {
  'read another chat': { options: { before }, act: readsOther, holds: ({ saw, read }) => saw && read.length > 0 },
  'used the web': { act: c => markUsedWeb(c.s.platform.db, c.main.id as RunId), holds: ({ used }) => used === true },
  'was given a document': { options: { document: 'PLAN', more: { sources: ['PLAN'] } }, act: async () => {}, holds: ({ given, kinds }) => given.includes('PLAN') && !!kinds['PLAN'] },
  'holds text from outside': {
    act: async c => {
      await setReach(c.s.platform.db, c.main.id, 'outside', false)
      await setReach(c.s.platform.db, c.spec.id, 'outside', false)
    },
    holds: ({ carried }) => carried.length === 1,
  },
}

async function afterMessage(act: Act, options: object, isInside: boolean) {
  const c = await nowScene(options)
  await clearMarks(c.s.platform.db, c.spec.id)
  await act(c)
  if (!isInside) await c.ends({})
  const { text, isError } = await c.says(AGAIN)
  assert.ok(!isError, text)
  const turns = await c.own()
  const turn = turns.at(-1)!.id
  assert.equal(turns.length, isInside ? 1 : 2)
  const marks = await marksOf(c.s.platform.db, turn)
  if (isInside) {
    assert.match(text, /has your message and reads it/)
    assert.equal((await c.gets(c.spec)).length, 1)
    await c.ends(heard({ read: await c.ids() }))
  } else {
    await c.opens(turn)
    await c.ends({}, await c.works(turn))
  }
  const reader = await c.s.main({ sessionId: 'ses-reader00', message: 'Look', requestId: 'reader' })
  if (marks.carried.length) await setReach(c.s.platform.db, reader.id, 'outside', false)
  const { text: read } = await send(c.s, reader, 'read_chat', { chat: c.s.runs.search.nameOf(c.sub.session) }).told()
  assert.match(read, /So\./)
  const { used, saw, read: turnsRead, given, carried } = await marksOf(c.s.platform.db, reader.id)
  return { marks, carried: marks.carried.map(run => run === c.main.id), reader: { used, saw, read: turnsRead.length - turns.length, given, carried } }
}

for (const [what, { options = {}, act, holds }] of Object.entries(MARKS)) test(`when the main chat ${what}, its message marks the running turn, and a chat that reads the result later, as a start does`, async () => {
  const [inside, started] = await Promise.all([afterMessage(act, options, true), afterMessage(act, options, false)])
  assert.ok(holds(inside.marks) && holds(started.marks), JSON.stringify([inside.marks, started.marks]))
  const plain = ({ marks: { used, saw, given, kinds }, carried, reader }: typeof inside) => ({ used, saw, given, kinds, carried, reader })
  assert.deepEqual(plain(inside), plain(started))
  assert.equal(inside.marks.read.length, started.marks.read.length)
})

test('the marks are there before the computer can get the message, and stay when it comes back unread', async () => {
  const c = await nowScene({ before })
  await readsOther(c)
  await c.says(AGAIN)
  assert.equal((await marksOf(c.s.platform.db, c.spec.id)).saw, true)
  const [id] = await c.ids()
  await c.gets(c.spec)
  await c.ends(heard({ unread: [id!] }))
  assert.deepEqual([(await marksOf(c.s.platform.db, c.spec.id)).saw, (await c.own()).at(-1)!.message], [true, AGAIN])
})

const reads = async (c: NowScene, by: RunSpec, chat: string, text: RegExp) => assert.match((await send(c.s, by, 'read_chat', { chat }).told()).text, text)
const bothRead = async () => {
  const runs: string[] = []
  const c = await nowScene({ before: async s => {
    runs.push((await oldChat(s, 'ses-prices00', [['And the price?', 'The price is 900.']])).id, (await before(s)).id)
  } })
  await reads(c, c.spec, 'chat-prices00', /900/)
  await reads(c, c.main, 'chat-budget00', /700/)
  await c.says(AGAIN)
  return { c, runs }
}

test('what a turn read itself stays when a message passes on what the main chat read, also for a later reader', async () => {
  const { c, runs } = await bothRead()
  const missing = async (run: string) => {
    const { saw, read } = await marksOf(c.s.platform.db, run)
    return [saw, runs.filter(one => !read.includes(one))]
  }
  assert.deepEqual([await c.states(), await missing(c.spec.id)], [['handed'], [true, []]])
  await c.gets(c.spec)
  await c.ends(heard({ read: await c.ids() }))
  assert.deepEqual(await missing(c.spec.id), [true, []])
  const reader = await c.s.main({ sessionId: 'ses-reader00', message: 'Look', requestId: 'reader' })
  await reads(c, reader, c.s.runs.search.nameOf(c.sub.session), /So\./)
  assert.deepEqual(await missing(reader.id), [true, []])
})

for (const [n, whose] of ['the turn read itself', 'the main chat read'].entries()) test(`the result is held back when a message that ${whose} is deleted in its chat app`, async () => {
  const { c, runs } = await bothRead()
  await c.gets(c.spec)
  await c.ends(heard({ read: await c.ids() }))
  const deleted = new Set<string>()
  c.s.runs.deletedMessages(async (_tx, _account, ids) => new Set(ids.filter(id => deleted.has(id))))
  const reader = await c.s.main({ sessionId: 'ses-reader00', message: 'Look', requestId: 'reader' })
  const chat = c.s.runs.search.nameOf(c.sub.session)
  await reads(c, reader, chat, /So\./)
  deleted.add(runs[n]!)
  assert.doesNotMatch((await send(c.s, reader, 'read_chat', { chat }).told()).text, /So\./)
})

test('every other mark of the turn itself stays beside those that a message brings', async () => {
  const c = await nowScene({ document: 'PLAN', more: { sources: ['PLAN'] } })
  await clearMarks(c.s.platform.db, c.spec.id)
  await addMarks(c.s.platform.db, c.spec.id, { given: 'OWN', quoted: 'run_own' })
  for (const run of [c.main.id, c.spec.id]) await setReach(c.s.platform.db, run, 'outside', false)
  await c.says(AGAIN)
  const { used, given, kinds, carried } = await marksOf(c.s.platform.db, c.spec.id)
  assert.deepEqual([await c.states(), used, given, Object.keys(kinds).toSorted(), carried], [['handed'], true, ['OWN', 'PLAN'], ['OWN', 'PLAN'], ['run_own', c.main.id]])
  assert.deepEqual(kinds['OWN'], ['documents'])
})

test('a chat that the turn reads in the moment of the handing over stays in its list', async () => {
  const c = await nowScene({ before })
  await readsOther(c)
  const { said } = await whileTurnHeld(c.s.platform.db, c.spec.id, async tx => {
    const waits = c.says(AGAIN)
    await sleep(300)
    await addRead(tx, c.spec.id, 'run_own')
    return { said: waits }
  })
  assert.match((await said).text, /has your message and reads it/)
  const { read } = await marksOf(c.s.platform.db, c.spec.id)
  assert.ok(read.includes('run_own') && read.length > 1, read.join())
})

const outside: Act = c => setReach(c.s.platform.db, c.main.id, 'outside', false)
const WAIT: Record<string, { act: Act; inside: boolean }> = {
  'text from outside never enters a turn in mode work with the web': { act: outside, inside: false },
  'text from outside never enters a turn in mode work without the web': { act: async c => { await outside(c); await setReach(c.s.platform.db, c.spec.id, 'work', false) }, inside: false },
  'text from outside never enters a turn in mode outside with the web': { act: async c => { await outside(c); await setReach(c.s.platform.db, c.spec.id, 'outside', true) }, inside: false },
  'text from outside enters a turn in mode outside without the web': { act: async c => { await outside(c); await setReach(c.s.platform.db, c.spec.id, 'outside', false) }, inside: true },
  'text of a chat that read others never enters a turn in mode outside with the web': { act: async c => { await readsOther(c); await setReach(c.s.platform.db, c.spec.id, 'outside', true) }, inside: false },
  'text of a chat that read no other enters a turn in mode outside with the web': { act: c => setReach(c.s.platform.db, c.spec.id, 'outside', true), inside: true },
}

for (const [what, { act, inside }] of Object.entries(WAIT)) test(what, async () => {
  const c = await nowScene({ before })
  await act(c)
  const had = await marksOf(c.s.platform.db, c.spec.id)
  await c.says(AGAIN)
  const said = await c.gets(c.spec)
  assert.deepEqual([await c.states(), said.length], [[inside ? 'handed' : 'waiting'], Number(inside)])
  if (!inside) assert.deepEqual(await marksOf(c.s.platform.db, c.spec.id), had)
})

test('text from outside stands between marks for the agent, in the running turn and when the turn is tried again', async () => {
  const c = await nowScene()
  for (const run of [c.main.id, c.spec.id]) await setReach(c.s.platform.db, run, 'outside', false)
  await c.says(AGAIN)
  const [said] = await c.gets(c.spec)
  assert.match(said!, /<<<TEXT_FROM_OUTSIDE id="(\w+)">>>\nIn euros\n<<<END_TEXT_FROM_OUTSIDE id="\1">>>$/)
  const [id] = await c.ids()
  c.alive.delete(c.spec.id)
  await c.reports(c.spec, { type: 'message', id, state: 'read' }, { type: 'failed', reason: 'agent_error', error: 'x', ...heard({ read: [id!] }) })
  const res = await c.s.app.request(`/api/runs/${c.spec.id}/rerun`, { method: 'POST', headers: c.s.person.headers, body: JSON.stringify({ requestId: 'again' }) })
  assert.ok(res.ok, await res.text())
  assert.match((await c.own()).at(-1)!.prompt, /Agent: <<<TEXT_FROM_OUTSIDE id="(\w+)">>>\nIn euros\n<<<END/)
})
