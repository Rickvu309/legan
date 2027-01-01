import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Queryable, RunId } from '../../platform/index.ts'
import type { RunSpec } from '../machines/index.ts'
import { askRowOf, turnsIn } from '../runs/testing/turns.ts'
import { asker, FORKS, oldChat, wakesOf } from './testing/asks.ts'
import type { Bench } from './testing/bench.ts'
import { points, reviewsOf } from './testing/reviews.ts'
import { clear, deadlocksIn, firstThen, settle, sideBySide, type Other } from './testing/sideBySide.ts'

let n = 0

async function scene(s: Bench) {
  await s.poll(s.desk, { agents: FORKS })
  const old = `ses-rev${String(++n).padStart(5, '0')}`
  await oldChat(s, old)
  const main = await asker(s, { sessionId: `main-review-${n}`, requestId: `review-${n}` })
  return { main, old, chat: s.runs.search.nameOf(old) }
}

async function reviewAt({ app }: Pick<Other, 'app'>, { tools }: RunSpec, chat: string, message: string): Promise<string> {
  const res = await app.request(tools!.path, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${tools!.token}` }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'message_chat', arguments: { messages: [{ chat, message, kind: 'review' }] } } }) })
  return res.text()
}

const roundsIn = async (q: Queryable, session: string) => (await q.query<{ run: RunId; talk: string; review: string; stopped: string | null }>('select run_id as run, talk, review, stopped_by as stopped from subagents_asks where main_session = $1 order by n', [session])).rows

const copyIn = async (s: Bench, main: RunSpec, nth: number): Promise<RunSpec> => s.works((await rowOf(s, main, nth)).run)

async function rowOf(s: Bench, main: RunSpec, nth: number) {
  for (let i = 0; i < 400; i++) {
    const row = (await roundsIn(s.platform.db, main.sessionId))[nth]
    if (row) return row
    await new Promise(resolve => setTimeout(resolve, 10))
  }
  throw new Error('The round never came.')
}

async function firstRound(s: Bench, main: RunSpec, chat: string, text = points(1)): Promise<string> {
  const reply = reviewAt(s, main, chat, 'Text one')
  await s.done(await copyIn(s, main, 0), { text })
  return reply
}

async function worksIn(s: Bench, session: string): Promise<RunSpec> {
  const its = await s.main({ sessionId: session, requestId: `own-${session}`, message: 'Its own work' })
  await s.report(its, [])
  return its
}

const goes = async (s: Bench, main: RunSpec) => {
  const rows = await roundsIn(s.platform.db, main.sessionId)
  const runs = (await Promise.all([...new Set(rows.map(({ talk }) => talk))].map(talk => turnsIn(s.platform.db, s.me, talk)))).flat()
  return runs.filter(({ state }) => state === 'queued' || state === 'running')
}

test('two servers that send the next round at one moment send one', async t => {
  await sideBySide(t, ['one round'], async (s, other, want) => {
    const { main, chat } = await scene(s)
    await firstRound(s, main, chat)
    const both = firstThen(other, async tx => (await roundsIn(tx, main.sessionId)).length === 2, () => reviewAt(other, main, chat, 'Text two'), () => reviewAt(s, main, chat, 'Text three'))
    await s.done(await copyIn(s, main, 1), { text: 'Agreed' })
    const [one, two] = await both
    assert.match(one, /It agrees, after 2 rounds/)
    assert.match(two, /has no answer yet/)
    const rows = await roundsIn(s.platform.db, main.sessionId)
    assert.deepEqual([rows.length, new Set(rows.map(({ review }) => review)).size], [2, 1])
    await s.done(main)
    await settle(s, other)
    await clear(s, main.sessionId)
    return want
  })
})

test('two servers that send the fifth round at one moment send one, and there is no sixth', async t => {
  await sideBySide(t, ['one fifth round'], async (s, other, want) => {
    const { main, chat } = await scene(s)
    await firstRound(s, main, chat)
    for (const nth of [1, 2, 3]) {
      const sent = reviewAt(s, main, chat, `Text ${nth + 1}`)
      await s.done(await copyIn(s, main, nth), { text: points(nth + 1) })
      assert.match(await sent, new RegExp(`Round ${nth + 1} of 5`))
    }
    const both = firstThen(other, async tx => (await roundsIn(tx, main.sessionId)).length === 5, () => reviewAt(other, main, chat, 'Text five'), () => reviewAt(s, main, chat, 'Text five, from the other one'))
    await s.done(await copyIn(s, main, 4), { text: points(5) })
    const [one, two] = await both
    assert.match(one, /Round 5 of 5[^]*that was the last round/)
    assert.match(two, /has no answer yet/)
    for (const server of [s, other]) assert.match(await reviewAt(server, main, chat, 'Text six'), /over without agreement/)
    assert.equal((await roundsIn(s.platform.db, main.sessionId)).length, 5)
    await s.done(main)
    await settle(s, other)
    await clear(s, main.sessionId)
    return want
  })
})

test('a stop in the chat that reviews against the next round: no round works after it, and the way is shut', async t => {
  await sideBySide(t, ['the round first', 'the stop first'], async (s, other, want) => {
    const { main, old, chat } = await scene(s)
    await firstRound(s, main, chat)
    const its = await worksIn(s, old)
    const stop = async () => { await s.runs.stop(s.me, its.id as RunId); await s.drain() }
    const [, text] = want === 'the round first'
      ? (await firstThen(other, async tx => (await roundsIn(tx, main.sessionId)).length === 2, () => reviewAt(other, main, chat, 'Text two'), stop)).toReversed()
      : await firstThen(s, async tx => (await reviewsOf({ platform: { db: tx } } as unknown as Bench, old)).some(({ stopped }) => stopped), stop, () => reviewAt(other, main, chat, 'Text two'))
    await settle(s, other)
    assert.match(String(text), want === 'the round first' ? /was stopped by the person/ : /The person stopped your talk/)
    assert.deepEqual(await goes(s, main), [])
    assert.deepEqual((await reviewsOf(s, old)).map(({ stopped }) => stopped), [true])
    assert.match(await reviewAt(other, main, chat, 'Text four'), /The person stopped your talk/)
    await s.report(its, [{ type: 'stopped' }])
    await s.done(main)
    await settle(s, other)
    assert.deepEqual(await wakesOf(s, main), [])
    await clear(s, main.sessionId)
    return want
  })
})

test('a stop in the chat that reviews against its answer: the chat that asked hears one of both, once', async t => {
  await sideBySide(t, ['the answer first', 'the stop first'], async (s, other, want) => {
    const { main, old, chat } = await scene(s)
    const sent = reviewAt(s, main, chat, 'Text one')
    const copy = await copyIn(s, main, 0)
    const its = await worksIn(s, old)
    const stop = async () => { await other.runs.stop(s.me, its.id as RunId); await other.platform.outbox.drain() }
    const isOver = async (tx: Queryable, state: string) => (await askRowOf(tx, copy.id as RunId)).state === state
    if (want === 'the answer first') await firstThen(s, tx => isOver(tx, 'done'), () => s.done(copy, { text: points(1) }), stop)
    else {
      await stop()
      await s.report(copy, [{ type: 'done', text: points(1) }])
    }
    const text = await sent
    await settle(s, other)
    assert.match(text, want === 'the answer first' ? /Point number 1/ : /was stopped by the person/)
    assert.match(await reviewAt(s, main, chat, 'Text two'), /The person stopped your talk/)
    await s.report(its, [{ type: 'stopped' }])
    await s.done(main)
    await settle(s, other)
    assert.deepEqual(await wakesOf(s, main), [])
    await clear(s, main.sessionId)
    return want
  })
})

test('the answer that ends a review against a further round: there is none', async t => {
  await sideBySide(t, ['the answer first', 'the round first'], async (s, other, want) => {
    const { main, chat } = await scene(s)
    await firstRound(s, main, chat)
    const sent = reviewAt(s, main, chat, 'Text two')
    const copy = await copyIn(s, main, 1)
    const more = () => reviewAt(other, main, chat, 'Text three')
    const last = () => s.done(copy, { text: points(1) })
    const text = want === 'the answer first'
      ? (await firstThen(s, async tx => (await askRowOf(tx, copy.id as RunId)).state === 'done', last, more))[1]
      : await more().then(async early => { await last(); return early })
    assert.match(text, want === 'the answer first' ? /over without agreement|has no answer yet/ : /has no answer yet/)
    assert.match(await sent, /over without agreement/)
    assert.match(await more(), /over without agreement/)
    assert.equal((await roundsIn(s.platform.db, main.sessionId)).length, 2)
    await s.done(main)
    await settle(s, other)
    await clear(s, main.sessionId)
    return want
  })
})

test('a stop in a chat that three chats talk with ends all three, on two servers at once and without a deadlock', async t => {
  await sideBySide(t, ['all three'], async (s, other, want) => {
    const { old, chat, main } = await scene(s)
    const mains = [main, ...await Promise.all([1, 2].map(i => asker(s, { sessionId: `main-review-${n}-${i}`, requestId: `review-${n}-${i}` })))]
    const seen = deadlocksIn(s, other)
    const sent = mains.map(one => reviewAt(s, one, chat, 'Text one'))
    for (const one of mains) await rowOf(s, one, 0)
    const its = await s.runs.start(s.me, { sessionId: old, requestId: `own-${old}`, message: 'Its own work', startedBy: s.me })
    assert.equal(its.state, 'queued')
    await s.runs.stop(s.me, its.id as RunId)
    await Promise.all([settle(s, other), s.runs.stop(s.me, main.id as RunId)])
    await settle(s, other)
    for (const text of await Promise.all(sent.slice(1))) assert.match(text, /was stopped by the person/)
    for (const one of mains) assert.deepEqual(await goes(s, one), [])
    assert.deepEqual(seen, [])
    await s.report(main, [{ type: 'stopped' }])
    for (const one of mains.slice(1)) await s.done(one)
    await settle(s, other)
    for (const one of mains) await clear(s, one.sessionId)
    return want
  })
})
