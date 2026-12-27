import assert from 'node:assert/strict'
import test from 'node:test'
import { scanSource } from './sql-safety.mjs'

test('flags multi-row SELECT LIMIT without ORDER BY', () => {
  const bad = 'export const q = (db: Db) => db.query(`select id from items where account_id = $1 limit $2`, [a, 50])'
  const hits = scanSource('server/src/example.ts', bad)
  assert.equal(hits.length, 1)
  assert.match(hits[0], /sql-limit-order/)
})

test('allows ordered SELECT LIMIT, LIMIT 1, and batched DELETE LIMIT', () => {
  const good = `
    export const a = (db: Db) => db.query(\`select id from items where account_id = $1 order by created_at desc, id desc limit $2\`, [a, 50])
    export const b = (db: Db) => db.query(\`select id from items where account_id = $1 limit 1\`, [a])
    export const c = (db: Db) => db.query(\`delete from old where id in (select id from old where expired < $1 limit 500)\`, [now])
  `
  assert.deepEqual(scanSource('server/src/example.ts', good), [])
})
