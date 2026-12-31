import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { newId, type Queryable } from '../../platform/index.ts'
import { testApp } from '../../platform/testing/index.ts'
import { identity } from '../identity/index.ts'
import { workspace } from './index.ts'
import { readLastChanges } from './read.ts'

const FACTORY = ['requirements', 'blueprints', 'workOrders', 'workAttempts', 'workReviews', 'workDeliveries', 'agentSessions']

test('I1 the index: time to build, a write at the same time, size, and the plan for 5,000 ids', { timeout: 900_000 }, async t => {
  const { platform } = await testApp([identity, workspace])
  t.after(() => platform.close())
  const { db } = platform
  const told: string[] = []
  const [account, other] = [newId('acct'), newId('acct')]
  await db.query('drop index workspace_changes_factory')
  const fill = async (who: string, collections: readonly string[], ids: number, rounds: number) => {
    for (let round = 1; round <= rounds; round++) await db.query(`insert into workspace_changes (account_id, collection, id, op, rev, data, origin, mutation_id, created_at)
      select $1, one, 'r' || n, 'put', $3::int, jsonb_build_object('title', 'Record ' || n, 'body', (select string_agg(md5(n::text || k::text || $3::int), ' ') from generate_series(1, 30) k)), 'browser', one || n || '-' || $3::int, now() from unnest($2::text[]) one, generate_series(1, $4::int) n`, [who, collections, round, ids])
  }
  await fill(account, FACTORY, 5_000, 6)
  await fill(other, ['issues', 'documents', 'projects', 'activity'], 10_000, 6)
  await db.query('analyze workspace_changes')
  const { rows: [size] } = await db.query<{ n: string; size: string }>("select count(*) as n, pg_size_pretty(pg_table_size('workspace_changes')) as size from workspace_changes")
  told.push(`rows ${size!.n} in ${size!.size}`)
  const ids = Array.from({ length: 5_000 }, (_, n) => `r${n + 1}`)
  const look = async (name: string, collection: string) => {
    const start = performance.now()
    assert.equal((await readLastChanges(db, account, collection, ids)).size, 5_000)
    told.push(`${name} ${collection} ${Math.round(performance.now() - start)} ms`)
  }
  await look('without', 'workOrders')
  const sql = await readFile(new URL('./migrations/010_factory_changes.sql', import.meta.url), 'utf8')
  let [slowest, writes] = [0, 0]
  const built = new AbortController()
  const writing = async (from: number) => {
    for (let n = 0; !built.signal.aborted; n++) {
      const start = performance.now()
      await db.query("insert into workspace_changes (account_id, collection, id, op, rev, data, origin, mutation_id, created_at) values ($1, 'workOrders', 'r1', 'put', 9, '{}', 'browser', $2, now())", [account, `while-${from}-${n}`])
      slowest = Math.max(slowest, performance.now() - start)
      writes += 1
    }
  }
  const writers = [1, 2, 3].map(from => writing(from))
  const start = performance.now()
  await db.tx(async tx => {
    await tx.query("select set_config('lock_timeout', '5000ms', true)")
    await tx.query(sql)
  })
  told.push(`build ${Math.round(performance.now() - start)} ms`)
  await new Promise(done => setTimeout(done, 200))
  built.abort()
  await Promise.all(writers)
  told.push(`writes meanwhile ${writes}, slowest ${Math.round(slowest)} ms`)
  await look('before analyze', 'workOrders')
  await db.query('analyze workspace_changes')
  for (const collection of FACTORY) await look('with', collection)
  const plans: string[] = []
  const explained = { query: async (text: string, given: unknown[]) => {
    const { rows } = await db.query<Record<string, string>>(`explain (analyze, buffers) ${text}`, given)
    plans.push(rows.map(row => Object.values(row)[0]).filter(line => /Index|Seq|Sort|Execution|Buffers/.test(String(line))).map(line => String(line).trim().slice(0, 130)).join(' / '))
    return { rows: [] }
  } } as unknown as Queryable
  await readLastChanges(explained, account, 'workOrders', ids)
  told.push(plans.join())
  const { rows: [index] } = await db.query<{ size: string }>("select pg_size_pretty(pg_relation_size('workspace_changes_factory')) as size")
  told.push(`index ${index!.size}`)
  assert.fail(told.join(' ;; '))
})
