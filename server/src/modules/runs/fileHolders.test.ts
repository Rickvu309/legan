import assert from 'node:assert/strict'
import { test } from 'node:test'
import { migrate, newId, type Module } from '../../platform/index.ts'
import { NO_MIGRATIONS, testApp, testPlatform } from '../../platform/testing/index.ts'
import { files, type FilesHandle } from '../files/index.ts'
import { identity, testSignIn } from '../identity/index.ts'
import { membersFor } from '../identity/testing/members.ts'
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

  await db.query(`insert into runs_runs (id, account_id, session_id, agent, message, prompt, inputs, folder, state, created_at)
    select 'many' || n, $1, 's' || n, 'claude', 'Go', 'Go', jsonb_build_array(jsonb_build_object('fileId', 'file_' || n)), 'f', 'done', now() from generate_series(1, 5000) n`, [owner])
  await db.query('analyze runs_runs')
  const { rows } = await db.query<Record<string, string>>(`explain ${RUNS_SQL}`, [owner, ['file_7'], owner])
  assert.match(rows.map(row => Object.values(row)[0]).join('\n'), /Index Scan on runs_runs_files/)
})

test('a file that only a run made opens for the person who started it', async t => {
  let stored: FilesHandle | undefined
  const probe: Module = { name: 'probe', migrations: NO_MIGRATIONS, start: (_platform, use) => { stored = use(files); return {} } }
  const { app, platform } = await testApp([identity, workspace, files, machines, runs, probe])
  t.after(() => platform.close())
  const [{ accountId: owner, headers }, { accountId: member }, { accountId: colleague }] = [await testSignIn(app, platform), await testSignIn(app, platform), await testSignIn(app, platform)]
  assert.equal((await app.request('/api/auth/workspace', { method: 'POST', headers, body: JSON.stringify({ name: 'Studio' }) })).status, 201)
  const members = membersFor(platform.db, owner)
  await members.allowSeveral()
  for (const person of [member, colleague]) await members.join(person, 'Member')
  const { id: file } = await stored!.put(owner, { name: 'result.txt', body: Buffer.from('Whitby'), source: 'run' })
  const readers = async () => {
    const read = []
    for (const person of [owner, member, colleague]) if ((await platform.db.tx(tx => stored!.openIn(tx, { workspace: owner, person }, [file]))).has(file)) read.push(person)
    return read
  }
  assert.deepEqual(await readers(), [])
  await platform.db.query(`insert into runs_runs (id, account_id, session_id, agent, message, prompt, inputs, result_files, folder, state, created_at, started_by)
    values ('made', $1, 's', 'claude', 'Go', 'Go', '[]', $2, 'f', 'done', now(), $3)`, [owner, listed([file]), member])
  assert.deepEqual(await readers(), [member])
})
