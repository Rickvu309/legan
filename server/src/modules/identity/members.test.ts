import assert from 'node:assert/strict'
import { readdir, readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { randomUUID } from 'node:crypto'
import { createApp, migrate, newId } from '../../platform/index.ts'
import { testApp, testPlatform } from '../../platform/testing/index.ts'
import { identity, testSignIn } from './index.ts'

const member = (id: string) => ({ account_id: id, person_id: id, role: 'Owner' })

test('the migration records one owner for each existing workspace, and erasing the account removes it', async t => {
  const platform = await testPlatform()
  t.after(() => platform.close())
  const { db } = platform
  await migrate(db, [])
  const migrations = identity.migrations
  const files = (await readdir(migrations)).toSorted()
  const members = files.find(file => file.endsWith('_members.sql'))
  assert.ok(members)
  for (const file of files.slice(0, files.indexOf(members))) await db.query(await readFile(new URL(file, migrations), 'utf8'))
  const app = createApp([identity], platform)
  const account = async (slug: string) => {
    const { accountId } = await testSignIn(app, platform)
    await db.query('insert into identity_workspaces (account_id,slug,name,created_at,updated_at) values ($1,$2,$2,now(),now())', [accountId, slug])
    return accountId
  }
  const owner = await account('studio')
  const erased = await account('former')
  const leaving = await account('leaving')
  const { accountId: waiting } = await testSignIn(app, platform)
  await db.query('delete from identity_accounts where id = $1', [erased])
  const handle = identity.start(platform, () => { throw new Error('Unexpected dependency') })
  assert.ok(handle.erase?.close)
  await handle.erase.close(leaving, () => {})
  const before = async () => (await db.query('select a.*, row_to_json(w) as workspace from identity_accounts a left join identity_workspaces w on w.account_id = a.id order by a.id')).rows
  const rows = await before()
  await db.query(await readFile(new URL(members, migrations), 'utf8'))
  assert.deepEqual(await before(), rows)
  const owners = async () => (await db.query('select account_id, person_id, role from identity_members order by account_id')).rows
  assert.deepEqual(await owners(), [owner, leaving].toSorted().map(member))
  await assert.rejects(db.query("insert into identity_members (account_id, person_id, role) values ($1,$2,'Member')", [owner, waiting]), { code: '23505' })
  await db.query('delete from identity_accounts where id = $1', [leaving])
  assert.deepEqual(await owners(), [member(owner)])
})

test('creating a workspace records its owner once', async t => {
  const { app, platform } = await testApp([identity])
  t.after(() => platform.close())
  const { accountId, headers } = await testSignIn(app, platform)
  for (const status of [201, 200]) {
    const response = await app.request('/api/auth/workspace', { method: 'POST', headers, body: JSON.stringify({ name: 'Studio' }) })
    assert.equal(response.status, status)
  }
  assert.deepEqual((await platform.db.query('select account_id, person_id, role from identity_members')).rows, [{ account_id: accountId, person_id: accountId, role: 'Owner' }])
})

test('membership follows the workspace and the signed-in person in one transaction', async t => {
  const { app, platform } = await testApp([identity])
  t.after(() => platform.close())
  const handle = identity.start(platform, () => { throw new Error('Unexpected dependency') })
  const { accountId: workspace, headers } = await testSignIn(app, platform)
  const { accountId: person } = await testSignIn(app, platform)
  const unknown = newId('acct')
  const response = await app.request('/api/auth/workspace', { method: 'POST', headers, body: JSON.stringify({ name: 'Studio' }) })
  assert.equal(response.status, 201)
  await platform.db.tx(async tx => {
    const owner = { role: 'Owner', sole: true, rightsRevision: '0', factory: true }
    assert.deepEqual(await handle.membershipIn(tx, { workspace, person: workspace }), owner)
    assert.deepEqual(await handle.membershipIn(tx, { workspace: person, person }), owner)
    assert.equal(await handle.membershipIn(tx, { workspace: unknown, person: unknown }), null)
    assert.equal(await handle.membershipIn(tx, { workspace: person, person: workspace }), null)
    assert.equal(await handle.membershipIn(tx, { workspace, person }), null)
    await tx.query('delete from identity_members where account_id = $1', [workspace])
    assert.equal(await handle.membershipIn(tx, { workspace, person: workspace }), null)
  })
})

test('a membership carries the exact rights revision of this person in this workspace, and zero without one', async t => {
  const platform = await testPlatform()
  t.after(() => platform.close())
  await migrate(platform.db, [identity])
  const service = identity.start(platform, () => { throw new Error('Unexpected dependency') })
  const [here, there] = [randomUUID(), randomUUID()]
  const [workspace, other, person, former] = [newId('acct'), newId('acct'), newId('acct'), newId('acct')]
  await platform.db.tx(async tx => {
    await tx.query('create temporary table identity_members (like identity_members including defaults) on commit drop')
    await tx.query("insert into identity_members (account_id, person_id, role) values ($1,$1,'Owner'), ($1,$2,'Member'), ($3,$2,'Admin')", [workspace, person, other])
    await tx.query('insert into identity_reader_revisions (account_id, person_id, revision) values ($1,$2,$5), ($3,$2,$6), ($1,$4,$5)', [workspace, person, other, former, here, there])
    assert.deepEqual(await service.membershipIn(tx, { workspace, person: workspace }), { role: 'Owner', sole: false, rightsRevision: '0', factory: true })
    assert.deepEqual(await service.membershipIn(tx, { workspace, person }), { role: 'Member', sole: false, rightsRevision: here, factory: false })
    assert.deepEqual(await service.membershipIn(tx, { workspace: other, person }), { role: 'Admin', sole: false, rightsRevision: there, factory: false })
    assert.equal(await service.membershipIn(tx, { workspace, person: former }), null)
  })
})
