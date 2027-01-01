import assert from 'node:assert/strict'
import { cpSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { pathToFileURL } from 'node:url'
import { migrate } from '../../platform/index.ts'
import { testPlatform } from '../../platform/testing/index.ts'

test('the new column leaves the stored runs as they are', async t => {
  const platform = await testPlatform()
  t.after(() => platform.close())
  const { db } = platform
  const all = new URL('./migrations/', import.meta.url)
  const dir = mkdtempSync(join(tmpdir(), 'legan-runs-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  cpSync(all, dir, { recursive: true, filter: from => !from.endsWith('_instead_of.sql') })
  await migrate(db, [{ name: 'runs', migrations: pathToFileURL(`${dir}/`) }])
  const add = (from: number, to: number) => db.query(
    `insert into runs_runs (id, account_id, session_id, request_id, agent, message, prompt, inputs, folder, state, created_at, started_by)
     select 'run_' || i, 'acc_1', 'ses-1', 'req-' || i, 'claude', 'Count', 'Count', '[]', 'ses-1', 'done', now(), 'acc_1' from generate_series($1::int, $2::int) i`,
    [from, to],
  )
  const stored = async () => (await db.query("select pg_relation_filenode('runs_runs') as file, md5(string_agg(id || ctid::text || xmin::text, ',' order by id)) as rows from runs_runs")).rows
  await add(1, 500)
  const before = await stored()
  const applied = await migrate(db, [{ name: 'runs', migrations: all }])
  assert.deepEqual(applied, ['runs/042_instead_of.sql'])
  assert.deepEqual(await stored(), before)
  assert.deepEqual((await db.query("select data_type, is_nullable, column_default from information_schema.columns where table_schema = current_schema() and table_name = 'runs_runs' and column_name = 'instead_of'")).rows, [{ data_type: 'ARRAY', is_nullable: 'YES', column_default: null }])
  await add(501, 501)
  assert.deepEqual((await db.query('select count(*)::int as n from runs_runs where instead_of is null')).rows, [{ n: 501 }])
})
