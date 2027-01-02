import assert from 'node:assert/strict'
import { test } from 'node:test'
import { modules } from './modules.ts'
import { testSignIn } from './modules/identity/index.ts'
import { membersFor } from './modules/identity/testing/members.ts'
import { testApp } from './platform/testing/index.ts'

test('Factory answers for an Admin and a Member stay the same across invitation settings', async t => {
  const { app, platform } = await testApp(modules)
  t.after(() => platform.close())
  const { accountId: workspace, headers } = await testSignIn(app, platform)
  const created = await app.request('/api/auth/workspace', { method: 'POST', headers, body: JSON.stringify({ name: 'Studio' }) })
  assert.equal(created.status, 201)
  const mutation = { mutationId: 'factory-on', collection: 'storeValues', id: 'settings', op: 'put', data: { value: { features: { factory: { enabled: true } } } } }
  const switched = await app.request('/api/sync/mutations', { method: 'POST', headers, body: JSON.stringify({ mutations: [mutation] }) })
  assert.equal(switched.status, 200)
  platform.mayBuild(workspace, true)
  const members = membersFor(platform.db, workspace)
  await members.allowSeveral()
  for (const role of ['Admin', 'Member'] as const) {
    const person = await testSignIn(app, platform)
    await members.join(person.accountId, role)
    const request = async (path: string, data?: object) => {
      const response = await app.request('/api/factory' + path, {
        headers: { ...person.headers, 'x-legan-account': person.accountId, 'x-legan-workspace': workspace },
        ...(data && { method: 'POST', body: JSON.stringify(data) }),
      })
      return { status: response.status, body: await response.json() }
    }
    const answers = async () => [
      await request(''),
      await request('/attempts/one'),
      await request('/requirements', { requestId: 'one', project: 'project', title: 'Requirement' }),
    ]
    platform.config.invitesOpenFor = new Set()
    const closed = await answers()
    assert.deepEqual(closed[0], { status: 200, body: { enabled: true, mayUse: false, mayEnable: false, mayBuild: false, mayTest: false } })
    assert.deepEqual(closed.slice(1).map(answer => answer.status), [404, 404])
    for (const setting of [new Set([workspace]), 'all'] as const) {
      platform.config.invitesOpenFor = setting
      assert.deepEqual(await answers(), closed)
    }
  }
})
