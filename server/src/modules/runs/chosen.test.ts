import assert from 'node:assert/strict'
import { cpSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { pathToFileURL } from 'node:url'
import { migrate } from '../../platform/index.ts'
import { testPlatform } from '../../platform/testing/index.ts'

test('a run from before the migration has no document that it may change', async t => {
  const platform = await testPlatform()
  t.after(() => platform.close())
  const all = new URL('./migrations/', import.meta.url)
  const dir = mkdtempSync(join(tmpdir(), 'legan-runs-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  cpSync(all, dir, { recursive: true, filter: from => !from.endsWith('_chosen.sql') })
  await migrate(platform.db, [{ name: 'runs', migrations: pathToFileURL(`${dir}/`) }])
  await platform.db.query("insert into runs_runs (id, account_id, session_id, agent, message, prompt, inputs, folder, state, created_at, sources) values ('run_old', 'acc_1', 'ses-1', 'claude', 'Open at nine', 'Open at nine', '[]', 'ses-1', 'failed', now(), '[\"doc-rules\"]')")
  const applied = await migrate(platform.db, [{ name: 'runs', migrations: all }])
  assert.equal(applied.length, 1)
  assert.match(applied[0] ?? '', /^runs\/\d{3}_chosen\.sql$/)
  assert.deepEqual((await platform.db.query('select id, sources, chosen from runs_runs')).rows, [{ id: 'run_old', sources: ['doc-rules'], chosen: null }])
})
