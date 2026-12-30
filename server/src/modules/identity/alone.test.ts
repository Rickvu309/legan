import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { testApp } from '../../platform/testing/index.ts'
import { identity, testSignIn } from './index.ts'
import { membersFor } from './testing/members.ts'

async function setup(t: TestContext) {
  const { app, platform } = await testApp([identity])
  t.after(() => platform.close())
  const { accountId, headers } = await testSignIn(app, platform)
  const members = membersFor(platform.db, accountId)
  const name = async () => {
    const response = await app.request('/api/auth/workspace', { method: 'POST', headers, body: JSON.stringify({ name: 'Studio' }) })
    assert.equal(response.status, 201)
  }
  const session = async (extra: Record<string, string>) => {
    const response = await app.request('/api/auth/session', { headers: { ...headers, ...extra } })
    assert.equal(response.status, 200)
    return await response.json() as { alone?: boolean }
  }
  const page = (extra = {}) => session({ 'x-legan-page-session': 'open', ...extra })
  return { app, platform, accountId, members, name, session, page }
}

test('the page learns it is alone before and after naming a workspace in the same session query', async t => {
  const { platform, name, session, page } = await setup(t)
  assert.equal((await page()).alone, true)
  await name()
  const query = t.mock.method(platform.db, 'query')
  const ordinary = await session({})
  assert.equal(query.mock.callCount(), 1)
  assert.equal(Object.hasOwn(ordinary, 'alone'), false)
  assert.deepEqual(await page(), { ...ordinary, alone: true })
  assert.equal(query.mock.callCount(), 2)
})

test('the same page session stops saying alone when a colleague joins and stays that way after they leave', async t => {
  const { app, platform, name, page, members } = await setup(t)
  const colleague = await testSignIn(app, platform)
  await name()
  assert.equal((await page()).alone, true)
  await members.allowSeveral()
  await members.join(colleague.accountId, 'Member')
  assert.equal((await page()).alone, false)
  await members.leave(colleague.accountId)
  assert.equal((await page()).alone, false)
})

test('only the owner is alone and a missing membership gives the page no such assurance', async t => {
  const { name, page, members, accountId } = await setup(t)
  await name()
  await members.setRole(accountId, 'Admin')
  assert.equal((await page()).alone, false)
  await members.leave(accountId)
  assert.equal((await page({ 'x-legan-role': 'Owner', 'x-legan-alone': 'true' })).alone, false)
})
