import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { testApp, untilWaiting } from '../../platform/testing/index.ts'
import { identity, testSignIn } from '../identity/index.ts'
import { membersFor } from '../identity/testing/members.ts'
import { workspace } from './index.ts'

async function studio(t: TestContext) {
  const people = t.mock.method(identity, 'start')
  const records = t.mock.method(workspace, 'start')
  const { app, platform } = await testApp([identity, workspace])
  t.after(() => platform.close())
  const service = people.mock.calls[0]!.result!
  const ws = records.mock.calls[0]!.result!
  const { db, config } = platform
  config.invitesOpenFor = new Set()
  const owner = await testSignIn(app, platform, 'owner@example.test')
  const address = 'alex@example.test'
  const colleague = await testSignIn(app, platform, address)
  const id = owner.accountId
  const person = colleague.accountId
  const members = membersFor(db, id)
  const headers = { ...owner.headers, 'x-legan-workspace': id }
  assert.equal((await app.request('/api/auth/workspace', {
    method: 'POST', headers: owner.headers, body: JSON.stringify({ name: 'Studio' }),
  })).status, 201)

  async function invite() {
    await members.allowSeveral()
    config.invitesOpenFor = new Set([id])
    const sent = await app.request('/api/members/invitations', {
      method: 'POST', headers, body: JSON.stringify({ address, role: 'Member', name: 'Taylor' }),
    })
    assert.deepEqual(await sent.json(), { status: 'sent' })
    const inbox = await app.request('/api/auth/invitations', { headers: colleague.headers })
    const { invitations } = await inbox.json() as { invitations: { id: string }[] }
    return () => app.request('/api/auth/invitations/' + invitations[0]!.id, {
      method: 'POST', headers: colleague.headers, body: JSON.stringify({ accept: true, name: 'Alex' }),
    })
  }

  async function share() {
    const accept = await invite()
    assert.equal((await accept()).status, 200)
    config.invitesOpenFor = new Set()
  }

  const change = (method: 'PATCH' | 'DELETE', target = person) => app.request('/api/members/' + target, {
    method, headers, ...(method === 'PATCH' && { body: JSON.stringify({ role: 'Admin' }) }),
  })
  const role = () => db.tx(async tx => (await service.membershipIn(tx, { workspace: id, person }))?.role)
  const profile = () => ws.get(id, 'people', person)
  return { db, id, members, service, invite, share, change, profile, role }
}

test('with invitations closed a sole owner sees no membership routes', async t => {
  const { id, change, members } = await studio(t)
  const before = await members.revisions()
  for (const method of ['PATCH', 'DELETE'] as const) {
    const owner = await change(method, id)
    const missing = await change(method)
    assert.equal(owner.status, 404)
    assert.equal(missing.status, 404)
    assert.deepEqual(await owner.json(), await missing.json())
  }
  assert.deepEqual(await members.revisions(), before)
})

test('a removal already in progress cannot remove someone accepting a pending invitation', async t => {
  const { db, service, invite, change, role, profile } = await studio(t)
  const accept = await invite()
  let joining: ReturnType<typeof accept> | undefined
  service.departures({
    async beforeMembers() {
      joining = accept()
      await untilWaiting({ db }, 1)
    },
  })
  assert.equal((await change('DELETE')).status, 404)
  assert.equal((await joining)?.status, 200)
  assert.equal(await role(), 'Member')
  assert.equal((await profile())?.data?.name, 'Alex')
})

test('closing invitations preserves role changes and removal in a shared workspace', async t => {
  const { share, change, role, profile } = await studio(t)
  await share()
  assert.equal((await change('PATCH')).status, 200)
  assert.equal(await role(), 'Admin')
  assert.equal((await profile())?.data?.role, 'Admin')
  assert.equal((await change('DELETE')).status, 200)
  assert.equal(await role(), undefined)
  assert.equal(await profile(), null)
  assert.equal((await change('DELETE')).status, 404)
})

for (const method of ['PATCH', 'DELETE'] as const) {
  test(method + ' rolls back membership, profile and revisions together and retries a late deadlock', async t => {
    const { db, share, change, members, role, profile } = await studio(t)
    await share()
    const before = await members.revisions()
    const original = await profile()
    assert.equal(original?.data?.role, 'Member')
    await db.query('create sequence attempts')
    await db.query(`create function fail_at_commit() returns trigger language plpgsql as $$
      begin
        if nextval('attempts') <= 4 then raise deadlock_detected; end if;
        return new;
      end
    $$`)
    await db.query(`create constraint trigger late_change after insert or update on workspace_records
      deferrable initially deferred for each row when (new.collection = 'people')
      execute function fail_at_commit()`)
    const attempts = async () => (await db.query<{ count: number }>('select last_value::int as count from attempts')).rows[0]!.count
    const failed = await change(method)
    assert.equal(failed.status, 503)
    assert.equal(await attempts(), 3)
    assert.equal((await failed.json() as { error: { code: string } }).error.code, 'membership_busy')
    assert.equal(await role(), 'Member')
    assert.deepEqual(await profile(), original)
    assert.deepEqual(await members.revisions(), before)
    assert.equal((await change(method)).status, 200)
    assert.equal(await attempts(), 5)
    assert.notDeepEqual(await members.revisions(), before)
    if (method === 'PATCH') {
      assert.equal(await role(), 'Admin')
      assert.equal((await profile())?.data?.role, 'Admin')
      assert.equal((await profile())?.rev, original!.rev + 1)
    } else {
      assert.equal(await role(), undefined)
      assert.equal(await profile(), null)
    }
  })
}
