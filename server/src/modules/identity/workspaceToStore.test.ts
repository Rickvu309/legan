import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { newId, type AccountId, type Db, type Tx } from '../../platform/index.ts'
import { testApp } from '../../platform/testing/index.ts'
import { identity, testSignIn, type IdentityHandle } from './index.ts'

type Takes = Parameters<IdentityHandle['workspaceToStore']>[0]
const needsTransaction: Db extends Takes ? false : true = true

async function setup(t: TestContext) {
  const { app, platform } = await testApp([identity])
  t.after(() => platform.close())
  const { db } = platform
  const service = identity.start(platform, () => { throw new Error('Unexpected dependency') })
  const { accountId: workspace, headers } = await testSignIn(app, platform)
  const made = await app.request('/api/auth/workspace', { method: 'POST', headers, body: JSON.stringify({ name: 'Studio' }) })
  assert.equal(made.status, 201)
  const { accountId: without } = await testSignIn(app, platform)
  const lockToErase = async (tx: Tx, account: AccountId) => {
    const [lock] = service.erase?.lockFirst ?? []
    assert.ok(lock, 'the erase takes a lock on the workspace')
    await tx.query(`with erasing(id, addresses) as (select $1::text, $2::text[]) ${lock}`, [account, []])
  }
  const ask = (account: AccountId) => db.tx(tx => service.workspaceToStore(tx, account), { lockMs: 100 })
  return { app, headers, db, service, workspace, without, lockToErase, ask }
}

test('a workspace is stored when its row is there', async t => {
  const { ask, workspace, without } = await setup(t)
  assert.equal(needsTransaction, true)
  assert.equal(await ask(workspace), workspace)
  assert.equal(await ask(without), null)
  assert.equal(await ask(newId('acct')), 'erased')
})

test('writers of one workspace do not wait for each other', async t => {
  const { db, service, workspace, ask } = await setup(t)
  await db.tx(async tx => {
    assert.equal(await service.workspaceToStore(tx, workspace), workspace)
    assert.equal(await ask(workspace), workspace)
  })
})

test('a workspace that is being erased is not stored, without a wait, and is stored again after a rollback', async t => {
  const { db, workspace, without, lockToErase, ask } = await setup(t)
  await assert.rejects(db.tx(async tx => {
    await lockToErase(tx, without)
    assert.equal(await ask(workspace), workspace)
    await lockToErase(tx, workspace)
    assert.equal(await ask(workspace), 'erased')
    throw new Error('Stop here')
  }), /Stop here/)
  assert.equal(await ask(workspace), workspace)
})

test('the erase cannot take its lock before the writer ends', async t => {
  const { db, service, workspace, lockToErase } = await setup(t)
  const take = () => db.tx(tx => lockToErase(tx, workspace), { lockMs: 100 })
  await db.tx(async tx => {
    assert.equal(await service.workspaceToStore(tx, workspace), workspace)
    await assert.rejects(take(), error => !(error instanceof assert.AssertionError))
  })
  await take()
})

test('a change of the address and a writer do not wait for each other', async t => {
  const { app, db, service, workspace, headers, ask } = await setup(t)
  const change = (slug: string) => app.request('/api/auth/workspace', { method: 'PATCH', headers, body: JSON.stringify({ slug }) })
  await db.tx(async tx => {
    assert.equal(await service.workspaceToStore(tx, workspace), workspace)
    assert.equal((await change('harbor')).status, 200)
  })
  await db.tx(async tx => {
    await tx.query("update identity_workspaces set slug = 'pier' where account_id = $1", [workspace])
    assert.equal(await ask(workspace), workspace)
  })
})
