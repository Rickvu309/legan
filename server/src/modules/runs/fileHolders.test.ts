import assert from 'node:assert/strict'
import { test } from 'node:test'
import { migrate, newId } from '../../platform/index.ts'
import { testPlatform } from '../../platform/testing/index.ts'
import { files } from '../files/index.ts'
import { identity } from '../identity/index.ts'
import { machines } from '../machines/index.ts'
import { workspace } from '../workspace/index.ts'
import { runsHolding, RUNS_SQL } from './fileHolders.ts'
import { runs } from './index.ts'

const listed = (ids: readonly string[]) => JSON.stringify(ids.map(fileId => ({ fileId, path: fileId })))
const holder = (id: string, isOpen: boolean) => ({ kind: 'run', id, isOpen })

test('a run holds what it was given and what it made, for the person who started it', async t => {
  const platform = await testPlatform()
  t.after(() => platform.close())
  const { db } = platform
  await migrate(db, [identity, workspace, files, machines, runs])
  const [owner, member, elsewhere] = [newId('acct'), newId('acct'), newId('acct')]
  const run = (id: string, account: string, startedBy: string | null, inputs: readonly string[], results: readonly string[] = []) =>
    db.query(`insert into runs_runs (id, account_id, session_id, agent, message, prompt, inputs, result_files, folder, state, created_at, started_by)
      values ($1, $2, $1, 'claude', 'Go', 'Go', $3, $4, 'f', 'done', now(), $5)`, [id, account, listed(inputs), listed(results), startedBy])
  await run('one', owner, member, ['given', 'given'], ['made'])
  await run('two', owner, null, ['given'])
  await run('three', elsewhere, member, ['given'])
  const held = async (person: typeof owner) => Object.fromEntries([...await db.tx(tx => runsHolding(tx, { workspace: owner, person }, ['given', 'made', 'other']))].map(([file, holders]) => [file, holders.toSorted((a, b) => a.id.localeCompare(b.id))]))
  assert.deepEqual(await held(member), { given: [holder('one', true), holder('two', false)], made: [holder('one', true)], other: [] })
  assert.deepEqual(await held(owner), { given: [holder('one', false), holder('two', true)], made: [holder('one', false)], other: [] })

  await run('build', owner, member, [], ['result'])
  await db.query(`update runs_runs set work = '{}' where id = 'build'`)
  for (const [id, file] of [['one', 'saved'], ['build', 'patch'], ['build', 'result'], ['three', 'patch']]) await db.query('insert into runs_artifacts (run_id, path, sha256, file_id, created_at) values ($1, $2, $2, $2, now())', [id, file])
  const made = async (person: typeof owner, mayRead: boolean) => {
    const asked: string[] = []
    const found = await db.tx(tx => runsHolding(tx, { workspace: owner, person }, ['saved', 'patch', 'result'], async id => { asked.push(id); return mayRead }))
    return [Object.fromEntries(found), [...new Set(asked)]]
  }
  for (const mayRead of [true, false]) assert.deepEqual(await made(member, mayRead), [{ saved: [holder('one', true)], patch: [holder('build', mayRead)], result: [holder('build', mayRead)] }, ['build']])
  assert.deepEqual(await made(owner, true), [{ saved: [], patch: [], result: [holder('build', false)] }, []])

  await db.query(`insert into runs_runs (id, account_id, session_id, agent, message, prompt, inputs, folder, state, created_at)
    select 'many' || n, $1, 's' || n, 'claude', 'Go', 'Go', jsonb_build_array(jsonb_build_object('fileId', 'file_' || n)), 'f', 'done', now() from generate_series(1, 5000) n`, [owner])
  await db.query('analyze runs_runs')
  const { rows } = await db.query<Record<string, string>>(`explain ${RUNS_SQL}`, [owner, ['file_7'], owner])
  assert.match(rows.map(row => Object.values(row)[0]).join('\n'), /Index Scan on runs_runs_files/)
})
