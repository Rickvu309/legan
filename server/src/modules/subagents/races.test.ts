import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { RunId, Tx } from '../../platform/index.ts'
import type { RunSpec } from '../machines/index.ts'
import { AT_ONCE, PER_REQUEST } from './limits.ts'
import type { StartAnswer } from './start.ts'
import { firstThen } from './testing/sideBySide.ts'
import { bench, open, type Bench } from './testing/bench.ts'

const ROUNDS = 20
const reasonOf = (answer: StartAnswer) => (answer.ok ? 'started' : answer.reason)
const clear = async (s: Bench) => { for (const id of await s.going()) await s.runs.stop(s.me, id) }
const end = async (s: Bench, main: RunSpec) => { await s.runs.stop(s.me, main.id); await s.report(main, [{ type: 'stopped' }]) }
const twoServers = async (s: Bench) => {
  const other = await open({ database: s.platform.database })
  return { servers: [s, other] as const, start: [s.start, (run: string, more = {}) => other.subagents.start(s.me, { run: run as RunId, key: `other-${Math.random()}`, title: 'Part', task: 'Read it', ...more })] as const, close: () => other.platform.close() }
}

for (const { name, limit, reason } of [{ name: 'three at once', limit: AT_ONCE, reason: 'too_many_now' }, { name: 'ten for one request', limit: PER_REQUEST, reason: 'too_many_for_request' }]) test(`two starts at one moment on two servers never pass the limit of ${name}`, async t => {
  const s = await bench()
  const two = await twoServers(s)
  t.after(two.close)
  for (let round = 0; round < ROUNDS; round++) {
    const main = await s.main()
    if (limit === PER_REQUEST) await s.platform.db.query(
      `insert into subagents_starts (account_id, main_session, request_key, started_by, main_run, request_run, session_id, run_id, title, is_next, created_at, number)
       select $1, 'earlier', $2 || n, $1, $2, $2, 'sub-' || n, $2 || n, 'Part', false, now(), n from generate_series(1, $3::int) n`, [s.me, main.id, limit - 1])
    else for (let i = 1; i < limit; i++) await s.started(main.id)
    const [first, second] = round % 2 ? [0, 1] as const : [1, 0] as const
    const isWritten = async (tx: Tx) => (await tx.query('select 1 from subagents_starts where main_run = $1', [main.id])).rows.length === limit
    const answers = await firstThen(two.servers[first], isWritten, () => two.start[first](main.id), () => two.start[second](main.id))
    assert.deepEqual(answers.map(reasonOf), ['started', reason])
    assert.equal((await s.platform.db.query('select 1 from subagents_starts where main_run = $1', [main.id])).rows.length, limit)
    await clear(s)
    await end(s, main)
  }
})

test('two starts at one moment on two servers get two numbers, and the next one goes on after them', async t => {
  const s = await bench()
  const two = await twoServers(s)
  t.after(two.close)
  const main = await s.main()
  const seen: number[] = []
  while (seen.length < PER_REQUEST) {
    const answers = await Promise.all(two.start.map(start => start(main.id)))
    seen.push(...answers.map(answer => (answer.ok ? answer.subagent.number : 0)).toSorted((a, b) => a - b))
    await clear(s)
  }
  assert.deepEqual(seen, Array.from({ length: PER_REQUEST }, (_, i) => i + 1))
})

test('two starts with one key at one moment on two servers are one sub-agent', async t => {
  const s = await bench()
  const two = await twoServers(s)
  t.after(two.close)
  const main = await s.main()
  for (let round = 0; round < ROUNDS; round++) {
    const answers = await Promise.all(two.start.map(start => start(main.id, { key: `same-${round}` })))
    if (round < PER_REQUEST) assert.ok(answers.every(answer => answer.ok))
    if (round < PER_REQUEST) assert.deepEqual(answers.map(answer => answer.ok && answer.isNew).toSorted(), [false, true])
    const [one, other] = answers.map(answer => (answer.ok ? { ...answer, isNew: null } : answer))
    assert.deepEqual(one, other)
    await clear(s)
  }
})
