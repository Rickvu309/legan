import assert from 'node:assert/strict'
import test from 'node:test'
import { localScans } from '../clean-files.mjs'
import { check, scanSource } from './db-transactions.mjs'
import { repo } from './fixtures/repo.mjs'

test('flags Promise.all running queries concurrently on one transaction', () => {
  const src = `
    export async function readBoth(tx: Tx, ids: string[]) {
      return Promise.all(ids.map(id => tx.query('select * from t where id = $1', [id])))
    }
  `
  const out = scanSource('server/src/example.ts', src)
  assert.equal(out.length, 1)
  assert.match(out[0], /tx-concurrent/)
})

test('flags Promise.all passing tx to helper functions', () => {
  const src = `
    export async function run(db: Db, id: string) {
      return db.tx(async client => {
        return Promise.all([loadA(client, id), loadB(client, id)])
      })
    }
  `
  const out = scanSource('server/src/example.ts', src)
  assert.equal(out.length, 1)
  assert.match(out[0], /tx-concurrent/)
})

test('flags Promise.all passing tx inside an options object', () => {
  const src = `
    export async function readAll(records: Records, accountId: string, tx: Tx) {
      return Promise.all(['issues', 'documents'].map(c => records.list(accountId, c, { fields: [], tx })))
    }
  `
  const out = scanSource('server/src/example.ts', src)
  assert.equal(out.length, 1)
  assert.match(out[0], /tx-concurrent/)
})

test('allows sequential queries on tx and concurrent Promise.all without tx', () => {
  const src = `
    export async function run(db: Db, ids: string[]) {
      const external = await Promise.all(ids.map(id => fetchRemote(id)))
      return db.tx(async tx => {
        const out = []
        for (const id of ids) out.push(await tx.query('select 1 where id = $1', [id]))
        tx.afterCommit(() => { void db.query('select 2') })
        return { external, out }
      })
    }
  `
  assert.deepEqual(scanSource('server/src/example.ts', src), [])
})

test('flags db.query or pool.query called inside db.tx', () => {
  const src = `
    export async function run(db: Db) {
      return db.tx(async tx => {
        await tx.query('select 1')
        return db.query('select 2')
      })
    }
  `
  const out = scanSource('server/src/example.ts', src)
  assert.equal(out.length, 1)
  assert.match(out[0], /tx-outer-db/)
})

test('flags multi-row FOR UPDATE without ORDER BY and allows ordered or single-row locks', () => {
  const bad = `
    export async function lockMany(tx: Tx, ids: string[]) {
      await tx.query('select id from items where account_id = $1 and id = any($2) for update', ['a', ids])
    }
  `
  const good = `
    export async function lockSafe(tx: Tx, ids: string[]) {
      await tx.query('select id from items where account_id = $1 and id = any($2) order by seq for update', ['a', ids])
      await tx.query('select id from items where id = $1 for update', ['one'])
      await tx.query('select id from items where account_id = $1 limit 1 for update skip locked', ['a'])
    }
  `
  assert.match(scanSource('server/src/example.ts', bad)[0] ?? '', /for-update-order/)
  assert.deepEqual(scanSource('server/src/example.ts', good), [])
})

test('flags unguarded ROLLBACK in catch and allows try-guarded or .catch rollback', () => {
  const bad = `
    export async function run(client: PoolClient) {
      try { await client.query('BEGIN') } catch (e) { await client.query('ROLLBACK'); throw e }
    }
  `
  const good = `
    export async function run(client: PoolClient) {
      try { await client.query('BEGIN') } catch (e) { try { await client.query('ROLLBACK') } catch {} throw e }
    }
  `
  assert.match(scanSource('server/src/example.ts', bad)[0] ?? '', /rollback-guarded/)
  assert.deepEqual(scanSource('server/src/example.ts', good), [])
})

test('reuses local scan cache for unchanged files and catches edits in check()', t => {
  const files = repo({ 'server/src/clean.ts': 'export const ok = 1\n' })
  t.after(files.cleanup)
  const run = () => {
    const cache = localScans(files.root, { LEGAN_REUSE_SCANS: '1' })
    const out = check({ root: files.root, cache })
    cache.save()
    return out
  }
  assert.deepEqual(run(), [])
  assert.deepEqual(run(), [])
  files.write('server/src/clean.ts', 'export async function bad(db: Db) { return db.tx(async tx => db.query("select 1")) }\n')
  assert.match(run()[0] ?? '', /tx-outer-db/)
})
