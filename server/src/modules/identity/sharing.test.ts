import assert from 'node:assert/strict'
import { readdir, readFile } from 'node:fs/promises'
import { test, type TestContext } from 'node:test'
import { migrate, type Queryable } from '../../platform/index.ts'
import { testApp, testPlatform } from '../../platform/testing/index.ts'
import { identity, testSignIn } from './index.ts'
import { membersFor } from './testing/members.ts'

const sql = (file: string) => readFile(new URL(file, identity.migrations), 'utf8')

async function studio(t: TestContext) {
  const { app, platform } = await testApp([identity])
  t.after(() => platform.close())
  const { db } = platform
  const service = identity.start(platform, () => { throw new Error('Unexpected dependency') })
  const { accountId: workspace, headers } = await testSignIn(app, platform)
  const { accountId: person } = await testSignIn(app, platform)
  assert.equal((await app.request('/api/auth/workspace', { method: 'POST', headers, body: JSON.stringify({ name: 'Studio' }) })).status, 201)
  const members = membersFor(db, workspace)
  const mark = async (q: Queryable = db) => (await q.query<{ stamp: string | null }>('select shared_at::text as stamp from identity_workspaces where account_id = $1', [workspace])).rows[0]?.stamp
  const owner = { workspace, person: workspace }
  const alone = () => db.tx(async tx => (await service.membershipIn(tx, owner))?.sole)
  return { db, mark, members, service, owner, workspace, person, alone }
}

test('the first sharing belongs to the transaction that adds the person', async t => {
  const { db, mark, members, workspace, person, alone } = await studio(t)
  assert.equal(await alone(), true)
  await assert.rejects(members.join(person, 'Member'), { constraint: 'identity_members_one_per_workspace' })
  await members.allowSeveral()
  await assert.rejects(db.tx(async tx => {
    await members.join(person, 'Member', tx)
    assert.ok(await mark(tx))
    throw new Error('cancel join')
  }), /cancel join/)
  assert.equal(await mark(), null)
  assert.equal(await alone(), true)
  await members.join(person, 'Member')
  const first = await mark()
  assert.ok(first)
  await members.leave(person)
  assert.equal(await alone(), false)
  await members.join(person, 'Admin')
  await db.query('delete from identity_accounts where id = $1', [person])
  assert.equal(await mark(), first)
  assert.equal(await alone(), false)
  await members.setRole(workspace, 'Admin')
  await members.setRole(workspace, 'Owner')
  assert.equal(await mark(), first)
})

test('changing the person or workspace of a membership records the first sharing there', async t => {
  const { db, mark, workspace, person, alone } = await studio(t)
  await db.query('update identity_members set person_id = $2 where account_id = $1', [workspace, person])
  assert.ok(await mark())
  await db.query('update identity_members set person_id = account_id where account_id = $1', [workspace])
  assert.equal(await alone(), false)
  await db.query("insert into identity_workspaces (account_id,slug,name,created_at,updated_at) values ($1,'second','Second',now(),now())", [person])
  await db.query('update identity_members set account_id = $2 where account_id = $1', [workspace, person])
  assert.equal((await db.query('select account_id from identity_workspaces where shared_at is not null')).rowCount, 2)
})

test('only the owner on their own in a workspace never shared is sole', async t => {
  const { db, members, service, owner, workspace, person, alone } = await studio(t)
  await members.setRole(workspace, 'Admin')
  assert.equal(await alone(), false)
  await db.tx(async tx => {
    await tx.query('create temporary table identity_members (like identity_members including defaults) on commit drop')
    await members.join(person, 'Owner', tx)
    assert.equal((await service.membershipIn(tx, { workspace, person }))?.sole, false)
    await members.join(workspace, 'Owner', tx)
    assert.equal((await service.membershipIn(tx, owner))?.sole, false)
  })
})

test('the migration checks the expected workspace count before marking existing shares', async t => {
  const platform = await testPlatform()
  t.after(() => platform.close())
  const { db } = platform
  await migrate(db, [])
  const files = (await readdir(identity.migrations)).toSorted()
  const migration = files.find(file => file.endsWith('_shared_at.sql'))
  assert.ok(migration)
  for (const file of files.slice(0, files.indexOf(migration))) await db.query(await sql(file))
  await db.query("insert into identity_accounts (id,email,created_at) values ('first','first@example.invalid',now()),('second','second@example.invalid',now())")
  await db.query("insert into identity_workspaces (account_id,slug,name,created_at,updated_at) select id,id,id,now(),now() from identity_accounts")
  await db.query("insert into identity_members (account_id,person_id,role) values ('first','first','Owner'),('second','first','Member')")
  const statement = await sql(migration)
  const apply = (expected: number) => db.tx(tx => tx.query(statement.replace(/expected constant bigint := \d+/, `expected constant bigint := ${expected}`)))
  await assert.rejects(apply(0), /expected 0 shared workspaces, found 1/)
  await apply(1)
  assert.deepEqual((await db.query('select account_id from identity_workspaces where shared_at is not null')).rows, [{ account_id: 'second' }])
})
