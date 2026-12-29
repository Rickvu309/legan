import assert from 'node:assert/strict'
import test from 'node:test'
import { repo } from './fixtures/repo.mjs'
import { check, scanSource } from './sql-safety.mjs'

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

test('catches unordered SELECT LIMIT in newly created untracked files before staging', t => {
  const files = repo({ 'server/src/safe.ts': 'export const ok = 1\n' })
  t.after(files.cleanup)
  assert.deepEqual(check({ root: files.root }), [])
  files.write('server/src/untracked.ts', 'export const q = (db: Db) => db.query("select id from items limit 20")\n')
  const hits = check({ root: files.root })
  assert.equal(hits.length, 1)
  assert.match(hits[0], /server\/src\/untracked\.ts:1.*sql-limit-order/)
})
