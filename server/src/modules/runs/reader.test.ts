import assert from 'node:assert/strict'
import { test } from 'node:test'
import { migrate, newId } from '../../platform/index.ts'
import { testPlatform } from '../../platform/testing/index.ts'
import { runs } from './index.ts'
import { filesBehind, runReader } from './reader.ts'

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

test('the files behind a run are those of its chat up to it, without the runs left out and without documents', async t => {
  const platform = await testPlatform()
  t.after(() => platform.close())
  const { db } = platform
  await migrate(db, [runs])
  const [workspace, elsewhere] = [newId('acct'), newId('acct')]
  const run = async (inputs: readonly object[], { account = workspace, session = 'chat', without = [] as readonly string[] } = {}) => {
    const id = newId('run')
    await db.query(`insert into runs_runs (id,account_id,session_id,agent,message,prompt,inputs,without,folder,state,created_at,ended_at)
      values ($1,$2,$3,'codex','','',$4,$5,'work','done',now(),now())`, [id, account, session, JSON.stringify(inputs), without])
    return id
  }
  await run([{ fileId: 'first' }, { fileId: 'text', document: 'page' }])
  await run([{ fileId: 'another chat' }], { session: 'other' })
  await run([{ fileId: 'another workspace' }], { account: elsewhere })
  const leftOut = await run([{ fileId: 'left out' }])
  const asked = await run([{ fileId: 'own' }, { fileId: 'first' }], { without: [leftOut] })
  await run([{ fileId: 'later' }])
  const behind = async (account: typeof workspace) => (await filesBehind(db, account, asked)).toSorted()
  assert.deepEqual([await behind(workspace), await behind(elsewhere)], [['first', 'own'], []])
})
