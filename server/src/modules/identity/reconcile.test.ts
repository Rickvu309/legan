import assert from 'node:assert/strict'
import { readdir, readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { createApp, migrate } from '../../platform/index.ts'
import { testPlatform } from '../../platform/testing/index.ts'
import { identity, testSignIn } from './index.ts'

const sql = (file: string) => readFile(new URL(file, identity.migrations), 'utf8')

test('every workspace has one membership after the reader migration, which can run twice', async t => {
  const platform = await testPlatform()
  t.after(() => platform.close())
  const { db } = platform
  await migrate(db, [])
  const files = (await readdir(identity.migrations)).toSorted()
  const writer = files.findIndex(file => file.endsWith('_members.sql'))
  assert.ok(writer >= 0)
  for (const file of files.slice(0, writer + 1)) await db.query(await sql(file))
  const app = createApp([identity], platform)
  const service = identity.start(platform, () => { throw new Error() })
  const { accountId: earlier } = await testSignIn(app, platform)
  const { accountId: existing } = await testSignIn(app, platform)
  const { accountId: waiting } = await testSignIn(app, platform)
  await db.query(`insert into identity_workspaces (account_id,slug,name,created_at,updated_at)
    values ($1,'earlier','Earlier',now(),now()), ($2,'existing','Existing',now(),now())`, [earlier, existing])
  await db.query("insert into identity_members (account_id,person_id,role) values ($1,$1,'Admin')", [existing])
  const membership = (id: typeof earlier) => db.tx(tx => service.membershipIn(tx, { workspace: id, person: id }))
  const rows = async () => (await db.query('select account_id,person_id,role,xmin::text as revision from identity_members order by account_id')).rows
  const before = await rows()
  const owner = { role: 'Owner', sole: true, rightsRevision: '0', factory: true }
  const repair = files.slice(writer + 1).find(file => file.endsWith('_members_reconcile.sql'))
  assert.ok(repair)
  const reconcile = await sql(repair)
  assert.equal((await db.query(reconcile)).rowCount, 1)
  const reconciled = await rows()
  for (const file of files.slice(files.indexOf(repair) + 1)) await db.query(await sql(file))
  assert.deepEqual(await rows(), reconciled)
  assert.deepEqual(await membership(earlier), owner)
  assert.deepEqual(await membership(waiting), owner)
  const after = await rows()
  assert.deepEqual(after.filter(row => row['account_id'] !== earlier), before)
  assert.equal((await db.query(reconcile)).rowCount, 0)
  assert.deepEqual(await rows(), after)
})
