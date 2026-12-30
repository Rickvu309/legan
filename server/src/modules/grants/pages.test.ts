import assert from 'node:assert/strict'
import { test } from 'node:test'
import { membersFor } from '../identity/testing/members.ts'
import { ADDRESS, connections, EVERYWHERE } from './testing/connections.ts'

type Listed = { id: string; level: string; projects: unknown; repositories: unknown; usedAt: string | null; seen: string }
type Page = { connections: Listed[]; projects: unknown; repositories: unknown }
type Said = { status: number; body: { error?: { code: string } } | null }

const codeOf = ({ status, body }: Said) => [status, body?.error?.code]

test('the page lists the live connections of the person in the open workspace, with what can be chosen there', async t => {
  const c = await connections(t)
  const reader = await c.person()
  await c.put(reader, 'projects', 'portal', { name: 'Portal' })
  await c.put(reader, 'workOrders', 'one', { repository: 'github.com/kestrel/portal' })
  const connectedAt = c.clock.now().toISOString()
  const ended = await c.connect(reader)
  const { id, access } = await c.connect(reader, { level: 'suggest', projects: ['portal'], repositories: [] })
  await c.allow(reader)
  await c.grants.used(id)
  assert.equal((await c.page(reader, 'DELETE', `/connections/${ended.id}`)).status, 204)
  const { status, body } = await c.page(reader, 'GET', '/connections')
  const { connections: list, ...places } = body as Page
  const seen = list[0]?.seen
  assert.match(String(seen), /^[\w-]{43}$/)
  assert.deepEqual([status, list], [200, [{ id, agent: 'Stand-in', level: 'suggest', projects: ['portal'], repositories: [], connectedAt, usedAt: connectedAt, seen }]])
  assert.deepEqual(places, { projects: [{ id: 'portal', name: 'Portal' }], repositories: ['github.com/kestrel/portal'] })
  assert.equal(JSON.stringify(body).includes(access), false)
})

test('a change counts from the next call with the same token, and a disconnect refuses that call', async t => {
  const c = await connections(t)
  const reader = await c.person()
  await c.put(reader, 'projects', 'portal', { name: 'Portal' })
  await c.put(reader, 'workOrders', 'one', { repository: 'app' })
  const { id, access } = await c.connect(reader)
  let seen = (await c.page(reader, 'GET', '/connections')).body.connections[0].seen
  for (const choice of [{ ...EVERYWHERE, level: 'read' }, { level: 'read', projects: ['portal'], repositories: 'all' }, { level: 'read', projects: ['portal'], repositories: ['app'] }]) {
    const changed = await c.page(reader, 'PATCH', `/connections/${id}`, { ...choice, seen })
    assert.equal(changed.status, 200)
    seen = changed.body.seen
    assert.deepEqual(await c.grants.check(access), { id, ...reader, agent: 'Stand-in', ...choice })
  }
  assert.deepEqual(await c.page(reader, 'DELETE', `/connections/${id}`), { status: 204, body: null })
  assert.equal(await c.grants.check(access), null)
  assert.equal((await c.page(reader, 'DELETE', `/connections/${id}`)).status, 204)
  assert.deepEqual(codeOf(await c.page(reader, 'PATCH', `/connections/${id}`, { ...EVERYWHERE, seen })), [410, 'connection_gone'])
})

test('a change made from an older view is refused and changes nothing', async t => {
  const c = await connections(t)
  const reader = await c.person()
  const { id, access } = await c.connect(reader)
  const { seen } = (await c.page(reader, 'GET', '/connections')).body.connections[0]
  assert.equal((await c.page(reader, 'PATCH', `/connections/${id}`, { ...EVERYWHERE, level: 'read', seen })).status, 200)
  assert.deepEqual(codeOf(await c.page(reader, 'PATCH', `/connections/${id}`, { ...EVERYWHERE, level: 'full', seen })), [409, 'connection_changed'])
  assert.equal((await c.grants.check(access))?.level, 'read')
  assert.equal((await c.page(reader, 'PATCH', `/connections/${id}`, { ...EVERYWHERE, level: 'full' })).status, 400)
})

test('only what the person may open can be added, and what was chosen before stays until they take it out', async t => {
  const c = await connections(t)
  const reader = await c.person()
  await c.put(reader, 'projects', 'portal', { name: 'Portal' })
  const { id, access } = await c.connect(reader, { level: 'act', projects: ['portal', 'gone'], repositories: ['app-gone'] })
  let seen = (await c.page(reader, 'GET', '/connections')).body.connections[0].seen
  const change = async (choice: object) => {
    const said = await c.page(reader, 'PATCH', `/connections/${id}`, { ...choice, seen })
    seen = said.body.seen ?? seen
    return codeOf(said)
  }
  const kept = { projects: ['portal', 'gone'], repositories: ['app-gone'] }
  assert.deepEqual(await change({ level: 'read', ...kept }), [200, undefined])
  assert.deepEqual((await c.grants.check(access))?.projects, ['portal', 'gone'])
  assert.deepEqual(await change({ level: 'read', ...kept, projects: ['portal', 'other'] }), [409, 'choice_gone'])
  assert.deepEqual(await change({ level: 'read', ...kept, repositories: ['other'] }), [409, 'choice_gone'])
  assert.deepEqual(await change({ level: 'read', projects: [], repositories: [] }), [400, 'invalid_request'])
  assert.deepEqual(await change({ level: 'read', projects: ['portal'], repositories: [] }), [200, undefined])
  assert.deepEqual(await change({ level: 'read', ...kept }), [409, 'choice_gone'])
})

test('another member of the workspace, its Owner too, sees and changes no connection of someone else', async t => {
  const c = await connections(t)
  const [owner, other] = [await c.person(), await c.person('Workshop')]
  const members = membersFor(c.db, owner.workspace)
  await members.allowSeveral()
  await members.join(other.person, 'Member')
  const beside = { workspace: owner.workspace, person: other.person }
  await c.connect(owner)
  const theirs = await c.connect(beside)
  const ids = async (reader: typeof owner) => ((await c.page(reader, 'GET', '/connections')).body as Page).connections.map(one => one.id)
  assert.deepEqual([(await ids(owner)).length, await ids(beside), await ids(other)], [1, [theirs.id], []])
  const { seen } = (await c.page(beside, 'GET', '/connections')).body.connections[0]
  for (const [method, body] of [['PATCH', { ...EVERYWHERE, level: 'full', seen }], ['DELETE', undefined]] as const) {
    for (const stranger of [owner, other]) assert.deepEqual(codeOf(await c.page(stranger, method, `/connections/${theirs.id}`, body)), [410, 'connection_gone'])
    assert.deepEqual(codeOf(await c.page(beside, method, '/connections/none', body)), [410, 'connection_gone'])
  }
  assert.equal((await c.grants.check(theirs.access))?.level, 'act')
})

test('the address is told only where agents are open, and nothing is listed or changed elsewhere, but a connection can always be ended', async t => {
  const c = await connections(t)
  const [reader, other] = [await c.person(), await c.person('Workshop')]
  const { id } = await c.connect(reader)
  const { config } = c.platform
  const told = async (who = reader) => (await c.page(who, 'GET')).body
  assert.deepEqual(await told(), { address: ADDRESS })
  Object.assign(config.mcp, { mode: 'list', accounts: new Set([other.workspace]) })
  assert.deepEqual([await told(), await told(other)], [{ address: null }, { address: ADDRESS }])
  Object.assign(config.mcp, { mode: 'off' })
  assert.deepEqual([await told(), await told(other)], [{ address: null }, { address: null }])
  assert.deepEqual(codeOf(await c.page(reader, 'GET', '/connections')), [403, 'agents_not_open'])
  assert.deepEqual(codeOf(await c.page(reader, 'PATCH', `/connections/${id}`, { ...EVERYWHERE, seen: 'any' })), [403, 'agents_not_open'])
  assert.equal((await c.page(reader, 'DELETE', `/connections/${id}`)).status, 204)
  assert.equal((await c.grants.list(reader))[0]?.endedAt !== null, true)
})
