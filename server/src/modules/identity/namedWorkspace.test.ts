import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { newId, type Module } from '../../platform/index.ts'
import { NO_MIGRATIONS, testApp } from '../../platform/testing/index.ts'
import { identity, testSignIn } from './index.ts'
import { membersFor } from './testing/members.ts'

const probe: Module = {
  name: 'probe',
  migrations: NO_MIGRATIONS,
  start(_platform, use) {
    const handle = use(identity)
    return {
      routes(app) {
        app.get('/reader', async c => c.json(await handle.requireReader(c)))
        app.get('/person', async c => c.json(await handle.requireAccount(c)))
      },
    }
  },
}

const named = (workspace: string) => ({ 'x-legan-workspace': workspace })

async function setup(t: TestContext) {
  const { app, platform } = await testApp([identity, probe])
  t.after(() => platform.close())
  const owner = await testSignIn(app, platform)
  const { headers, accountId: person } = await testSignIn(app, platform)
  const workspace = owner.accountId
  const members = membersFor(platform.db, workspace)
  const create = (who: Record<string, string>, name: string) => app.request('/api/auth/workspace', { method: 'POST', headers: who, body: JSON.stringify({ name, slug: name.toLowerCase() }) })
  assert.equal((await create(owner.headers, 'Studio')).status, 201)
  const home = () => create(headers, 'Orchard')
  const join = async () => {
    await members.allowSeveral()
    await members.join(person, 'Member')
  }
  const get = (path: string, extra = {}) => app.request('/api' + path, { headers: { ...headers, ...extra } })
  const patch = (extra = {}) => app.request('/api/auth/workspace', { method: 'PATCH', headers: { ...headers, ...extra }, body: JSON.stringify({ name: 'Garden' }) })
  return { db: platform.db, get, patch, person, workspace, members, join, home }
}

async function needed(response: Response) {
  assert.equal(response.status, 409)
  assert.equal((await response.json() as { error: { code: string } }).error.code, 'workspace_needed')
}

test('each tab names its own workspace while the signed-in person stays the same', async t => {
  const { get, join, home, person, workspace } = await setup(t)
  const own = { workspace: person, person }
  assert.deepEqual(await (await get('/reader')).json(), own)
  assert.equal((await home()).status, 201)
  assert.deepEqual(await (await get('/reader')).json(), own)
  await join()
  const query = '/reader?workspace=' + workspace
  assert.deepEqual(await (await get('/person', named(workspace))).json(), person)
  assert.equal((await get(query, { 'x-legan-account': workspace })).status, 401)
  for (const response of await Promise.all([get(query), get('/reader', named(workspace)), get(query, { ...named(workspace), 'x-legan-account': person })])) {
    assert.deepEqual(await response.json(), { workspace, person })
  }
  assert.deepEqual(await (await get('/reader', named(person))).json(), own)
  await needed(await get('/reader'))
})

test('different workspaces in the header and the address give a bad request', async t => {
  const { get, join, home, person, workspace } = await setup(t)
  await home()
  await join()
  assert.equal((await get('/reader?workspace=' + person, named(workspace))).status, 400)
})

test('even a single membership elsewhere needs a workspace, and creating one’s own stays personal', async t => {
  const { get, home, join, person } = await setup(t)
  await join()
  await needed(await get('/reader'))
  assert.equal((await home()).status, 201)
  assert.deepEqual(await (await get('/reader', named(person))).json(), { workspace: person, person })
})

test('a missing, unknown, malformed, Guest or ended membership gives the same refusal on the same sign-in', async t => {
  const { get, join, members, person, workspace } = await setup(t)
  const denied = async (id: string) => {
    const response = await get('/reader', named(id))
    assert.equal(response.status, 404)
    const headers = new Headers(response.headers)
    assert.match(headers.get('x-request-id') ?? '', /^req_/)
    headers.set('x-request-id', 'per request')
    return { headers: [...headers], body: await response.text() }
  }
  const none = await denied(workspace)
  for (const id of [newId('acct'), '', 'bad id']) assert.deepEqual(await denied(id), none)
  await join()
  assert.equal((await get('/reader', named(workspace))).status, 200)
  await members.setRole(person, 'Guest')
  assert.deepEqual(await denied(workspace), none)
  await members.setRole(person, 'Admin')
  assert.equal((await get('/reader', named(workspace))).status, 200)
  await members.leave(person)
  assert.deepEqual(await denied(workspace), none)
  assert.deepEqual(await (await get('/reader')).json(), { workspace: person, person })
})

test('the workspace list follows current memberships and leaves Guests out', async t => {
  const { db, get, join, members, person, workspace, home } = await setup(t)
  const list = async () => {
    const response = await get('/auth/workspaces')
    assert.equal(response.status, 200)
    const { person: asking, workspaces } = await response.json() as { person: string; workspaces: { name: string }[] }
    assert.equal(asking, person)
    return workspaces.toSorted((a, b) => a.name.localeCompare(b.name))
  }
  assert.deepEqual(await list(), [])
  await home()
  await join()
  await db.query(`insert into identity_slugs (slug, account_id, created_at) values ('past-home', $1, now()), ('past-studio', $2, now())`, [person, workspace])
  const own = { id: person, own: true, oldSlugs: ['past-home'], slug: 'orchard', name: 'Orchard', role: 'Owner', factory: true }
  for (const role of ['Member', 'Admin'] as const) {
    await members.setRole(person, role)
    assert.deepEqual(await list(), [own, { id: workspace, slug: 'studio', name: 'Studio', role, factory: false }])
  }
  await members.setRole(person, 'Guest')
  assert.deepEqual(await list(), [own])
  await members.leave(person)
  assert.deepEqual(await list(), [own])
})

test('the page learns whether it is alone in the workspace it names', async t => {
  const { get, join, home, person, workspace } = await setup(t)
  await home()
  const page = (extra = {}) => get('/auth/session', { 'x-legan-page-session': 'open', ...extra })
  const { factory, ...original } = await (await page()).json() as { alone: boolean; factory?: boolean }
  assert.equal(factory, true)
  assert.equal(original.alone, true)
  await join()
  assert.deepEqual(await (await page(named(workspace))).json(), { ...original, alone: false, workspace: { slug: 'studio', name: 'Studio' } })
  assert.deepEqual(await (await page(named(person))).json(), { ...original, factory })
  await needed(await page())
})

test('renaming a workspace requires its Owner and never guesses between memberships', async t => {
  const { patch, join, home, person, workspace, members } = await setup(t)
  await home()
  assert.equal((await patch()).status, 200)
  await join()
  await needed(await patch())
  assert.equal((await patch(named(workspace))).status, 403)
  await members.setRole(person, 'Admin')
  assert.equal((await patch(named(workspace))).status, 403)
  assert.equal((await patch(named(person))).status, 200)
  await members.leave(person)
  assert.equal((await patch(named(workspace))).status, 404)
})
