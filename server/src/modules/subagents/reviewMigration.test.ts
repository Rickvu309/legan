import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import type { Queryable } from '../../platform/index.ts'
import { untilWaiting } from '../../platform/testing/index.ts'
import { bench } from './testing/bench.ts'

const askAt = (q: Queryable, account: string, n: number) => q.query(
  `insert into subagents_asks (account_id, main_session, request_key, started_by, main_run, request_run, asked_session, talk, run_id, created_at) values ($1, 'main', $2, $1, 'run_m', 'run_m', 'asked', 'ask-a', $3, now())`,
  [account, `key-${n}`, `run_ask${n}`],
)
const wishAt = (q: Queryable, account: string, n: number) => q.query(
  `insert into subagents_wishes (id, account_id, person_id, main_session, asked_session, kind, message, main_run, request_run, agent, created_at) values ($2, $1, $1, 'main', $2, 'ask', 'Hello', 'run_m', 'run_m', 'claude', now())`,
  [account, `wish_${n}`],
)

test('the tables of reviews come to filled tables while an older server writes, and its rows are no reviews', async () => {
  const { platform, me } = await bench()
  const { db } = platform
  await db.query('drop table subagents_reviews')
  await db.query('alter table subagents_asks drop column review')
  await db.query('alter table subagents_wishes drop column review')
  for (let n = 0; n < 300; n++) await Promise.all([askAt(db, me, n), wishAt(db, me, n)])
  const sql = await readFile(new URL('./migrations/012_reviews.sql', import.meta.url), 'utf8')
  const moves: Promise<unknown>[] = []
  await db.tx(async tx => {
    await askAt(tx, me, 300)
    await wishAt(tx, me, 300)
    moves.push(db.tx(moving => moving.query(sql)))
    await untilWaiting(platform, 1)
    moves.push(askAt(db, me, 301), wishAt(db, me, 301))
  })
  await Promise.all(moves)
  await Promise.all([askAt(db, me, 302), wishAt(db, me, 302)])
  const { rows } = await db.query('select (select count(*)::int from subagents_asks where review is null) as asks, (select count(*)::int from subagents_wishes where review is false) as wishes, (select count(*)::int from subagents_reviews) as reviews')
  assert.deepEqual(rows, [{ asks: 303, wishes: 303, reviews: 0 }])
})
