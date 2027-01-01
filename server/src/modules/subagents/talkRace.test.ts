import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AgentSession } from '../../../../shared/index.ts'
import type { RunSpec } from '../machines/index.ts'
import { turnsIn } from '../runs/testing/turns.ts'
import { asker, asksOf, FORKS, oldChat, send } from './testing/asks.ts'
import type { Bench } from './testing/bench.ts'
import { points } from './testing/reviews.ts'
import { clear, deadlocksIn, firstThen, holdsIt, settle, sideBySide, type Other } from './testing/sideBySide.ts'
import { pageOf } from './testing/talks.ts'

let n = 0

async function scene(s: Bench, askers = 1) {
  await s.poll(s.desk, { agents: FORKS })
  const id = String(++n).padStart(5, '0')
  const asked = `ses-tlk${id}`
  await oldChat(s, asked)
  const mains: RunSpec[] = []
  for (let i = 0; i < askers; i++) mains.push(await asker(s, { sessionId: `talk-${id}-${i}`, requestId: `talk-${id}-${i}` }))
  return { asked, mains, chat: s.runs.search.nameOf(asked) }
}

async function until<T>(read: () => Promise<T | null | undefined | false>): Promise<T> {
  for (let i = 0; i < 400; i++) {
    const found = await read()
    if (found) return found
    await new Promise(resolve => setTimeout(resolve, 10))
  }
  throw new Error('It never came.')
}

const asks = (on: Pick<Other, 'app'>, s: Bench, main: RunSpec, chat: string, kind: string, message: string) => send({ ...s, app: on.app, call: (path, token, body) => on.app.request(path, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify(body) }) }, main, 'message_chat', { messages: [{ chat, message, kind }] }).told()
const signs = async (s: Bench, chat: string) => ((await s.records.get(s.me, 'agentSessions', chat))?.data as AgentSession | undefined)?.talks ?? []
const copies = async (s: Bench, main: RunSpec, count: number) => until(async () => {
  const rows = await asksOf(s, main)
  return rows.length >= count && rows
})

test('two chats that talk with one chat at one moment are both in its sign', async t => {
  await sideBySide(t, ['both'], async (s, other, want) => {
    const deadlocks = deadlocksIn(s, other)
    const { asked, mains: [one, two], chat } = await scene(s, 2)
    const own = await s.main({ sessionId: asked, requestId: `own-${asked}`, message: 'Its own work' })
    await s.report(own, [])
    const told = [asks(s, s, one!, chat, 'work', 'One'), asks(other, s, two!, chat, 'work', 'Two')]
    await Promise.all(told)
    await settle(s, other)
    const found = await signs(s, asked)
    assert.equal(found.length, 2)
    assert.deepEqual([...await signs(s, one!.sessionId), ...await signs(s, two!.sessionId)].toSorted((a, b) => a.id.localeCompare(b.id)), found.toSorted((a, b) => a.id.localeCompare(b.id)))
    assert.deepEqual(deadlocks, [])
    const page = pageOf(s)
    const stops = await Promise.all(found.map(({ id }, i) => page.stop(asked, id, { on: [s, other][i]! })))
    assert.deepEqual([stops, deadlocks], [[1, 1], []])
    for (const run of [one!, two!, own]) await s.done(run)
    await settle(s, other)
    for (const session of [asked, one!.sessionId, two!.sessionId]) await clear(s, session)
    await settle(s, other)
    return want
  })
})

test('Stop on the talk against the next round: no round works after it, and two presses stop it once', async t => {
  await sideBySide(t, ['the round first', 'the stop first'], async (s, other, want) => {
    const { asked, mains: [main], chat } = await scene(s)
    const first = asks(s, s, main!, chat, 'review', 'Text one')
    const [row] = await copies(s, main!, 1)
    await s.done(await s.works(row!.run), { text: points(1) })
    await first
    const page = pageOf(s)
    const { id } = await page.talk(asked)
    const next = () => asks(s, s, main!, chat, 'review', 'Text two')
    const stop = () => page.stop(asked, id, { on: other })
    if (want === 'the stop first') {
      const [stopped, said] = await firstThen(other, holdsIt(s, main!.sessionId), stop, next)
      assert.equal(stopped, 1)
      assert.match(said.text, /The person stopped your talk/)
      assert.equal((await asksOf(s, main!)).length, 1)
    } else {
      const both = next()
      await copies(s, main!, 2)
      assert.deepEqual((await Promise.all([stop(), page.stop(main!.sessionId, id)])).toSorted(), [0, 1])
      assert.match((await both).text, /stopped/)
    }
    await settle(s, other)
    assert.equal((await page.talk(asked)).state, 'stopped')
    const talk = await s.platform.db.query<{ talk: string }>('select distinct talk from subagents_asks where main_session = $1', [main!.sessionId])
    assert.deepEqual((await turnsIn(s.platform.db, s.me, talk.rows[0]!.talk)).filter(({ state }) => state === 'queued' || state === 'running'), [])
    await s.done(main!)
    await clear(s, main!.sessionId)
    await settle(s, other)
    return want
  })
})
