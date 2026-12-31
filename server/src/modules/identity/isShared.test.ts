import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { newId, type AccountId, type Tx } from '../../platform/index.ts'
import { testApp } from '../../platform/testing/index.ts'
import { identity, testSignIn } from './index.ts'
import { membersFor } from './testing/members.ts'

const lockWorkspace = async (tx: Tx, id: AccountId) => {
  await tx.query("select pg_advisory_xact_lock(hashtextextended('workspace:' || $1, 0))", [id])
}

async function studio(t: TestContext) {
  const { app, platform } = await testApp([identity])
  t.after(() => platform.close())
  const { db } = platform
  const service = identity.start(platform, () => { throw new Error('Unexpected dependency') })
  const workspaceOf = async (name: string) => {
    const { accountId, headers } = await testSignIn(app, platform)
    assert.equal((await app.request('/api/auth/workspace', { method: 'POST', headers, body: JSON.stringify({ name }) })).status, 201)
    return accountId
  }
  const [workspace, elsewhere] = [await workspaceOf('Studio'), await workspaceOf('Elsewhere')]
  const { accountId: person } = await testSignIn(app, platform)
  const members = membersFor(db, workspace)
  await members.allowSeveral()
  const changes = service.memberships({ lockWorkspace, membershipWrite: () => ({ kind: 'allowed' }), async joined() {}, async leaving() {}, async wake() {} })
  const actor = { workspace, person: workspace }
  const join = () => db.tx(async tx => assert.equal((await changes.join(tx, actor, person, 'Member')).kind, 'allowed'))
  const leave = () => db.tx(async tx => assert.equal((await changes.leave(tx, actor, person)).kind, 'allowed'))
  const isShared = (id: AccountId = workspace) => db.tx(tx => service.isShared(tx, id))
  return { db, service, workspace, elsewhere, person, join, leave, isShared }
}

test('a workspace is shared from the first person who joins, and stays shared after they leave', async t => {
  const { elsewhere, join, leave, isShared } = await studio(t)
  assert.equal(await isShared(), false)
  await join()
  assert.equal(await isShared(), true)
  assert.equal(await isShared(elsewhere), false)
  await leave()
  assert.equal(await isShared(), true)
})

test('an account that has no workspace yet is not shared, and an id that names no account counts as shared', async t => {
  const { person, isShared } = await studio(t)
  assert.equal(await isShared(person), false)
  assert.equal(await isShared(newId('acct')), true)
})

test('the question is answered inside the transaction that asks, with what that transaction has written', async t => {
  const { db, service, workspace, person, isShared } = await studio(t)
  await assert.rejects(db.tx(async tx => {
    await tx.query("insert into identity_members (account_id, person_id, role) values ($1, $2, 'Member')", [workspace, person])
    assert.equal(await service.isShared(tx, workspace), true)
    assert.equal(await isShared(), false)
    throw new Error('Roll back')
  }), /Roll back/)
  assert.equal(await isShared(), false)
})

test('a transaction that only reads may ask', async t => {
  const { db, service, workspace, join } = await studio(t)
  const reads = () => db.tx(async tx => {
    await tx.query('set transaction isolation level repeatable read, read only')
    return service.isShared(tx, workspace)
  })
  assert.equal(await reads(), false)
  await join()
  assert.equal(await reads(), true)
})

test('asked again under the workspace lock, it knows the person who joined since the first question', async t => {
  const { db, service, workspace, join } = await studio(t)
  await db.tx(async tx => {
    assert.equal(await service.isShared(tx, workspace), false)
    await join()
    await lockWorkspace(tx, workspace)
    assert.equal(await service.isShared(tx, workspace), true)
  })
})
