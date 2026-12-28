import assert from 'node:assert/strict'
import { test } from 'node:test'
import { migrate, newId } from '../../platform/index.ts'
import { testPlatform } from '../../platform/testing/index.ts'
import { runs } from './index.ts'
import { runReader } from './reader.ts'

test('completed work keeps its reader in its workspace', async t => {
  const platform = await testPlatform()
  t.after(() => platform.close())
  await migrate(platform.db, [runs])
  const workspace = newId('acct')
  const person = newId('acct')
  await platform.db.tx(async tx => {
    for (const starter of [person, null]) {
      const run = newId('run')
      await tx.query(`insert into runs_runs (id,account_id,started_by,session_id,agent,message,prompt,inputs,folder,state,created_at,ended_at)
        values ($1,$2,$3,'session','codex','','','[]','work','done',now(),now())`, [run, workspace, starter])
      assert.deepEqual(await runReader(tx, workspace, run), { workspace, person: starter ?? workspace })
      assert.equal(await runReader(tx, person, run), null)
    }
  })
})
