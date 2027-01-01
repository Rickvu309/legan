import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import type { Queryable } from '../../platform/index.ts'
import { untilWaiting } from '../../platform/testing/index.ts'
import { bench } from './testing/bench.ts'

const wishAt = (q: Queryable, account: string, n: number) => q.query(
  `insert into subagents_wishes (id, account_id, person_id, main_session, asked_session, kind, message, main_run, request_run, agent, created_at, review) values ($2, $1, $1, 'main', $2, 'ask', 'What?', 'run_m', 'run_m', 'claude', now(), false)`,
  [account, `wish_${n}`],
)

test('the files of requests come to a filled table while an older server writes, and its rows have none', async () => {
  const { platform, me } = await bench()
  const { db } = platform
  await db.query('alter table subagents_wishes drop column files')
  for (let n = 0; n < 300; n++) await wishAt(db, me, n)
  const sql = await readFile(new URL('./migrations/019_files_of_wishes.sql', import.meta.url), 'utf8')
  const moves: Promise<unknown>[] = []
  await db.tx(async tx => {
    await wishAt(tx, me, 300)
    moves.push(db.tx(moving => moving.query(sql)))
    await untilWaiting(platform, 1)
    moves.push(wishAt(db, me, 301))
  })
  await Promise.all(moves)
  await wishAt(db, me, 302)
  const { rows } = await db.query("select count(*)::int as wishes from subagents_wishes where files = '[]'")
  assert.deepEqual(rows, [{ wishes: 303 }])
})
