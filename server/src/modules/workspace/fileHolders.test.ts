import assert from 'node:assert/strict'
import { test } from 'node:test'
import { newId, type AccountId } from '../../platform/index.ts'
import { testApp } from '../../platform/testing/index.ts'
import { identity, testSignIn } from '../identity/index.ts'
import { membersFor } from '../identity/testing/members.ts'
import { fileHoldersIn, HOLDERS_SQL } from './fileHolders.ts'
import { workspace } from './index.ts'
import { PLACE_FIELDS } from './recordAccess.ts'

const both = (isOpen: boolean) => [{ kind: 'feedback', id: 'f', isOpen }, { kind: 'testResult', id: 't', isOpen }]

test('customer feedback and test results hold their files, and are readable by the Owner of an open project', async t => {
  const { app, platform } = await testApp([identity, workspace])
  t.after(() => platform.close())
  const { db } = platform
  const people = identity.start(platform, () => { throw new Error('Unexpected dependency') })
  const { accountId: owner, headers } = await testSignIn(app, platform)
  assert.equal((await app.request('/api/auth/workspace', { method: 'POST', headers, body: JSON.stringify({ name: 'Studio' }) })).status, 201)
  const { accountId: member } = await testSignIn(app, platform)
  await db.query(`insert into workspace_records (account_id, collection, id, data, rev)
    values ($1, 'projects', 'p', '{"team":null}', 1)`, [owner])
  await db.query(`insert into workspace_records (account_id, collection, id, data, rev) values ($1, 'feedback', 'f', $2, 1), ($1, 'testResults', 't', $2, 1)`, [owner, JSON.stringify({ project: 'p', files: [{ fileId: 'file_7' }] })])
  const held = async (person: AccountId) => (await db.tx(tx => fileHoldersIn(tx, { workspace: owner, person }, people, ['file_7', 'file_8'])))
  const found = async (person: AccountId) => (await held(person)).get('file_7')?.toSorted((a, b) => a.kind.localeCompare(b.kind))
  assert.deepEqual(await found(owner), both(true))
  assert.deepEqual((await held(owner)).get('file_8'), [])
  const members = membersFor(db, owner)
  await members.allowSeveral()
  await members.join(member, 'Admin')
  assert.deepEqual([await found(owner), await found(member)], [both(true), both(false)])
})

test('who holds a file is found by the index of files', async t => {
  const { platform } = await testApp([identity, workspace])
  t.after(() => platform.close())
  const { db } = platform
  const account = newId('acct')
  await db.query(`insert into workspace_records (account_id, collection, id, data, rev)
    select $1, 'issues', 'i' || n, jsonb_build_object('title', 'Issue ' || n, 'files', jsonb_build_array(jsonb_build_object('fileId', 'file_' || n))), 1 from generate_series(1, 5000) n`, [account])
  await db.query('analyze workspace_records')
  const { rows } = await db.query<Record<string, string>>(`explain ${HOLDERS_SQL}`, [account, ['file_7'], PLACE_FIELDS])
  assert.match(rows.map(row => Object.values(row)[0]).join('\n'), /Index Scan on workspace_records_files/)
  assert.deepEqual((await db.query<{ id: string }>(HOLDERS_SQL, [account, ['file_7'], PLACE_FIELDS])).rows.map(({ id }) => id), ['i7'])
})
