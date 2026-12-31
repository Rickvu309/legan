import assert from 'node:assert/strict'
import { test } from 'node:test'
import { testApp } from '../../platform/testing/index.ts'
import { identity, testSignIn, type TestSignIn } from '../identity/index.ts'
import { membersFor } from '../identity/testing/members.ts'
import { workspace } from '../workspace/index.ts'
import { LATEST_RUNNER_VERSION, machines, setPollHold } from './index.ts'

test('leaving disconnects only the member’s computers and pairing codes in that workspace', async t => {
  const started = t.mock.method(machines, 'start')
  const { app, platform } = await testApp([identity, workspace, machines])
  t.after(() => platform.close())
  const computers = started.mock.calls[0]!.result!
  setPollHold(platform, 0)
  const owner = await testSignIn(app, platform, 'owner@example.test')
  const address = 'member@example.test'
  const member = await testSignIn(app, platform, address)
  const id = owner.accountId
  platform.config.invitesOpenFor = new Set([id])
  const call = (who: TestSignIn, path: string, body?: unknown, method = body ? 'POST' : 'GET') => app.request('/api' + path, {
    method, headers: { ...who.headers, 'x-legan-account': who.accountId, ...(!path.startsWith('/auth/') && { 'x-legan-workspace': id }) },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  })
  assert.equal((await call(owner, '/auth/workspace', { name: 'Studio' })).status, 201)
  assert.equal((await call(member, '/auth/workspace', { name: 'Other' })).status, 201)
  await membersFor(platform.db, id).allowSeveral()
  assert.equal((await call(owner, '/members/invitations', { address, role: 'Member', name: 'Taylor' })).status, 200)
  const inbox = await (await call(member, '/auth/invitations')).json() as { invitations: { id: string }[] }
  assert.equal((await call(member, '/auth/invitations/' + inbox.invitations[0]!.id, { accept: true, name: 'Alex' })).status, 200)

  const pair = ({ code }: { code: string }) => app.request('/api/runner/pair', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code, name: 'Desk', os: 'Linux' }),
  })
  const connect = async (home: TestSignIn, person: TestSignIn) => {
    const res = await pair(await computers.createPairingCode(home.accountId, person.accountId))
    assert.equal(res.status, 200)
    return await res.json() as { machineId: string; token: string }
  }
  const poll = async ({ token }: { token: string }) => (await app.request('/api/runner/poll', {
    method: 'POST', headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
    body: JSON.stringify({ agents: [], running: [], version: LATEST_RUNNER_VERSION }),
  })).status
  const desk = await connect(owner, owner)
  const home = await connect(member, member)
  const shared = await connect(owner, member)
  const pending = await computers.createPairingCode(id, member.accountId)
  const kept = await computers.createPairingCode(id)
  assert.equal((await call(member, '/members/' + id, undefined, 'DELETE')).status, 403)
  assert.deepEqual(await Promise.all([desk, home, shared].map(poll)), [200, 200, 200])
  assert.equal((await call(member, '/members/' + member.accountId, undefined, 'DELETE')).status, 200)
  assert.deepEqual(await Promise.all([desk, home, shared].map(poll)), [200, 200, 401])
  assert.deepEqual((await computers.list(id)).map(row => row.id), [desk.machineId])
  assert.equal((await pair(pending)).status, 400)
  assert.equal((await pair(kept)).status, 200)
})
