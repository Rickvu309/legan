import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import { test, type TestContext } from 'node:test'
import type { AccountId, Config, Module, Tx } from '../../platform/index.ts'
import { inThisOrder, NO_MIGRATIONS, testApp } from '../../platform/testing/index.ts'
import { identity, testSignIn } from '../identity/index.ts'
import { membersFor } from '../identity/testing/members.ts'
import { workspace, type WorkspaceHandle } from '../workspace/index.ts'
import { grants, type Grant, type GrantsHandle } from './index.ts'

const HOST = 'mcp.legan.test'
const ISSUER = `https://${HOST}`
const SITE = 'https://legan.test'
const CALLBACK = 'https://agent.example.com/callback'
const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
const ALL = { level: 'act', projects: 'all', repositories: 'all' } as const

type Person = Awaited<ReturnType<typeof testSignIn>>
type Said = { status: number; body: Record<string, unknown> & { error?: { code: string; message: string } } }

async function setup(t: TestContext, mcp: Partial<Config['mcp']> = {}) {
  const jobs: { ms: number; job: () => unknown }[] = []
  const held: { grants?: GrantsHandle; records?: WorkspaceHandle } = {}
  const probe: Module = {
    name: 'probe',
    migrations: NO_MIGRATIONS,
    start(_platform, use) {
      Object.assign(held, { grants: use(grants), records: use(workspace) })
      return {}
    },
  }
  const { app, platform } = await testApp([identity, workspace, grants, probe], { mcp: { mode: 'on', host: HOST, ...mcp }, every: (ms, job) => void jobs.push({ ms, job }) })
  t.after(() => platform.close())
  const { grants: connected, records } = held
  assert.ok(connected && records)

  const outside = (path: string, init: RequestInit = {}) => app.request(path, { ...init, headers: { host: HOST, ...(init.headers as Record<string, string>) } })
  const send = async (path: string, body: unknown, headers: Record<string, string>): Promise<Said> => {
    const res = await app.request(`/api/grants/${path}`, { method: 'POST', headers, body: typeof body === 'string' ? body : JSON.stringify(body) })
    return { status: res.status, body: (await res.json()) as Said['body'] }
  }
  const page = { origin: SITE, 'content-type': 'application/json' }
  let made = 0
  const person = async (email?: string, name: string | null = `Studio ${++made}`): Promise<Person> => {
    const signedIn = await testSignIn(app, platform, email)
    if (name) assert.equal((await app.request('/api/auth/workspace', { method: 'POST', headers: signedIn.headers, body: JSON.stringify({ name }) })).status, 201)
    return signedIn
  }
  const register = async (redirectUris: readonly string[] = [CALLBACK], name = 'Agent') => {
    const res = await outside('/oauth/register', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ client_name: name, redirect_uris: redirectUris }) })
    assert.equal(res.status, 201)
    return ((await res.json()) as { client_id: string }).client_id
  }
  const verifier = randomBytes(32).toString('base64url')
  const wants = (clientId: string, more: Record<string, string | null> = {}) => {
    const query = { response_type: 'code', client_id: clientId, redirect_uri: CALLBACK, code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256', state: 'a b&c', scope: 'legan:act', resource: `${ISSUER}/mcp`, ...more }
    return `?${new URLSearchParams(Object.entries(query).filter((pair): pair is [string, string] => pair[1] !== null))}`
  }
  const ask = (query: string, headers: Record<string, string> = {}) => send('ask', { query }, { ...page, ...headers })
  const asked = async (clientId: string, more: Record<string, string | null> = {}) => {
    const { status, body } = await ask(wants(clientId, more))
    assert.equal(status, 200, JSON.stringify(body))
    assert.match(String(body['ask']), /^[\w-]{43}$/)
    return String(body['ask'])
  }
  const open = (id: string, who: Person, chosen?: string) => send('open', { ask: id, workspace: chosen }, who.headers)
  const answer = (id: string, who: Person, choice: Record<string, unknown> | null) => send('answer', { ask: id, choice: choice && { workspace: who.accountId, ...choice } }, who.headers)
  const put = async (who: AccountId, collection: string, id: string, data: Record<string, unknown>, owner?: AccountId) => {
    const [result] = await records.mutate(who, 'browser', [{ mutationId: `put-${collection}-${id}`, collection, id, op: 'put', data, ...(owner && { person: owner }) }])
    assert.equal(result?.status, 'applied', collection)
  }
  const sweep = async () => { for (const { ms, job } of jobs) if (ms === HOUR) await job() }
  const count = async (table: string) => (await platform.db.query<{ n: number }>(`select count(*)::int as n from ${table}`)).rows[0]?.n
  return { app, platform, clock: platform.clock, grants: connected, outside, send, page, person, register, verifier, wants, ask, asked, open, answer, put, sweep, count }
}

const UNKNOWN = 'app_00000000000000000000000000'
const from = (address: string) => ({ 'x-legan-client-ip': address })
const codeOf = ({ status, body }: Said) => [status, body.error?.code]

test('from the discovery document to a token that is accepted: register, ask, sign in, allow, code, token', async t => {
  const c = await setup(t)
  const read = async (path: string) => (await (await c.outside(path)).json()) as Record<string, string & readonly string[]>
  const resource = await read('/.well-known/oauth-protected-resource')
  assert.deepEqual(resource['authorization_servers'], [ISSUER])
  const server = await read('/.well-known/oauth-authorization-server')
  const form = { 'content-type': 'application/x-www-form-urlencoded' }
  const at = (name: string) => new URL(String(server[name]))
  const registered = await c.outside(at('registration_endpoint').pathname, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ client_name: 'Agent', redirect_uris: [CALLBACK] }) })
  const { client_id: clientId } = (await registered.json()) as { client_id: string }

  const address = new URL(c.wants(clientId, { resource: String(resource['resource']) }), at('authorization_endpoint'))
  assert.equal(address.origin + address.pathname, `${SITE}/oauth/authorize`)
  const { body: { ask: id } } = await c.ask(address.search)
  assert.deepEqual(codeOf(await c.send('open', { ask: id }, c.page)), [401, 'unauthenticated'])

  const who = await c.person('mai@kestrel.example', 'Kestrel')
  await c.put(who.accountId, 'projects', 'portal', { name: 'Portal' })
  await c.put(who.accountId, 'workOrders', 'order', { repository: 'github.com/kestrel/portal' })
  assert.deepEqual(await c.open(String(id), who), { status: 200, body: {
    app: 'Agent', isNamed: true, returnsTo: 'https://agent.example.com', level: 'act', email: 'mai@kestrel.example',
    workspace: who.accountId, workspaces: [{ id: who.accountId, name: 'Kestrel', slug: 'kestrel', isOpen: true }],
    projects: [{ id: 'portal', name: 'Portal' }], repositories: ['github.com/kestrel/portal'],
  } })
  const { body: { to } } = await c.answer(String(id), who, { level: 'suggest', projects: ['portal'], repositories: [] })
  const back = new URL(String(to))
  assert.equal(back.origin + back.pathname, CALLBACK)
  assert.deepEqual([back.searchParams.get('state'), back.searchParams.get('iss'), [...back.searchParams.keys()]], ['a b&c', server['issuer'], ['code', 'state', 'iss']])

  const issued = await c.outside(at('token_endpoint').pathname, { method: 'POST', headers: form, body: `${new URLSearchParams({ grant_type: 'authorization_code', client_id: clientId, code: String(back.searchParams.get('code')), code_verifier: c.verifier, redirect_uri: CALLBACK })}` })
  assert.equal(issued.status, 200)
  const { access_token: token, scope } = (await issued.json()) as { access_token: string; scope: string }
  assert.equal(scope, 'legan:suggest')
  const grant: Grant | null = await c.grants.check(token)
  assert.ok(grant)
  const { id: _, ...rest } = grant
  assert.deepEqual(rest, { workspace: who.accountId, person: who.accountId, agent: 'Agent', level: 'suggest', projects: ['portal'], repositories: [] })
})

test('an unknown app, an unknown return address or either given twice stays on the page and names no address to go to', async t => {
  const c = await setup(t)
  const id = await c.register()
  const cases: [query: string, code: string][] = [
    ['', 'unknown_app'],
    [c.wants(UNKNOWN), 'unknown_app'],
    [c.wants(id) + '&client_id=other', 'unknown_app'],
    [c.wants(id, { redirect_uri: null }), 'unknown_address'],
    [c.wants(id, { redirect_uri: 'https://other.example/callback' }), 'unknown_address'],
    [c.wants(id, { redirect_uri: `${CALLBACK}/more` }), 'unknown_address'],
    [c.wants(id) + '&redirect_uri=https%3A%2F%2Fother.example', 'unknown_address'],
  ]
  for (const [query, code] of cases) {
    const said = await c.ask(query)
    assert.deepEqual([codeOf(said), Object.keys(said.body)], [[400, code], ['error']], query)
  }
  assert.equal(await c.count('grants_asks'), 0)
})

test('any other fault is told with where it goes back to and an address that carries the OAuth error and its state', async t => {
  const c = await setup(t)
  const id = await c.register()
  const cases: [more: Record<string, string | null>, error: string, twice?: string][] = [
    [{ response_type: null }, 'invalid_request'],
    [{ response_type: 'token' }, 'unsupported_response_type'],
    [{ code_challenge: null }, 'invalid_request'],
    [{ code_challenge: 'short' }, 'invalid_request'],
    [{ code_challenge_method: 'plain' }, 'invalid_request'],
    [{ code_challenge_method: null }, 'invalid_request'],
    [{ scope: 'other' }, 'invalid_scope'],
    [{ resource: 'https://other.example/mcp' }, 'invalid_target'],
    [{ state: 'a\u0000b' }, 'invalid_request'],
    [{ state: 's'.repeat(4097) }, 'invalid_request'],
    [{}, 'invalid_request', '&scope=legan%3Aread'],
  ]
  for (const [more, error, twice = ''] of cases) {
    const { status, body } = await c.ask(c.wants(id, more) + twice)
    assert.equal(status, 200, JSON.stringify(body))
    assert.deepEqual([Object.keys(body), body['returnsTo']], [['fault', 'returnsTo', 'to'], 'https://agent.example.com'])
    assert.match(String(body['fault']), /^It/)
    const back = new URL(String(body['to']))
    assert.deepEqual([back.origin + back.pathname, Object.fromEntries(back.searchParams)], [CALLBACK, { error, state: more['state'] ?? 'a b&c', iss: ISSUER }], JSON.stringify(more).slice(0, 80))
  }
  assert.equal(await c.count('grants_asks'), 0)
})

test('the answer keeps the query of a return address, and goes to this computer and to an editor as registered', async t => {
  const c = await setup(t)
  const who = await c.person()
  const addresses: [registered: string, used: string, place: string][] = [
    ['https://agent.example.com/cb?x=1%202', 'https://agent.example.com/cb?x=1%202', 'https://agent.example.com'],
    ['http://127.0.0.1/cb', 'http://127.0.0.1:51234/cb', 'http://127.0.0.1:51234'],
    ['cursor://anysphere.cursor-retrieval/oauth/callback', 'cursor://anysphere.cursor-retrieval/oauth/callback', 'cursor://anysphere.cursor-retrieval'],
  ]
  for (const [registered, used, place] of addresses) {
    const id = await c.asked(await c.register([registered]), { redirect_uri: used, state: null })
    assert.equal((await c.open(id, who)).body['returnsTo'], place)
    const { body: { to } } = await c.answer(id, who, ALL)
    assert.match(String(to).slice(used.length), /^[?&]code=[\w-]{43}&iss=https%3A%2F%2Fmcp\.legan\.test$/)
    assert.ok(String(to).startsWith(used))
  }
})

test('the highest level asked for is told, unknown ones are left out, and without a scope it is read', async t => {
  const c = await setup(t)
  const [id, who] = [await c.register(), await c.person()]
  for (const [scope, level] of [[null, 'read'], ['legan:suggest', 'suggest'], ['legan:act openid legan:read', 'act'], ['legan:read legan:suggest legan:act legan:full', 'full']] as const) {
    assert.equal((await c.open(await c.asked(id, { scope }), who)).body['level'], level)
  }
})

test('whatever level an app asks for, the person chooses any, lower or higher', async t => {
  const c = await setup(t)
  const [id, who] = [await c.register(), await c.person()]
  for (const level of ['read', 'suggest', 'act', 'full']) {
    const ask = await c.asked(id, { scope: 'legan:act' })
    assert.equal((await c.open(ask, who)).body['level'], 'act')
    assert.equal((await c.answer(ask, who, { ...ALL, level })).status, 200)
    assert.deepEqual((await c.platform.db.query('select level from grants_grants where level = $1', [level])).rows, [{ level }])
  }
})

test('every step takes only JSON from Legan’s own page, and seeing and answering take a session', async t => {
  const c = await setup(t)
  const who = await c.person()
  const id = await c.asked(await c.register())
  const bodies = { ask: { query: '' }, open: { ask: id }, answer: { ask: id, choice: { ...ALL, workspace: who.accountId } } }
  const bearer = { authorization: 'Bearer made-up' }
  for (const [path, body] of Object.entries(bodies)) {
    const { origin: _, ...unnamed } = who.headers
    for (const more of [{}, bearer]) {
      assert.deepEqual(codeOf(await c.send(path, body, { ...unnamed, ...more })), [403, 'origin_refused'], path)
      for (const origin of ['https://task.legan.test', 'https://other.example', 'null']) assert.deepEqual(codeOf(await c.send(path, body, { ...who.headers, ...more, origin })), [403, 'origin_refused'], `${path} ${origin}`)
      for (const type of ['text/plain', 'multipart/form-data; boundary=x', 'application/x-www-form-urlencoded']) assert.deepEqual(codeOf(await c.send(path, body, { ...who.headers, ...more, 'content-type': type })), [415, 'unsupported_content_type'], `${path} ${type}`)
    }
  }
  for (const path of ['open', 'answer'] as const) assert.deepEqual(codeOf(await c.send(path, bodies[path], c.page)), [401, 'unauthenticated'])
  assert.equal(await c.count('grants_grants'), 0)
})

test('a request belongs to the first person who opens it, is answered once, and a denial goes back to the app', async t => {
  const c = await setup(t)
  const id = await c.asked(await c.register())
  const [first, second] = [await c.person(), await c.person()]
  assert.deepEqual(codeOf(await c.answer(id, first, ALL)), [410, 'ask_gone'])
  assert.equal((await c.open(id, first)).status, 200)
  assert.equal((await c.open(id, first)).status, 200)
  assert.deepEqual([codeOf(await c.open(id, second)), codeOf(await c.answer(id, second, ALL))], [[410, 'ask_gone'], [410, 'ask_gone']])
  const both = await Promise.all([c.answer(id, first, null), c.answer(id, first, null)])
  const [won, lost] = both.toSorted((a, b) => a.status - b.status)
  assert.equal(won?.body['to'], `${CALLBACK}?error=access_denied&state=a+b%26c&iss=https%3A%2F%2Fmcp.legan.test`)
  assert.deepEqual(lost && codeOf(lost), [409, 'ask_answered'])
  assert.deepEqual([codeOf(await c.open(id, first)), codeOf(await c.answer(id, first, ALL))], [[409, 'ask_answered'], [409, 'ask_answered']])
  assert.equal(await c.count('grants_grants'), 0)
})

test('a request lasts 30 minutes', async t => {
  const c = await setup(t)
  const [clientId, who] = [await c.register(), await c.person()]
  const id = await c.asked(clientId)
  c.clock.advance(30 * MINUTE - 1)
  assert.equal((await c.open(id, who)).status, 200)
  c.clock.advance(1)
  assert.deepEqual([codeOf(await c.open(id, who)), codeOf(await c.answer(id, who, ALL))], [[410, 'ask_gone'], [410, 'ask_gone']])
})

test('only projects and repositories that are there can be chosen, and a refused choice leaves the request open', async t => {
  const c = await setup(t)
  const [clientId, who, other] = [await c.register(), await c.person(), await c.person()]
  await c.put(who.accountId, 'projects', 'portal', { name: 'Portal' })
  await c.put(who.accountId, 'projects', 'gone', { name: 'Gone' })
  await c.put(who.accountId, 'computers', 'mine', { repos: [{ key: 'github.com/kestrel/mine' }, { key: 'local' }] }, who.accountId)
  await c.put(who.accountId, 'computers', 'old', { repos: null }, who.accountId)
  await c.put(who.accountId, 'computers', 'theirs', { repos: [{ key: 'github.com/kestrel/theirs' }] }, other.accountId)
  await c.put(who.accountId, 'workOrders', 'one', { repository: 'github.com/kestrel/mine' })
  await c.put(who.accountId, 'workOrders', 'two', { repository: null })
  const id = await c.asked(clientId)
  const { body } = await c.open(id, who)
  assert.deepEqual(body['repositories'], ['github.com/kestrel/mine', 'local'])
  const app = c.app
  assert.equal((await app.request('/api/sync/mutations', { method: 'POST', headers: who.headers, body: JSON.stringify({ mutations: [{ mutationId: 'drop', collection: 'projects', id: 'gone', op: 'delete' }] }) })).status, 200)
  for (const choice of [{ ...ALL, projects: ['portal', 'gone'] }, { ...ALL, projects: ['made-up'] }, { ...ALL, repositories: ['github.com/kestrel/theirs'] }]) assert.deepEqual(codeOf(await c.answer(id, who, choice)), [409, 'choice_gone'])
  for (const choice of [{ ...ALL, projects: [] }, { ...ALL, level: 'owner' }, { projects: 'all', repositories: 'all' }, { ...ALL, projects: 'some' }]) assert.equal((await c.answer(id, who, choice)).status, 400)
  assert.equal((await c.answer(id, who, { level: 'full', projects: ['portal', 'portal'], repositories: ['local'] })).status, 200)
  assert.deepEqual((await c.platform.db.query('select level, projects, repositories from grants_grants')).rows, [{ level: 'full', projects: ['portal'], repositories: ['local'] }])
})

test('one address and one person each have 30 requests an hour, counted before the app is looked up', async t => {
  const c = await setup(t)
  const who = await c.person()
  const unknown = c.wants(UNKNOWN)
  for (let n = 0; n < 30; n++) assert.deepEqual(codeOf(await c.ask(unknown, from(`2001:db8:1:2::${n + 1}`))), [400, 'unknown_app'])
  const clientId = await c.register()
  assert.deepEqual(codeOf(await c.ask(c.wants(clientId), from('2001:db8:1:2:ffff::1'))), [429, 'too_many_asks'])
  assert.deepEqual(codeOf(await c.ask(c.wants(clientId), { ...who.headers, ...from('2001:db8:1:2:ffff::1') })), [429, 'too_many_asks'])
  assert.deepEqual(codeOf(await c.ask(unknown, from('2001:db8:1:3::1'))), [400, 'unknown_app'])
  for (let n = 0; n < 30; n++) assert.deepEqual(codeOf(await c.ask(unknown, { ...who.headers, ...from(`198.51.100.${n + 1}`) })), [400, 'unknown_app'])
  assert.deepEqual(codeOf(await c.ask(unknown, { ...who.headers, ...from('198.51.100.99') })), [429, 'too_many_asks'])
  assert.deepEqual(codeOf(await c.ask(unknown, from('198.51.100.99'))), [400, 'unknown_app'])
  c.clock.advance(HOUR)
  assert.deepEqual(codeOf(await c.ask(unknown, from('2001:db8:1:2::1'))), [400, 'unknown_app'])
})

test('requests without a login share 5,000 a day; past it a person who is logged in still asks, and nobody else does', async t => {
  const c = await setup(t)
  const who = await c.person()
  const query = c.wants(await c.register())
  await c.platform.db.query('insert into grants_ask_tries (created_at) select $1 from generate_series(1, 4999)', [c.clock.now()])
  assert.equal((await c.ask(query, { ...who.headers, ...from('198.51.100.7') })).status, 200)
  assert.equal((await c.ask(query, from('198.51.100.8'))).status, 200)
  assert.deepEqual(codeOf(await c.ask(query, from('198.51.100.9'))), [429, 'log_in_first'])
  assert.equal((await c.ask(query, { ...who.headers, ...from('198.51.100.7') })).status, 200)
  const kept = async () => (await c.platform.db.query<{ named: number; all: number }>('select count(*) filter (where source_hash is not null or person_id is not null)::int as named, count(*)::int as all from grants_ask_tries')).rows[0]
  await c.sweep()
  assert.deepEqual(await kept(), { named: 3, all: 5002 })
  c.clock.advance(HOUR)
  await c.sweep()
  assert.deepEqual(await kept(), { named: 0, all: 5000 })
  assert.deepEqual(codeOf(await c.ask(query)), [429, 'log_in_first'])
  c.clock.advance(DAY - HOUR)
  await c.sweep()
  assert.equal((await kept())?.all, 0)
  assert.equal((await c.ask(query)).status, 200)
})

test('a request that names no app or no address, or is malformed, is refused without being counted', async t => {
  const c = await setup(t)
  const { headers } = await c.person()
  const id = await c.register()
  const malformed = ['', c.wants(''), c.wants('other'), c.wants('https://'), c.wants(id) + '&client_id=other', c.wants(id, { redirect_uri: null }), c.wants(id, { redirect_uri: 'none' }), c.wants(id) + '&redirect_uri=other']
  for (const query of malformed) for (const more of [{}, headers]) assert.equal((await c.ask(query, more)).status, 400, query)
  assert.equal((await c.send('ask', { query: 1 }, c.page)).status, 400)
  assert.equal(await c.count('grants_ask_tries'), 0)
})

test('while agents are off, without an address of their own, or for an account not on the list, every step says that connecting isn’t open yet', async t => {
  const told = [403, 'agents_not_open']
  for (const mcp of [{ mode: 'off' }, { host: null }] as const) {
    const c = await setup(t, mcp)
    const who = await c.person()
    assert.deepEqual([codeOf(await c.ask('')), codeOf(await c.ask(c.wants(UNKNOWN), who.headers)), codeOf(await c.open('x', who)), codeOf(await c.answer('x', who, null))], [told, told, told, told])
  }
  const accounts = new Set<string>()
  const c = await setup(t, { mode: 'list', accounts })
  const [listed, unlisted] = [await c.person(), await c.person()]
  accounts.add(listed.accountId)
  const clientId = await c.register()
  const id = await c.asked(clientId)
  assert.deepEqual([codeOf(await c.ask(c.wants(clientId), unlisted.headers)), codeOf(await c.open(id, unlisted)), codeOf(await c.answer(id, unlisted, ALL))], [told, told, told])
  assert.equal(await c.count('grants_ask_tries'), 1)
  assert.equal((await c.open(id, listed)).status, 200)
})

test('an account without a workspace is told to make one, and the request waits', async t => {
  const c = await setup(t)
  const id = await c.asked(await c.register())
  const who = await c.person(undefined, null)
  assert.deepEqual(codeOf(await c.open(id, who)), [409, 'workspace_missing'])
  assert.equal((await c.app.request('/api/auth/workspace', { method: 'POST', headers: who.headers, body: JSON.stringify({ name: 'Studio' }) })).status, 201)
  assert.equal((await c.open(id, who)).status, 200)
})

test('a person of several workspaces chooses one, and is connected in that one only', async t => {
  const c = await setup(t)
  const [who, other] = [await c.person(), await c.person()]
  await membersFor(c.platform.db, other.accountId).allowSeveral()
  await membersFor(c.platform.db, other.accountId).join(who.accountId, 'Member')
  await c.put(who.accountId, 'projects', 'mine', { name: 'Mine' })
  await c.put(other.accountId, 'projects', 'theirs', { name: 'Theirs', team: null })
  await c.put(other.accountId, 'teams', 'closed', { name: 'Closed', key: 'CLO', access: 'private', members: [other.accountId] })
  await c.put(other.accountId, 'projects', 'private', { name: 'Private', team: 'closed' })
  const id = await c.asked(await c.register())
  const shown = async (chosen?: string) => {
    const { status, body } = await c.open(id, who, chosen)
    assert.equal(status, 200, JSON.stringify(body))
    return [body['workspace'], (body['workspaces'] as { id: string }[]).map(one => one.id), (body['projects'] as { id: string }[]).map(one => one.id)]
  }
  const both = [who.accountId, other.accountId]
  assert.deepEqual(await shown(), [who.accountId, both, ['mine']])
  assert.deepEqual(await shown(other.accountId), [other.accountId, both, ['theirs']])
  const elsewhere = { ...who, headers: { ...who.headers, 'x-legan-workspace': other.accountId } }
  assert.equal((await c.open(id, elsewhere)).body['workspace'], who.accountId)
  for (const projects of [['mine'], ['private']]) assert.deepEqual(codeOf(await c.answer(id, who, { ...ALL, workspace: other.accountId, projects })), [409, 'choice_gone'])
  assert.equal((await c.answer(id, who, { ...ALL, workspace: other.accountId, projects: ['theirs'] })).status, 200)
  assert.deepEqual((await c.platform.db.query('select account_id, person_id, projects from grants_grants')).rows, [{ account_id: other.accountId, person_id: who.accountId, projects: ['theirs'] }])
})

test('a workspace the person is not in, is a Guest of or was removed from can’t be connected, and the request stays theirs to answer', async t => {
  const c = await setup(t)
  const [who, other, stranger] = [await c.person(), await c.person(), await c.person()]
  const members = membersFor(c.platform.db, other.accountId)
  await members.allowSeveral()
  await members.join(who.accountId, 'Member')
  const id = await c.asked(await c.register())
  const refused = async (chosen: string) => assert.deepEqual([codeOf(await c.open(id, who, chosen)), codeOf(await c.answer(id, who, { ...ALL, workspace: chosen }))], [[409, 'workspace_gone'], [409, 'workspace_gone']], chosen)
  assert.equal((await c.open(id, who, other.accountId)).status, 200)
  await members.setRole(who.accountId, 'Guest')
  await refused(other.accountId)
  assert.deepEqual(((await c.open(id, who)).body['workspaces'] as { id: string }[]).map(one => one.id), [who.accountId])
  await members.leave(who.accountId)
  for (const chosen of [other.accountId, stranger.accountId, 'acct_00000000000000000000000000']) await refused(chosen)
  assert.equal(await c.count('grants_grants'), 0)
  assert.equal((await c.answer(id, who, ALL)).status, 200)
})

for (const [what, end] of [
  ['leaves', (members, person) => members.leave(person)],
  ['becomes a Guest', (members, person) => members.setRole(person, 'Guest')],
] satisfies [string, (members: ReturnType<typeof membersFor>, person: AccountId) => Promise<unknown>][]) {
  test(`a person who ${what} while the answer is on its way gets no connection`, async t => {
    const c = await setup(t)
    const [who, other] = [await c.person(), await c.person()]
    const members = membersFor(c.platform.db, other.accountId)
    await members.allowSeveral()
    await members.join(who.accountId, 'Member')
    const id = await c.asked(await c.register())
    assert.equal((await c.open(id, who, other.accountId)).status, 200)
    const [said] = await inThisOrder(c.platform, tx => end(membersFor(tx, other.accountId), who.accountId), [
      () => c.answer(id, who, { ...ALL, workspace: other.accountId }),
    ])
    assert.deepEqual(codeOf(said as Said), [409, 'workspace_gone'])
    assert.equal(await c.count('grants_grants'), 0)
    assert.equal((await c.answer(id, who, null)).status, 200)
  })
}

test('a workspace that isn’t open says so beside one that is, and the open one is shown first', async t => {
  const accounts = new Set<string>()
  const c = await setup(t, { mode: 'list', accounts })
  const [who, other] = [await c.person(), await c.person()]
  await membersFor(c.platform.db, other.accountId).allowSeveral()
  await membersFor(c.platform.db, other.accountId).join(who.accountId, 'Admin')
  accounts.add(other.accountId)
  const id = await c.asked(await c.register())
  const { body } = await c.open(id, who)
  assert.deepEqual([body['workspace'], (body['workspaces'] as { id: string; isOpen: boolean }[]).map(one => [one.id, one.isOpen])], [other.accountId, [[who.accountId, false], [other.accountId, true]]])
  assert.deepEqual([codeOf(await c.open(id, who, who.accountId)), codeOf(await c.answer(id, who, ALL))], [[409, 'workspace_gone'], [409, 'workspace_gone']])
  assert.equal((await c.answer(id, who, { ...ALL, workspace: other.accountId })).status, 200)
})

test('an answer waits for a change of role on its way, and a Guest gets no connection', async t => {
  const c = await setup(t)
  const [who, other] = [await c.person(), await c.person()]
  const members = membersFor(c.platform.db, other.accountId)
  await members.allowSeveral()
  await members.join(who.accountId, 'Member')
  const id = await c.asked(await c.register())
  assert.equal((await c.open(id, who, other.accountId)).status, 200)
  const becomesGuest = async (tx: Tx) => {
    const changing = membersFor(tx, other.accountId)
    assert.equal(await changing.availableForChange(who.accountId), true)
    await changing.setRole(who.accountId, 'Guest')
  }
  const [said] = await inThisOrder(c.platform, becomesGuest, [() => c.answer(id, who, { ...ALL, workspace: other.accountId })])
  assert.deepEqual(codeOf(said as Said), [409, 'workspace_gone'])
  assert.equal(await c.count('grants_grants'), 0)
})

test('no step may be kept by the browser, neither what it says nor what it refuses', async t => {
  const c = await setup(t)
  const who = await c.person()
  const id = await c.asked(await c.register())
  const kept = async (path: string, body: unknown) => {
    const res = await c.app.request(`/api/grants/${path}`, { method: 'POST', headers: who.headers, body: JSON.stringify(body) })
    return [path, res.status, res.headers.get('cache-control')]
  }
  assert.deepEqual([await kept('ask', { query: '' }), await kept('open', { ask: id }), await kept('answer', { ask: id, choice: null })],
    [['ask', 400, 'no-store'], ['open', 200, 'no-store'], ['answer', 200, 'no-store']])
})

const longest = (count: number, chars: number) => Array.from({ length: count }, (_, n) => String(n).padEnd(chars, '\u3042'))

test('150 projects and 150 repositories with the longest names fit in one answer, and one more or a longer one is refused', async t => {
  const c = await setup(t)
  const who = await c.person()
  const id = await c.asked(await c.register())
  await c.open(id, who)
  const answer = (projects: 'all' | string[], repositories: string[]) => c.answer(id, who, { level: 'read', projects, repositories })
  assert.deepEqual(codeOf(await answer(longest(150, 200), longest(150, 300))), [409, 'choice_gone'])
  for (const [projects, repositories] of [[longest(151, 200), []], ['all', longest(151, 300)], [longest(1, 201), []], ['all', longest(1, 301)]] as const) {
    assert.equal((await answer(projects === 'all' ? 'all' : [...projects], [...repositories])).status, 400)
  }
})

test('a repository that a work order names in 300 characters can be chosen', async t => {
  const c = await setup(t)
  const who = await c.person()
  const [repository] = longest(1, 300)
  await c.put(who.accountId, 'workOrders', 'order', { title: 'Order', repository })
  const id = await c.asked(await c.register())
  assert.deepEqual((await c.open(id, who)).body['repositories'], [repository])
  assert.equal((await c.answer(id, who, { level: 'act', projects: 'all', repositories: [repository] })).status, 200)
})

test('an app without a name is shown by its host, and the page is told that this is no name', async t => {
  const c = await setup(t)
  const who = await c.person()
  const { body } = await c.open(await c.asked(await c.register([CALLBACK], '\u200b')), who)
  assert.deepEqual([body['app'], body['isNamed']], ['agent.example.com', false])
})

test('the consent page opened directly gives the same message for a closed workspace', async t => {
  const messages = []
  for (const mode of ['off', 'list'] as const) {
    const c = await setup(t, { mode, accounts: new Set() })
    const who = await c.person()
    messages.push(codeOf(await c.ask('', who.headers)))
  }
  assert.deepEqual(messages[0], messages[1])
})
