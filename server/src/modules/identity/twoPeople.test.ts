import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { AccountId, Module } from '../../platform/index.ts'
import { NO_MIGRATIONS, testApp } from '../../platform/testing/index.ts'
import { identity, testSignIn, type IdentityHandle } from './index.ts'

async function workspaceOfOne(t: TestContext) {
  const opened: { handle?: IdentityHandle } = {}
  const probe: Module = {
    name: 'probe',
    migrations: NO_MIGRATIONS,
    start(_platform, use) {
      const handle = use(identity)
      opened.handle = handle
      return { routes: app => void app.post('/reader', async c => c.json(await handle.requireReader(c))) }
    },
  }
  const { app, platform } = await testApp([identity, probe])
  t.after(() => platform.close())
  const { handle } = opened
  assert.ok(handle)
  const owner = await testSignIn(app, platform)
  const person = await testSignIn(app, platform)
  const made = await app.request('/api/auth/workspace', { method: 'POST', headers: owner.headers, body: JSON.stringify({ name: 'Studio' }) })
  assert.equal(made.status, 201)
  const join = () => platform.db.query("insert into identity_members (account_id, person_id, role) values ($1, $2, 'Member')", [owner.accountId, person.accountId])
  const members = async () => (await platform.db.query<{ person: AccountId; role: string }>('select person_id as person, role from identity_members where account_id = $1 order by role', [owner.accountId])).rows
  const oneOnly = { code: '23505', constraint: 'identity_members_one_per_workspace' }
  const allowMore = () => platform.db.query('alter table identity_members drop constraint identity_members_one_per_workspace')
  return { app, db: platform.db, handle, owner, person, join, members, oneOnly, allowMore }
}

test('A1 the database keeps one member for each workspace, and only a test’s own database takes a second', async t => {
  const [own, other] = [await workspaceOfOne(t), await workspaceOfOne(t)]
  for (const { join, oneOnly } of [own, other]) await assert.rejects(join(), oneOnly)
  await own.allowMore()
  await own.join()
  assert.deepEqual(await own.members(), [{ person: own.person.accountId, role: 'Member' }, { person: own.owner.accountId, role: 'Owner' }])
  await assert.rejects(other.join(), other.oneOnly)
  assert.deepEqual(await other.members(), [{ person: other.owner.accountId, role: 'Owner' }])
})

test('A2 a role is the one the membership has now, and a request cannot name another', async t => {
  const { app, db, handle, owner, person, join, allowMore } = await workspaceOfOne(t)
  const reader = { workspace: owner.accountId, person: person.accountId }
  const now = async () => {
    const member = await db.tx(tx => handle.membershipIn(tx, reader))
    return member && { role: member.role, sole: member.sole }
  }
  assert.equal(await now(), null)
  await allowMore()
  await join()
  assert.deepEqual(await now(), { role: 'Member', sole: false })
  for (const role of ['Admin', 'Guest'] as const) {
    await db.query('update identity_members set role = $3 where account_id = $1 and person_id = $2', [reader.workspace, reader.person, role])
    assert.deepEqual(await now(), { role, sole: false })
  }

  const ask = async (query: string, headers: Record<string, string>, body: object) => {
    const res = await app.request(`/api/reader${query}`, { method: 'POST', headers: { ...person.headers, ...headers }, body: JSON.stringify(body) })
    return { status: res.status, body: await res.json() }
  }
  const claim = { role: 'Owner', workspace: owner.accountId, person: owner.accountId }
  const plain = await ask('', {}, {})
  assert.equal(plain.status, 409)
  assert.deepEqual(await ask('', {}, claim), plain)
  const guest = await ask('', { 'x-legan-workspace': reader.workspace }, {})
  assert.equal(guest.status, 404)
  assert.deepEqual(await ask(`?${new URLSearchParams(claim)}`, { 'x-legan-role': claim.role, 'x-legan-workspace': claim.workspace, 'x-legan-person': claim.person }, claim), guest)
  assert.equal((await ask('', { 'x-legan-account': owner.accountId }, {})).status, 401)
  assert.equal((await ask(`?account=${owner.accountId}`, {}, {})).status, 401)

  await db.query("update identity_members set role = 'Member' where account_id = $1 and person_id = $2", [reader.workspace, reader.person])
  assert.deepEqual(await ask(`?${new URLSearchParams(claim)}`, { 'x-legan-role': claim.role, 'x-legan-person': claim.person }, claim), { status: 200, body: reader })

  await db.query('delete from identity_members where account_id = $1 and person_id = $2', [reader.workspace, reader.person])
  assert.equal(await now(), null)
})
