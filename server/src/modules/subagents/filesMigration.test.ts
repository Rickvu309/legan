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

test('the files of questions come to a filled table while an older server writes, and its rows have none', async () => {
  const { platform, me } = await bench()
  const { db } = platform
  await db.query('alter table subagents_asks drop column files')
  for (let n = 0; n < 300; n++) await askAt(db, me, n)
  const sql = await readFile(new URL('./migrations/018_files.sql', import.meta.url), 'utf8')
  const moves: Promise<unknown>[] = []
  await db.tx(async tx => {
    await askAt(tx, me, 300)
    moves.push(db.tx(moving => moving.query(sql)))
    await untilWaiting(platform, 1)
    moves.push(askAt(db, me, 301))
  })
  await Promise.all(moves)
  await askAt(db, me, 302)
  const { rows } = await db.query("select count(*)::int as asks from subagents_asks where files = '[]'")
  assert.deepEqual(rows, [{ asks: 303 }])
})
