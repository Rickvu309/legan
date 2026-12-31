import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { RunId } from '../../platform/index.ts'
import type { RunSpec } from '../machines/index.ts'
import { deleteTurn } from '../runs/testing/turns.ts'
import { MESSAGES_PER_REQUEST, PER_REQUEST } from './limits.ts'
import { asker, office, oldChat } from './testing/asks.ts'
import type { Bench } from './testing/bench.ts'
import { laptopFor, movesTo } from './testing/moving.ts'
import { give, isRefused, TASK, working, workplace } from './testing/work.ts'

const earlier = (s: Bench, main: RunSpec, n: number, isNext: boolean) => s.platform.db.query(
  `insert into subagents_starts (account_id, main_session, request_key, started_by, main_run, request_run, session_id, run_id, title, is_next, created_at, number)
   select $1, 'earlier', $4::boolean::text || n, $1, $2, $2, 'sub-' || n, $4::boolean::text || n, 'Part', $4::boolean, now(), n from generate_series(1, $3::int) n`, [s.me, main.id, n, isNext])

async function given(count: number) {
  const s = await office()
  const names = ['first000', 'second00', 'third000'].slice(0, count)
  for (const name of names) await oldChat(s, `ses-${name}`)
  const turns = [await asker(s, { sessionId: 'ses-first000' })]
  for (const name of names.slice(1)) {
    await give(s, turns.at(-1)!, TASK, `chat-${name}`)
    const its = await working(s, TASK, `ses-${name}`)
    await s.report(its, [])
    turns.push(its)
  }
  return { s, turns, laptop: await laptopFor(s) }
}

test('the count of messages goes on after a move, also after two', async () => {
  for (const times of [1, 2]) {
    const { s, main } = await workplace()
    await oldChat(s, 'ses-other000')
    await earlier(s, main, MESSAGES_PER_REQUEST - 1, true)
    const laptop = await laptopFor(s)
    let now = await movesTo(s, main, laptop)
    if (times === 2) now = await movesTo(s, now, s.desk, laptop)
    await give(s, now)
    assert.match(await isRefused(s, now, 'chat-other000', 'One more'), /already sent 20 messages/)
  }
})

test('the count of sub-agents goes on after a move, also after two', async () => {
  for (const times of [1, 2]) {
    const s = await office()
    const main = await asker(s)
    await earlier(s, main, PER_REQUEST - 1, false)
    const laptop = await laptopFor(s)
    let now = await movesTo(s, main, laptop)
    if (times === 2) now = await movesTo(s, now, s.desk, laptop)
    await s.started(now.id)
    assert.equal((await s.refused(now.id)).reason, 'too_many_for_request')
  }
})

test('no work goes back after a move of the chat that gave it', async () => {
  const { s, turns: [first], laptop } = await given(1)
  await oldChat(s, 'ses-second00')
  const moved = await movesTo(s, first!, laptop)
  await give(s, moved, TASK, 'chat-second00')
  const second = await working(s, TASK, 'ses-second00')
  await s.report(second, [])
  assert.match(await isRefused(s, second, 'chat-first000'), /comes from chat-first000/)
})

test('no work goes back after a move of the chat that got it, also through a third chat', async () => {
  const { s, turns, laptop } = await given(3)
  const third = await movesTo(s, turns[2]!, laptop)
  for (const chat of ['chat-first000', 'chat-second00']) assert.match(await isRefused(s, third, chat), /can’t give work back/)
  const again = await movesTo(s, third, s.desk, laptop)
  for (const chat of ['chat-first000', 'chat-second00']) assert.match(await isRefused(s, again, chat), /can’t give work back/)
})

test('a move whose first turn is gone keeps the count, and gives no work when nobody can tell where it came from', async () => {
  const { s, main } = await workplace()
  await earlier(s, main, PER_REQUEST, false)
  const now = await movesTo(s, main, await laptopFor(s))
  await deleteTurn(s.platform.db, main.id as RunId)
  assert.equal((await s.refused(now.id)).reason, 'too_many_for_request')
  assert.match(await isRefused(s, now), /can’t tell any more which chat this work came from/)
})

test('a move whose first turn is gone still knows the chat that gave the work', async () => {
  const { s, turns, laptop } = await given(2)
  const second = await movesTo(s, turns[1]!, laptop)
  await deleteTurn(s.platform.db, turns[1]!.id as RunId)
  assert.match(await isRefused(s, second, 'chat-first000'), /comes from chat-first000/)
})
