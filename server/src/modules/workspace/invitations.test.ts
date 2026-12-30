import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { testApp } from '../../platform/testing/index.ts'
import { identity, testSignIn, type IdentityHandle, type TestSignIn } from '../identity/index.ts'
import { membersFor } from '../identity/testing/members.ts'
import { workspace, WORKSPACE_LIMITS } from './index.ts'
import { connectInvitations } from './invitations.ts'

async function setup(t: TestContext) {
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
    assert.deepEqual(await (await call(owner, '/members/invitations', { address, role })).json(), { status: 'sent' })
    return (await list())[0]!.id
  }
  const accept = (invitation: string, name = ' Alex   Smith ') => call(colleague, inbox + '/' + invitation, { accept: true, name })
  const profile = () => ws.get(id, 'people', person)
  const role = () => db.tx(async tx => (await service.membershipIn(tx, reader))?.role)
  const change = (next: 'Admin' | 'Member' | null, self = false) => db.tx(tx => next ? changes!.setRole(tx, actor, person, next) : changes!.leave(tx, self ? reader : actor, person))
  return { platform, clock, ws, owner, colleague, person, reader, id, members, send, accept, profile, change, role, create, list, call }
}

test('the single membership constraint keeps an invitation open and the workspace unchanged', async t => {
  const { create, colleague, send, members, accept, list, profile, role } = await setup(t)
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
