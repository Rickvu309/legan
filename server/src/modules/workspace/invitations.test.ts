import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { testApp } from '../../platform/testing/index.ts'
import { identity, testSignIn, type IdentityHandle, type TestSignIn } from '../identity/index.ts'
import { membersFor } from '../identity/testing/members.ts'
import { workspace, WORKSPACE_LIMITS } from './index.ts'
import { connectInvitations } from './invitations.ts'

async function setup(t: TestContext, { limitToOne = false } = {}) {
  let changes: ReturnType<IdentityHandle['memberships']> | undefined
  const start = identity.start
  const people = t.mock.method(identity, 'start', (...args: Parameters<typeof start>) => {
    const handle = start(...args)
    const memberships = handle.memberships
    handle.memberships = effects => {
      changes = memberships(effects)
      return changes
    }
    return handle
  })
  const records = t.mock.method(workspace, 'start')
  const { app, platform } = await testApp([identity, workspace])
  t.after(() => platform.close())
  const service = people.mock.calls[0]!.result!
  const ws = records.mock.calls[0]!.result!
  const { db, clock } = platform
  if (limitToOne) await db.query('alter table identity_members add constraint identity_members_one_per_workspace unique (account_id)')
  assert.throws(() => connectInvitations(service, ws, clock, new Map()), /already connected/)
  const owner = await testSignIn(app, platform, 'owner@example.test')
  const address = 'alex@example.test'
  const colleague = await testSignIn(app, platform, address)
  const id = owner.accountId
  const person = colleague.accountId
  const actor = { workspace: id, person: id }
  const reader = { workspace: id, person }
  const call = (who: TestSignIn, route: string, body?: unknown) => app.request('/api' + route, {
    headers: { ...who.headers, 'x-legan-account': who.accountId, ...(!route.startsWith('/auth/') && { 'x-legan-workspace': id }) },
    ...(body !== undefined && { method: 'POST', body: JSON.stringify(body) }),
  })
  const create = (who: TestSignIn, name: string) => call(who, '/auth/workspace', { name })
  assert.equal((await create(owner, 'Studio')).status, 201)
  const members = membersFor(db, id)
  platform.config.invitesOpenFor = new Set([id])
  const inbox = '/auth/invitations'
  const list = async () => (await (await call(colleague, inbox)).json() as { invitations: { id: string; inviter: string | null }[] }).invitations
  const send = async (role = 'Member') => {
    assert.deepEqual(await (await call(owner, '/members/invitations', { address, role, name: 'Taylor' })).json(), { status: 'sent' })
    return (await list())[0]!.id
  }
  const accept = (invitation: string, name = ' Alex   Smith ') => call(colleague, inbox + '/' + invitation, { accept: true, name })
  const profile = () => ws.get(id, 'people', person)
  const role = () => db.tx(async tx => (await service.membershipIn(tx, reader))?.role)
  const change = (next: 'Admin' | 'Member' | null, self = false) => db.tx(tx => next ? changes!.setRole(tx, actor, person, next) : changes!.leave(tx, self ? reader : actor, person))
  return { app, platform, clock, ws, owner, colleague, person, reader, id, members, send, accept, profile, change, role, create, list, call }
}

test('a workspace limited to one member refuses an invitee without a workspace of their own', async t => {
  const { send, members, accept, list, profile, role } = await setup(t, { limitToOne: true })
  const invite = await send()
  const before = await members.revisions()
  const refused = await accept(invite)
  const unknown = await accept('unknown')
  assert.equal(refused.status, 404)
  assert.equal(refused.status, unknown.status)
  assert.deepEqual(await refused.json(), await unknown.json())
  assert.equal(await role(), undefined)
  assert.equal(await profile(), null)
  assert.deepEqual(await members.revisions(), before)
  assert.equal((await list())[0]?.id, invite)
})

test('the single membership constraint keeps an invitation open and the workspace unchanged', async t => {
  const { create, colleague, send, members, accept, list, profile, role } = await setup(t, { limitToOne: true })
  assert.equal((await create(colleague, 'Other')).status, 201)
  const invite = await send()
  const before = await members.revisions()
  const refused = await accept(invite)
  assert.equal(refused.status, 404)
  assert.deepEqual(await refused.json(), await (await accept('unknown')).json())
  assert.equal(await role(), undefined)
  assert.equal(await profile(), null)
  assert.deepEqual(await members.revisions(), before)
  assert.equal((await list())[0]?.id, invite)
  await members.allowSeveral()
  assert.equal((await accept(invite)).status, 200)
  assert.equal(await role(), 'Member')
})

test('two accepts write one named profile and repeating respects the current membership', async t => {
  const { clock, members, send, accept, profile, id, person, reader, change, role, ws, create, colleague } = await setup(t)
  await members.allowSeveral()
  const invite = await send()
  const expected = { status: 'accepted', workspace: { id, slug: 'studio', name: 'Studio' } }
  for (const response of await Promise.all([accept(invite), accept(invite)])) assert.deepEqual(await response.json(), expected)
  const first = await profile()
  assert.equal(first?.rev, 1)
  assert.equal(first?.data?.joined, clock.now().toISOString().slice(0, 10))
  assert.equal(first?.data?.name, 'Alex Smith')
  assert.equal(first?.data?.role, 'Member')
  assert.ok(!Object.hasOwn(first!.data!, 'email'))
  assert.equal((await create(colleague, 'Other')).status, 201)
  const [result] = await ws.mutate(reader, 'browser', [{ mutationId: 'promote', collection: 'people', id: person, op: 'patch', data: { role: 'Admin' } }])
  assert.equal(result?.status, 'refused')
  await change('Admin')
  const promoted = await profile()
  assert.equal(promoted?.data?.role, 'Admin')
  assert.deepEqual(await (await accept(invite, 'Another')).json(), expected)
  assert.deepEqual(await profile(), promoted)
  assert.equal(await role(), 'Admin')
  await change(null)
  assert.equal((await accept(invite)).status, 404)
  assert.equal(await role(), undefined)
  assert.equal(await profile(), null)
})

test('a returning person starts with a fresh profile and the new joining date', async t => {
  const { clock, members, send, accept, profile, id, person, change, ws } = await setup(t)
  await members.allowSeveral()
  assert.equal((await accept(await send('Admin'))).status, 200)
  const places = ['teams', 'projects']
  const old = {
    id: person, name: 'Alex Smith', first: 'Alex', initials: 'AS', color: '#123456', email: 'alex@example.test',
    title: 'Designer', role: 'Admin', teams: ['one'], online: true, lastSeen: 'Online', localTime: '09:00',
    joined: '2024-02-01', username: 'alex', picture: 'previous',
  }
  const writes = await ws.mutate<string>(id, 'browser', [
    { mutationId: 'details', collection: 'people', id: person, op: 'put', data: old },
    ...places.map(collection => ({ mutationId: collection, collection, id: 'one', op: 'put' as const, data: { members: [person], lead: person } })),
  ])
  assert.ok(writes.every(result => result.status === 'applied'))
  assert.deepEqual((await profile())?.data, old)
  await change(null)
  assert.equal(await profile(), null)
  const invitation = await send()
  clock.advance(86_400_000)
  assert.equal((await accept(invitation, 'Sam Lee')).status, 200)
  assert.deepEqual((await profile())?.data, {
    id: person, name: 'Sam Lee', first: 'Sam', initials: 'SL', role: 'Member', teams: [], online: false,
    lastSeen: '', localTime: '', title: '', color: '#647572', joined: clock.now().toISOString().slice(0, 10),
  })
  for (const collection of places) assert.deepEqual((await ws.get(id, collection, 'one'))?.data, { members: [], lead: null })
})

for (const state of ['missing', 'deleted', 'full']) {
  for (const action of ['change role', 'remove', 'leave']) {
    test(`memberships and invitations agree after ${action} with a ${state} profile`, async t => {
      const { members, person, id, ws, change, role, profile, call, colleague, owner } = await setup(t)
      await members.allowSeveral()
      await members.join(person, 'Admin')
      const details = { id: person, role: 'Admin', title: '' }
      const title = 'x'.repeat(WORKSPACE_LIMITS.recordBytes - Buffer.byteLength(JSON.stringify(details)))
      if (state !== 'missing') {
        const data = state === 'full' ? { ...details, title } : details
        const [put] = await ws.mutate<string>(id, 'browser', [{ mutationId: 'old', collection: 'people', id: person, op: 'put', data }])
        assert.equal(put?.status, 'applied')
        if (state === 'deleted') {
          const [deleted] = await ws.mutate(id, 'browser', [{ mutationId: 'gone', collection: 'people', id: person, op: 'delete' }])
          assert.equal(deleted?.status, 'applied')
        }
      }
      const places = ['teams', 'projects']
      const assigned = { members: [person, 'mv'], lead: person }
      const writes = await ws.mutate(id, 'server:workspace', places.map(collection => ({
        mutationId: 'workspace:' + collection, collection, id: 'one', op: 'put', data: assigned,
      })))
      assert.ok(writes.every(result => result.status === 'applied'))
      const route = '/members/invitations'
      const sent = await call(colleague, route, { address: 'next@example.test', role: 'Member' })
      assert.deepEqual(await sent.json(), { status: 'sent' })
      const demote = action === 'change role'
      assert.equal((await change(demote ? 'Member' : null, action === 'leave')).kind, 'allowed')
      assert.equal(await role(), demote ? 'Member' : undefined)
      assert.deepEqual(await (await call(owner, route)).json(), { invitations: [] })
      if (demote && state === 'full') {
        const record = await profile()
        assert.equal(record?.data?.role, 'Member')
        assert.ok(record?.data?.title === title)
      } else assert.equal(await profile(), null)
      for (const collection of places) assert.deepEqual((await ws.get(id, collection, 'one'))?.data, demote ? assigned : { members: ['mv'], lead: null })
    })
  }
}

test('only a server role patch can grow a full profile', async t => {
  const { id, person, ws } = await setup(t)
  const data = { role: 'Admin', title: '' }
  data.title = 'x'.repeat(WORKSPACE_LIMITS.recordBytes - Buffer.byteLength(JSON.stringify(data)))
  const [put] = await ws.mutate<string>(id, 'browser', [{ mutationId: 'old', collection: 'people', id: person, op: 'put', data }])
  assert.equal(put?.status, 'applied')
  for (const origin of ['browser', 'server:workspace'] as const) {
    const patch = origin === 'browser' ? { role: 'Member' } : { role: 'Member', name: 'Extra' }
    const [result] = await ws.mutate<string>(id, origin, [{ mutationId: 'workspace:' + origin, collection: 'people', id: person, op: 'patch', data: patch }])
    assert.ok(result?.status === 'refused' && result.reason === 'too_large')
  }
})

test('a refused profile change rolls back the membership and reader revisions', async t => {
  const { members, send, accept, role, ws, platform, id, person, clock } = await setup(t)
  await members.allowSeveral()
  assert.equal((await accept(await send())).status, 200)
  const before = await members.revisions()
  const second = identity.start(platform, () => { throw new Error('Unexpected dependency') })
  const connected = t.mock.method(second, 'memberships')
  connectInvitations(second, { ...ws, mutate: async () => [{ mutationId: 'refusal', status: 'refused', reason: 'forbidden', message: 'Forbidden' }] }, clock, new Map())
  const changes = connected.mock.calls[0]!.result!
  await assert.rejects(platform.db.tx(tx => changes.setRole(tx, { workspace: id, person: id }, person, 'Admin')), /membership change/)
  assert.equal(await role(), 'Member')
  assert.deepEqual(await members.revisions(), before)
})

test('an inviter appears by name or as null in both lists', async t => {
  const { send, owner, list, ws, id, call } = await setup(t)
  await send()
  for (const name of ['owner@example.test', 'Taylor']) {
    await ws.mutate<string>(id, 'browser', [{ mutationId: 'name' + name.length, collection: 'people', id: 'mv', op: 'put', data: { name } }])
    const expected = name.includes('@') ? null : name
    assert.equal((await list())[0]?.inviter, expected)
    const sent = await (await call(owner, '/members/invitations')).json() as { invitations: { inviter: string | null }[] }
    assert.equal(sent.invitations[0]?.inviter, expected)
  }
})

const route = '/members/invitations'
const invitation = { address: 'alex@example.test', role: 'Member' }

test('a first invitation requires the Owner to confirm a visible name', async t => {
  const { ws, id, call, owner, platform, list } = await setup(t)
  const post = (name?: unknown) => call(owner, route, { ...invitation, name })
  platform.config.invitesOpenFor = new Set()
  assert.equal((await post()).status, 404)
  platform.config.invitesOpenFor = 'all'
  assert.deepEqual(await (await call(owner, route, { ...invitation, address: 'invalid' })).json(), { status: 'invalid' })
  for (const name of [undefined, ' ', 7, 'a@b', 'x'.repeat(65)]) {
    const response = await post(name)
    assert.equal(response.status, 400)
    assert.equal((await response.json() as { error: { code: string } }).error.code, 'invalid_name')
  }
  assert.equal(await ws.get(id, 'people', 'mv'), null)
  assert.deepEqual(await list(), [])
  assert.deepEqual(await (await post('Owner')).json(), { status: 'sent' })
  const profile = await ws.get(id, 'people', 'mv')
  assert.deepEqual(profile?.data, {
    id: 'mv', name: 'Owner', first: 'Owner', initials: 'O', role: 'Admin', teams: [], online: false,
    lastSeen: '', localTime: '', title: '', color: '#647572', joined: platform.clock.now().toISOString().slice(0, 10),
  })
  assert.equal((await list())[0]?.inviter, null)
  assert.deepEqual(await (await post('Another')).json(), { status: 'sent' })
  assert.deepEqual(await (await post()).json(), { status: 'sent' })
  assert.deepEqual(await ws.get(id, 'people', 'mv'), profile)
  assert.equal((await list()).length, 1)
})

test('the Owner confirms only their three name fields again after a decline', async t => {
  const { ws, id, person, call, owner, colleague, list } = await setup(t)
  const data = { name: 'Owner', first: 'Owner', initials: 'O', role: 'Admin', title: 'Lead', color: 'green', extra: true }
  const writes = await ws.mutate<string>(id, 'server:workspace', ['mv', person].map(key => ({
    mutationId: 'workspace:seed:' + key, collection: 'people', id: key, op: 'put', data: { ...data, id: key },
  })))
  assert.ok(writes.every(one => one.status === 'applied'))
  const before = await ws.get(id, 'people', 'mv')
  const other = await ws.get(id, 'people', person)
  assert.equal((await call(owner, route, invitation)).status, 400)
  assert.deepEqual(await ws.get(id, 'people', 'mv'), before)
  assert.deepEqual(await (await call(owner, route, { ...invitation, name: ' Sam   Lee ' })).json(), { status: 'sent' })
  const confirmed = await ws.get(id, 'people', 'mv')
  assert.deepEqual(confirmed?.data, { ...before?.data, name: 'Sam Lee', first: 'Sam', initials: 'SL' })
  const [one] = await list()
  assert.equal(one?.inviter, 'Sam Lee')
  assert.equal((await call(colleague, '/auth/invitations/' + one!.id, { accept: false })).status, 200)
  for (const body of [invitation, { ...invitation, name: 'bad@example.test' }]) {
    const refused = await call(owner, route, body)
    assert.equal(refused.status, 400)
    assert.equal((await refused.json() as { error: { code: string } }).error.code, 'invalid_name')
    assert.deepEqual(await ws.get(id, 'people', 'mv'), confirmed)
    assert.deepEqual(await list(), [])
  }
  assert.deepEqual(await (await call(owner, route, { ...invitation, name: 'Jo Fox' })).json(), { status: 'sent' })
  assert.deepEqual((await ws.get(id, 'people', 'mv'))?.data, { ...confirmed?.data, name: 'Jo Fox', first: 'Jo', initials: 'JF' })
  assert.deepEqual(await ws.get(id, 'people', person), other)
})

test('confirmation follows the open invitation deadline before cleanup', async t => {
  const { ws, id, clock, call, owner, send, list } = await setup(t)
  await send()
  clock.advance(14 * 86_400_000 - 1)
  assert.deepEqual(await (await call(owner, route, invitation)).json(), { status: 'sent' })
  clock.advance(1)
  const refused = await call(owner, route, invitation)
  assert.equal(refused.status, 400)
  assert.equal((await refused.json() as { error: { code: string } }).error.code, 'invalid_name')
  assert.deepEqual(await list(), [])
  assert.deepEqual(await (await call(owner, route, { ...invitation, name: 'Jo Fox' })).json(), { status: 'sent' })
  assert.equal((await ws.get(id, 'people', 'mv'))?.data?.name, 'Jo Fox')
})

test('a confirmed name only changes when the Owner is alone with no invitation open', async t => {
  const { members, send, accept, change, call, owner, ws, id, list } = await setup(t)
  await members.allowSeveral()
  assert.equal((await accept(await send())).status, 200)
  const profile = await ws.get(id, 'people', 'mv')
  const next = { ...invitation, address: 'next@example.test', name: 'Another' }
  assert.deepEqual(await (await call(owner, route, next)).json(), { status: 'sent' })
  assert.deepEqual(await ws.get(id, 'people', 'mv'), profile)
  assert.equal((await change(null)).kind, 'allowed')
  assert.deepEqual(await (await call(owner, route, { ...invitation, name: 'Another' })).json(), { status: 'sent' })
  assert.deepEqual(await ws.get(id, 'people', 'mv'), profile)
  assert.equal((await list())[0]?.inviter, 'Taylor')
})

test('an Admin sending an invitation never confirms a profile name', async t => {
  const { members, id, owner, call, ws } = await setup(t)
  await members.setRole(id, 'Admin')
  const response = await call(owner, route, { ...invitation, name: 'Another' })
  assert.deepEqual(await response.json(), { status: 'sent' })
  assert.equal(await ws.get(id, 'people', 'mv'), null)
})

test('two first invitations confirm the sender once', async t => {
  const { ws, id, call, owner } = await setup(t)
  const results = await Promise.all(['Taylor', 'Sam'].map(name => call(owner, route, { ...invitation, address: name + '@example.test', name })))
  for (const result of results) assert.deepEqual(await result.json(), { status: 'sent' })
  const profile = await ws.get(id, 'people', 'mv')
  assert.equal(profile?.rev, 1)
  assert.ok(profile?.data?.name === 'Taylor' || profile?.data?.name === 'Sam')
  const body = await (await call(owner, route)).json() as { invitations: { inviter: string }[] }
  assert.deepEqual(body.invitations.map(one => one.inviter), [profile.data.name, profile.data.name])
})

test('a failed send rolls back the confirmed profile and invitation together', async t => {
  const { platform, ws, id, call, owner, list, members } = await setup(t)
  const { db } = platform
  const transaction = db.tx
  let sawBoth = false
  db.tx = (work, limits) => transaction(async tx => {
    const result = await work(tx)
    if (await members.hasInvitation(tx)) {
      sawBoth = (await ws.get(id, 'people', 'mv', { tx }))?.data?.name === 'Taylor'
      throw new Error('Refused send')
    }
    return result
  }, limits)
  const response = await call(owner, route, { ...invitation, name: 'Taylor' })
  db.tx = transaction
  assert.equal(response.status, 500)
  assert.ok(sawBoth)
  assert.equal(await ws.get(id, 'people', 'mv'), null)
  assert.deepEqual(await list(), [])
})

test('a full profile gives a clear refusal and keeps the invitation unsent', async t => {
  const { ws, id, call, owner, list } = await setup(t)
  const data = { name: 'A', title: '' }
  data.title = 'x'.repeat(WORKSPACE_LIMITS.recordBytes - Buffer.byteLength(JSON.stringify(data)))
  const [put] = await ws.mutate<string>(id, 'browser', [{ mutationId: 'full', collection: 'people', id: 'mv', op: 'put', data }])
  assert.equal(put?.status, 'applied')
  const response = await call(owner, route, { ...invitation, name: 'Taylor' })
  assert.equal(response.status, 400)
  assert.deepEqual(await response.json(), { error: { code: 'invalid_name', message: 'Your profile is full.' } })
  assert.deepEqual((await ws.get(id, 'people', 'mv'))?.data, data)
  assert.deepEqual(await list(), [])
})

test('an automatic profile without confirmation gives a null inviter in both lists', async t => {
  const { ws, id, call, owner, list, members, app, platform } = await setup(t)
  await members.allowSeveral()
  await ws.mutate<string>(id, 'browser', [{ mutationId: 'seed', collection: 'people', id: 'mv', op: 'put', data: { name: 'Owner' } }])
  await members.join((await testSignIn(app, platform, 'third@example.test')).accountId, 'Member')
  assert.deepEqual(await (await call(owner, route, invitation)).json(), { status: 'sent' })
  assert.equal((await list())[0]?.inviter, null)
  const sent = await (await call(owner, route)).json() as { invitations: { inviter: string | null }[] }
  assert.deepEqual(sent.invitations.map(one => one.inviter), [null])
})
