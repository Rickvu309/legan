import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { Queryable, RunId, Tx } from '../../platform/index.ts'
import type { RunSpec } from '../machines/index.ts'
import { askRowOf, turnsIn } from '../runs/testing/turns.ts'
import { createAsking } from './ask.ts'
import { createAskFiles } from './askFiles.ts'
import { createLater } from './later.ts'
import { createStore } from './store.ts'
import { asker, askRun, asksOf, FORKS, oldChat, wakesOf } from './testing/asks.ts'
import type { Bench } from './testing/bench.ts'
import { clear, firstThen, lookerOf, settle, sideBySide, type Other } from './testing/sideBySide.ts'

const SECRET = 'What about SECRETWORD?'
const ANSWER = 'It costs 700, plus tax.'
let n = 0

async function scene(s: Bench) {
  await s.poll(s.desk, { agents: FORKS })
  const old = `ses-old${String(++n).padStart(5, '0')}`
  await oldChat(s, old)
  const main = await asker(s, { sessionId: `main-race-${n}`, requestId: `race-${n}` })
  return { main, old, chat: s.runs.search.nameOf(old) }
}

async function askAt({ app }: Pick<Other, 'app'>, { tools }: RunSpec, chat: string): Promise<string> {
  const res = await app.request(tools!.path, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${tools!.token}` }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'message_chat', arguments: { messages: [{ chat, message: SECRET, kind: 'ask' }] } } }) })
  return res.text()
}

const has = async (q: Queryable, table: 'subagents_asks' | 'subagents_told', session: string) => (await q.query(`select 1 from ${table} where main_session = $1`, [session])).rows.length > 0
const isAsked = (main: RunSpec) => (q: Queryable) => has(q, 'subagents_asks', main.sessionId)

async function soon(what: string, isIt: () => Promise<boolean>): Promise<void> {
  for (let i = 0; !await isIt(); i++) {
    assert.ok(i < 400, `${what} never came`)
    await new Promise(resolve => setTimeout(resolve, 10))
  }
}

const talksOf = (q: Queryable, s: Bench, main: RunSpec) => createStore(s.platform).talksOf(q, s.me, main.sessionId)

async function against(t: TestContext, end: (s: Bench, main: RunSpec) => Promise<unknown>, isEnding: (s: Bench, tx: Tx, main: RunSpec) => Promise<boolean>, after: (s: Bench, main: RunSpec, runs: RunId[]) => Promise<void>) {
  await sideBySide(t, ['the question first', 'the end first'], async (s, other, want) => {
    const { main, chat } = await scene(s)
    const seen = new Set<string>()
    let sent: Promise<string> = Promise.resolve('')
    const ends = async () => { await end(s, main); await s.drain() }
    if (want === 'the question first') {
      const both = firstThen(other, async tx => {
        for (const talk of await talksOf(tx, s, main)) seen.add(talk)
        return seen.size > 0
      }, () => askAt(other, main, chat), ends)
      sent = both.then(([text]) => text)
    } else {
      await firstThen(s, tx => isEnding(s, tx, main), () => end(s, main), async () => {
        let over = false
        sent = askAt(other, main, chat).finally(() => { over = true })
        await soon('the question', async () => {
          for (const talk of await talksOf(s.platform.db, s, main)) seen.add(talk)
          return over || seen.size > 0
        })
      })
      await s.drain()
    }
    const text = await sent
    await s.report(main, [{ type: 'stopped' }])
    await settle(s, other)
    assert.doesNotMatch(text, /700/)
    const runs = (await Promise.all([...seen].map(talk => turnsIn(s.platform.db, s.me, talk)))).flat()
    assert.deepEqual(runs.filter(({ state }) => ['queued', 'running'].includes(state)), [], want)
    assert.deepEqual((await s.poll(s.desk)).filter(({ sessionId }) => sessionId.startsWith('ask-')), [], want)
    assert.deepEqual(await wakesOf(s, main), [], want)
    await after(s, main, runs.map(({ id }) => id))
    await clear(s, main.sessionId)
    return want
  })
}

test('a question against a stop of the chat that asks: nothing of it works afterwards, and nobody is woken', t => against(
  t,
  (s, main) => s.runs.stop(s.me, main.id as RunId),
  async (_s, q, main) => ['stopping', 'stopped'].includes((await askRowOf(q, main.id as RunId)).state),
  async (s, main) => assert.ok((await asksOf(s, main)).every(({ stopped }) => stopped === 'with_main')),
))

test('a question against the deletion of the chat that asks: nothing of it works or stays', t => against(
  t,
  (s, main) => s.write('agentSessions', main.sessionId, null),
  async (s, tx, main) => !(await s.records.get(s.me, 'agentSessions', main.sessionId, { tx }))?.data,
  async (s, main, runs) => {
    assert.deepEqual(await asksOf(s, main), [])
    for (const run of runs) assert.doesNotMatch((await askRowOf(s.platform.db, run)).all, /SECRETWORD/)
  },
))

test('a late answer against the end of the wait: it comes once, in the call or with the next turn', async t => {
  await sideBySide(t, ['the call ends first', 'the answer comes first', 'the call has it while the chat is looked at'], async (s, other, want) => {
    const { main, old } = await scene(s)
    const { platform, records, machines, runs } = other
    const isInCall = want === 'the call has it while the chat is looked at'
    const asking = createAsking({ platform, records, machines, runs, store: createStore(platform), askFiles: createAskFiles({ platform, files: other.files, records, runs }), lookLater: createLater(platform).add, waitMs: isInCall ? 20_000 : 1_000 })
    const held = { runId: main.id as RunId, workspace: s.me, person: s.me, session: main.sessionId, outside: false, web: true, starts: true }
    const call = asking.ask(held, old, SECRET, new AbortController().signal)
    const copy = await askRun(s)
    const done = () => s.done(copy, { text: ANSWER })
    if (want === 'the call ends first') await firstThen(other, async tx => (await tx.query("select 1 from pg_locks where locktype = 'advisory' and granted and pid = pg_backend_pid()")).rows.length > 0, () => call, done)
    else if (isInCall) await firstThen(other, tx => has(tx, 'subagents_told', main.sessionId), async () => { await done(); return call }, () => lookerOf(s)(s.me, main.sessionId))
    else await firstThen(s, async tx => (await askRowOf(tx, copy.id as RunId)).state === 'done', done, () => call)
    const text = await call
    await settle(s, other)
    await s.done(main)
    await settle(s, other)
    const wakes = await wakesOf(s, main)
    assert.equal(text.includes(ANSWER), isInCall, text)
    assert.equal(wakes.filter(({ prompt }) => prompt.includes(ANSWER)).length, isInCall ? 0 : 1)
    assert.equal(wakes.length, isInCall ? 0 : 1)
    await clear(s, main.sessionId)
    return want
  })
})

test('the same question on two servers at one moment runs once, and both calls get its answer', async t => {
  await sideBySide(t, ['one question'], async (s, other, want) => {
    const { main, chat } = await scene(s)
    const both = firstThen(other, isAsked(main), () => askAt(other, main, chat), () => askAt(s, main, chat))
    const copy = await askRun(s)
    await s.done(copy, { text: ANSWER })
    const [one, two] = await both
    assert.match(one, /plus tax/)
    assert.equal(two.trim(), one.trim())
    assert.equal((await asksOf(s, main)).length, 1)
    assert.equal((await turnsIn(s.platform.db, s.me, copy.sessionId)).length, 1)
    await s.done(main)
    await settle(s, other)
    assert.deepEqual(await wakesOf(s, main), [])
    await clear(s, main.sessionId)
    return want
  })
})
