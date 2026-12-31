import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { SubagentsChat } from '../../../../shared/index.ts'
import { testSignIn } from '../identity/index.ts'
import type { RunSpec } from '../machines/index.ts'
import { MESSAGES_PER_REQUEST } from './limits.ts'
import { asker } from './testing/asks.ts'
import type { Bench } from './testing/bench.ts'
import { laptopFor, movesTo } from './testing/moving.ts'
import { give, isRefused, newsTurn, TASK, TO, working, workplace } from './testing/work.ts'

const HERE = 'ses-asks0000'

const sent = (s: Bench, main: RunSpec, n: number) => s.platform.db.query(
  `insert into subagents_asks (account_id, main_session, request_key, started_by, main_run, request_run, asked_session, talk, run_id, created_at)
   select $1, 'ses-earlier0', 'earlier-' || n, $1, $2, $2, 'ses-other000', 'ask-earlier', 'run-earlier-' || n, now() from generate_series(1, $3::int) n`, [s.me, main.id, n])

async function used(s: Bench, session: string, headers = s.person.headers) {
  const res = await s.app.request(`/api/subagents/chats/${session}`, { headers })
  if (res.status === 404) return null
  assert.equal(res.status, 200)
  const chat = await res.json() as SubagentsChat
  return 'messagesUsed' in chat ? chat.messagesUsed ?? null : null
}

test('a chat says that its request has used all messages, only from the last one on, and only to the person', async () => {
  const { s } = await workplace()
  const main = await asker(s, { sessionId: HERE })
  await sent(s, main, MESSAGES_PER_REQUEST - 1)
  await s.done(main)
  assert.equal(await used(s, HERE), null)
  await s.platform.db.query("update subagents_asks set request_key = 'again-' || request_key, run_id = 'again-' || run_id where account_id = $1 and main_run = $2", [s.me, main.id])
  await sent(s, main, 1)
  assert.deepEqual(await used(s, HERE), { run: main.id, messages: 20 })
  assert.equal(await used(s, HERE, (await testSignIn(s.app, s.platform)).headers), null)
})

test('the next message of the person starts a new count, and its agent can write again', async () => {
  const { s } = await workplace()
  const main = await asker(s, { sessionId: HERE })
  await sent(s, main, MESSAGES_PER_REQUEST)
  assert.match(await isRefused(s, main), /already sent 20 messages/)
  await s.done(main)
  assert.equal((await used(s, HERE))?.run, main.id)
  const next = await asker(s, { sessionId: HERE, message: 'Go on. You may send more messages to other chats.' })
  assert.equal(await used(s, HERE), null)
  await give(s, next)
})

test('it stays true after a move, and in the turn that Legan starts by itself', async () => {
  const { s, main } = await workplace()
  await sent(s, main, MESSAGES_PER_REQUEST - 1)
  await give(s, main)
  const its = await working(s)
  await s.done(main)
  assert.equal(await used(s, main.sessionId), null)
  await s.done(its)
  const woken = await newsTurn(s, main)
  assert.equal((await used(s, main.sessionId))?.run, woken.id)
  const moved = await movesTo(s, woken, await laptopFor(s))
  assert.equal((await used(s, main.sessionId))?.run, moved.id)
})

test('a chat that got its work from another chat counts with the request of that chat', async () => {
  const { s, main } = await workplace()
  await sent(s, main, MESSAGES_PER_REQUEST - 1)
  await give(s, main)
  const its = await working(s, TASK, TO)
  await s.done(its)
  assert.deepEqual(await used(s, TO), { run: its.id, messages: 20 })
})
