import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdtempSync, copyFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { migrate } from '../../platform/index.ts'
import { testPlatform } from '../../platform/testing/index.ts'

test('connections keep earlier rows and accept writes from the previous release', async t => {
  const platform = await testPlatform()
  const db = platform.db
  t.after(() => platform.close())
  const folder = mkdtempSync(join(tmpdir(), 'legan-review-'))
  t.after(() => rmSync(folder, { recursive: true, force: true }))
  const grants = { name: 'grants', migrations: new URL('./migrations/', import.meta.url) }
  const mcp = { name: 'mcp', migrations: new URL('../mcp/migrations/', import.meta.url) }
  for (const name of ['001_grants.sql', '002_clients.sql']) copyFileSync(new URL(name, grants.migrations), join(folder, name))
  const previous = [{ name: 'grants', migrations: pathToFileURL(folder + '/') }]
  await migrate(db, previous)
  await db.query("insert into grants_clients(id,redirect_uris,created_at) select i::text,'{}',now() from generate_series(1,50000) i")
  await db.query("insert into grants_grants(id,account_id,person_id,client_id,agent,resource,level,created_at) select i::text,'studio','studio',i::text,'app','work','read',now() from generate_series(1,50000) i")
  await db.query("insert into grants_asks(ask_hash,client_id,agent,redirect_uri,resource,challenge,level,created_at,expires_at) select sha256(i::text::bytea),i::text,'app','return','work',sha256(i::text::bytea),'read',now(),now() from generate_series(1,50000) i")
  assert.equal((await migrate(db, [grants, mcp])).length, 5)
  assert.deepEqual(await migrate(db, previous), [])
  await db.query("insert into grants_clients(id,name,redirect_uris,source_hash,created_at) values ('next','app','{}',null,now())")
  assert.deepEqual((await db.query('select count(*)::int as n from grants_clients where range_hash is null')).rows, [{ n: 50001 }])
  for (const table of ['grants_grants', 'grants_asks']) assert.deepEqual((await db.query(`select count(*)::int as n from ${table}`)).rows, [{ n: 50000 }])
})
