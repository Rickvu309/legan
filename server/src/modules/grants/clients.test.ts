import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { Hono } from 'hono'
import { migrate, newId, startModules, type Db, type Env } from '../../platform/index.ts'
import { inThisOrder, testApp, testPlatform } from '../../platform/testing/index.ts'
import { identity } from '../identity/index.ts'
import { workspace } from '../workspace/index.ts'
import { createDocuments } from './cimd.ts'
import { createApps } from './clients.ts'
import { grants } from './index.ts'
import { createStore } from './store.ts'

const HOST = 'mcp.legan.test'
const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
const CALLBACK = 'https://agent.example.com/callback'
const FIRST = '198.51.100.7'
const FULL = [429, { error: 'temporarily_unavailable' }]

type Said = { status: number; body: Record<string, unknown>; headers: Headers }

async function setup(t: TestContext, within: (db: Db) => Db = db => db) {
  const jobs: { ms: number; job: () => unknown }[] = []
  const platform = await testPlatform({ mcp: { mode: 'on', host: HOST }, every: (ms, job) => void jobs.push({ ms, job }) })
  t.after(() => platform.close())
  const modules = [identity, workspace, grants]
  await migrate(platform.db, modules)
  const app = new Hono<Env>()
  app.use((c, next) => {
    c.set('log', platform.log)
    return next()
  })
  startModules(modules, { ...platform, db: within(platform.db) }).at(-1)?.direct?.(app)
  const send = async (body: string, from: string | null = FIRST): Promise<Said> => {
    const res = await app.request('/oauth/register', { method: 'POST', headers: { 'content-type': 'application/json', ...(from && { 'x-real-ip': from }) }, body })
    return { status: res.status, body: (await res.json()) as Record<string, unknown>, headers: res.headers }
  }
  const broken = async () => {
    const body = new ReadableStream({ start: controller => controller.error(new Error('The connection broke.')) })
    const res = await app.request('/oauth/register', { method: 'POST', body, duplex: 'half' } as RequestInit)
    return { status: res.status, body: (await res.json()) as unknown }
  }
  const register = (metadata: unknown = {}, from: string | null = FIRST) => send(JSON.stringify({ redirect_uris: [CALLBACK], ...(metadata as object) }), from)
  const registered = async (metadata?: unknown) => {
    const { status, body } = await register(metadata, `${Math.random()}`)
    assert.equal(status, 201, JSON.stringify(body))
    return body as { client_id: string; client_name?: string; redirect_uris: string[] }
  }
  const sweep = async () => { for (const { ms, job } of jobs) if (ms === HOUR) await job() }
  const rows = async () => (await platform.db.query<{ id: string; name: string | null; is_from: boolean }>('select id, name, source_hash is not null as is_from from grants_clients order by created_at, id')).rows
  const seed = (count: number) => platform.db.query("insert into grants_clients (id, redirect_uris, created_at) select 'seed-' || n, array[$1], $2 from generate_series(1, $3::int) n", [CALLBACK, platform.clock.now(), count])
  const store = createStore(platform, { workspaceToStore: async (_tx, account) => account, isReaderIn: async () => true })
  const reader = { workspace: newId('acct'), person: newId('acct') }
  const ask = (clientId: string) => store.ask({ clientId, agent: 'Agent', redirectUri: CALLBACK, resource: `https://${HOST}/mcp`, level: 'read', state: null }, 'c'.repeat(43))
  const answer = async (clientId: string, isAllowed: boolean) => {
    const id = await ask(clientId)
    await store.openAsk(id, reader)
    assert.ok(await store.answerAsk(id, reader, isAllowed ? { level: 'read', projects: 'all', repositories: 'all' } : null))
  }
  return { ask, answer, platform, clock: platform.clock, apps: createApps(platform, createDocuments(platform, () => true)), send, broken, register, registered, sweep, rows, seed }
}

const told = ({ status, body }: Said) => [status, body]

test('an app registers without a secret, whatever way to sign in it asks for', async t => {
  const c = await setup(t)
  for (const more of [{}, { token_endpoint_auth_method: 'client_secret_basic', grant_types: ['client_credentials'], client_secret: 'made-up' }]) {
    const { status, body, headers } = await c.register({ client_name: 'Cursor', ...more })
    const { client_id: id, ...rest } = body
    assert.match(String(id), /^app_[0-9A-Z]{26}$/)
    assert.deepEqual([status, headers.get('cache-control'), rest], [201, 'no-store', {
      client_id_issued_at: c.clock.now().getTime() / 1000,
      client_name: 'Cursor',
      redirect_uris: [CALLBACK],
      token_endpoint_auth_method: 'none',
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
    }])
    assert.deepEqual(await c.apps.known(String(id), CALLBACK), { agent: 'Cursor' })
  }
})

const TAKEN = [CALLBACK, 'https://agent.example.com:8443/cb?x=1', 'http://localhost/callback', 'http://127.0.0.1:8123/cb', 'http://[::1]:8123/cb', 'cursor://anysphere.cursor-retrieval/oauth/callback', 'vscode://vscode.git/callback']
const DROPPED = [
  'https:agent.example.com/cb', 'https:/agent.example.com/cb', 'https:///agent.example.com/cb', 'http:localhost/cb', 'https://%2a.example.com/cb', 'https://agent%2eexample.com/cb', 'http://%6cocalhost/cb', 'cursor://%61gent/cb',
  'javascript:alert(1)', 'javascript://localhost/%0aalert(1)', 'data:text/html,hello', 'file:///etc/hosts', 'about:blank', 'other://agent/cb', 'cursor:callback',
  'https://*.example.com/cb', 'https://agent.example.com/*', 'https://agent.example.com/cb#top', 'https://agent.example.com/cb#', 'https://user@agent.example.com/cb', 'https://user:secret@agent.example.com/cb', 'cursor://user@agent/cb',
  'http://agent.example.com/cb', 'http://localhost.example.com/cb', 'http://10.0.0.5/cb', 'http://0.0.0.0/cb',
  'https://agent.example.com/a b', 'https://agent.example.com/\u0000', 'https://agent.example.com\\@other.example/cb', ' https://agent.example.com/cb', 'https://agént.example.com/cb', `https://agent.example.com/${'a'.repeat(2048)}`, '/callback', '', 7, null, {},
]

test('a return address is https, this computer, Cursor or VS Code, and a bad one is dropped while the rest is registered', async t => {
  const c = await setup(t)
  assert.deepEqual((await c.registered({ redirect_uris: TAKEN })).redirect_uris, TAKEN)
  for (const bad of DROPPED) {
    assert.deepEqual((await c.registered({ redirect_uris: [bad, CALLBACK] })).redirect_uris, [CALLBACK], String(bad))
    assert.deepEqual(told(await c.register({ redirect_uris: [bad] })), [400, { error: 'invalid_redirect_uri' }], String(bad))
  }
})

test('a registration without a return address, with too many or without a form gets an OAuth error and leaves nothing', async t => {
  const c = await setup(t)
  for (const addresses of [[], undefined, null, CALLBACK]) assert.deepEqual(told(await c.register({ redirect_uris: addresses })), [400, { error: 'invalid_redirect_uri' }])
  assert.deepEqual(told(await c.register({ redirect_uris: Array.from({ length: 11 }, () => CALLBACK) })), [400, { error: 'invalid_client_metadata' }])
  for (const body of ['', '{', '[]', 'null', '"text"', 'redirect_uris=x']) assert.deepEqual(told(await c.send(body)), [400, { error: 'invalid_client_metadata' }], body)
  assert.deepEqual(await c.rows(), [])
})

test('a body that breaks off gets an OAuth error', async t => {
  const c = await setup(t)
  const { status, body } = await c.broken()
  assert.deepEqual([status, body], [400, { error: 'invalid_client_metadata' }])
})

test('a name is plain text of at most 80 characters, and an app without one is named by where it returns to', async t => {
  const c = await setup(t)
  const names: [given: unknown, kept: string | undefined][] = [
    ['  My\n\tagent  ', 'My agent'],
    ['a\u0000b\u202ec\u200bd\ud800', 'abcd'],
    ['<b>Agent</b>', '<b>Agent</b>'],
    ['n'.repeat(5000), 'n'.repeat(80)],
    [`${'n'.repeat(79)}🚀`, 'n'.repeat(79)],
    ['\u200b \u202e', undefined],
    ...['\u3164', '\uffa0', '\u115f', '\u2800', '\u034f', '\ufe0f'].flatMap((one): [string, string | undefined][] => [[one.repeat(3), undefined], [`Cur${one.repeat(3)}sor ${one} app${one}`, 'Cursor app']]),
    [7, undefined],
  ]
  for (const [given, kept] of names) assert.equal((await c.registered({ client_name: given })).client_name, kept, JSON.stringify(given))
  const { client_id: id } = await c.registered({ redirect_uris: ['http://localhost/callback'] })
  assert.deepEqual(await c.apps.known(id, 'http://localhost:54321/callback'), { agent: 'localhost:54321' })
})

test('one caller registers 10 apps an hour', async t => {
  const c = await setup(t)
  for (let n = 0; n < 10; n++) assert.equal((await c.register()).status, 201)
  assert.deepEqual(told(await c.register()), FULL)
  assert.equal((await c.register({}, '2001:db8:0:1::')).status, 201)
  c.clock.advance(HOUR - 1)
  await c.sweep()
  assert.equal((await c.register()).status, 429)
  c.clock.advance(1)
  assert.equal((await c.register()).status, 201)
})

test('the networks of one IPv6 range register 40 apps an hour together', async t => {
  const c = await setup(t)
  for (let n = 0; n < 40; n++) assert.equal((await c.register({}, `2001:db8:0:${n % 5}::`)).status, 201)
  assert.deepEqual(told(await c.register({}, '2001:db8:0:9::')), FULL)
  for (const other of ['2001:db8:1:0::', FIRST]) assert.equal((await c.register({}, other)).status, 201)
  c.clock.advance(HOUR - 1)
  await c.sweep()
  assert.equal((await c.register({}, '2001:db8:0:9::')).status, 429)
  c.clock.advance(1)
  assert.equal((await c.register({}, '2001:db8:0:9::')).status, 201)
})

test('callers whose address is not known are counted only for the day', async t => {
  const c = await setup(t)
  for (let n = 0; n < 11; n++) assert.equal((await c.register({}, null)).status, 201)
  assert.equal((await c.rows()).some(row => row.is_from), false)
  await c.seed(988)
  c.clock.advance(MINUTE)
  assert.equal((await c.register({}, null)).status, 201)
  assert.deepEqual(told(await c.register({}, null)), FULL)
})

test('through the door an IPv6 network is one caller', async t => {
  const { app, platform } = await testApp([identity, workspace, grants], { mcp: { mode: 'on', host: HOST } })
  t.after(() => platform.close())
  const from = async (ip: string) => {
    platform.clock.advance(60_000)
    return (await app.request('/oauth/register', { method: 'POST', headers: { host: HOST, 'content-type': 'application/json', 'x-real-ip': ip }, body: JSON.stringify({ redirect_uris: [CALLBACK] }) })).status
  }
  for (let n = 1; n <= 10; n++) assert.equal(await from(`2001:db8:0:1::${n}`), 201)
  assert.equal(await from('2001:db8:0:1:ffff::1'), 429)
  assert.equal(await from('2001:db8:0:2::1'), 201)
})

test('two registrations at the same moment do not pass the limit together', async t => {
  const c = await setup(t)
  for (let n = 0; n < 9; n++) await c.register()
  const said = (await inThisOrder(c.platform, tx => tx.query("select pg_advisory_xact_lock(hashtextextended('grants:register', 0))"), [() => c.register(), () => c.register()])) as Said[]
  assert.deepEqual(said.map(({ status }) => status), [201, 429])
})

test('all callers together register 60 apps a minute, and only those that were registered count', async t => {
  const c = await setup(t)
  for (let n = 0; n < 100; n++) assert.equal((await c.send('{}', `198.51.100.${n}`)).status, 400)
  for (let n = 0; n < 12; n++) await c.register({}, FIRST)
  await c.seed(49)
  assert.equal((await c.register({}, '198.51.100.8')).status, 201)
  assert.deepEqual(told(await c.register({}, '198.51.100.9')), FULL)
  c.clock.advance(MINUTE)
  assert.equal((await c.register({}, '198.51.100.9')).status, 201)
})

test('past 1,000 apps of one day a new one takes the place of the oldest that nobody used within an hour', async t => {
  const c = await setup(t)
  await c.seed(999)
  c.clock.advance(MINUTE)
  assert.equal((await c.register()).status, 201)
  assert.deepEqual(told(await c.register({}, '198.51.100.8')), FULL)
  c.clock.advance(HOUR - MINUTE - 1)
  assert.equal((await c.register({}, '198.51.100.8')).status, 429)
  c.clock.advance(1)
  assert.equal((await c.register({}, '198.51.100.8')).status, 201)
  const kept = (await c.rows()).map(({ id }) => id)
  assert.deepEqual([kept.length, kept.includes('seed-1'), kept.includes('seed-2')], [1000, false, true])
  c.clock.advance(DAY)
  assert.equal((await c.register()).status, 201)
  assert.equal((await c.rows()).length, 1001)
})

test('an app that waits for an answer or has a connection keeps its place, and a new one is refused when no other is left', async t => {
  const c = await setup(t)
  const [waiting, connected, left] = [await c.registered(), await c.registered(), await c.registered()].map(one => one.client_id)
  assert.ok(waiting && connected && left)
  await c.answer(connected, true)
  await c.ask(left)
  await c.seed(997)
  c.clock.advance(HOUR)
  await c.ask(waiting)
  assert.equal((await c.register()).status, 201)
  assert.deepEqual([await c.apps.isKnown(waiting), await c.apps.isKnown(connected), await c.apps.isKnown(left), (await c.rows()).length], [true, true, false, 1000])
  await c.platform.db.query("update grants_clients set created_at = $1 where id like 'seed-%'", [new Date(c.clock.now().getTime() - 10 * MINUTE)])
  assert.deepEqual(told(await c.register()), FULL)
  assert.deepEqual([await c.apps.isKnown(waiting), await c.apps.isKnown(connected)], [true, true])
})

test('a registration nobody approved goes after 30 days, one that was approved or is being asked about stays, and the caller is forgotten after an hour', async t => {
  const c = await setup(t)
  const [unused, denied, approved, open] = [await c.registered(), await c.registered(), await c.registered(), await c.registered()].map(one => one.client_id)
  assert.ok(unused && denied && approved && open)
  await c.answer(denied, false)
  await c.answer(approved, true)
  await c.platform.db.query('update grants_grants set generation = 1, connected_at = created_at')
  c.clock.advance(HOUR - 1)
  await c.sweep()
  assert.deepEqual((await c.rows()).map(row => row.is_from), [true, true, true, true])
  c.clock.advance(1)
  await c.sweep()
  assert.deepEqual((await c.rows()).map(row => row.is_from), [false, false, false, false])
  c.clock.advance(30 * DAY - HOUR - 1)
  await c.ask(open)
  await c.sweep()
  assert.equal((await c.rows()).length, 4)
  c.clock.advance(1)
  await c.sweep()
  assert.deepEqual((await c.rows()).map(({ id }) => id).toSorted(), [approved, open].toSorted())
  assert.equal(await c.apps.known(unused, CALLBACK), 'unknown_app')
  c.clock.advance(HOUR)
  await c.sweep()
  assert.deepEqual((await c.rows()).map(({ id }) => id), [approved])
})

const atAsks = (first: () => Promise<unknown>) => (db: Db): Db => ({
  ...db,
  async query(sql, params) {
    if (sql.startsWith('delete from grants_asks')) await first()
    return db.query(sql, params)
  },
})

test('an app goes in the same sweep as its last ask, however long the asks take', async t => {
  const c = await setup(t, atAsks(() => sleep(100)))
  const { client_id: clientId } = await c.registered()
  c.clock.advance(30 * DAY - HOUR / 2)
  await c.ask(clientId)
  c.clock.advance(HOUR / 2)
  await c.sweep()
  assert.deepEqual(await c.rows(), [])
})

test('a fault while the asks are swept reaches whoever runs the sweep', async t => {
  const c = await setup(t, atAsks(async () => { throw new Error('The database is away.') }))
  await assert.rejects(c.sweep(), /The database is away/)
})

const USED: [what: string, registered: string, used: string, isKnown: boolean][] = [
  ['the same address', CALLBACK, CALLBACK, true],
  ['another path', CALLBACK, 'https://agent.example.com/other', false],
  ['https at another port', CALLBACK, 'https://agent.example.com:8443/callback', false],
  ['Cursor at another path', 'cursor://agent/a', 'cursor://agent/b', false],
  ['localhost at any port', 'http://localhost/cb', 'http://localhost:54321/cb', true],
  ['127.0.0.1 at another port', 'http://127.0.0.1:8123/cb', 'http://127.0.0.1:9999/cb', true],
  ['[::1] without its port', 'http://[::1]:8123/cb', 'http://[::1]/cb', true],
  ['localhost with another query', 'http://localhost/cb?x=1', 'http://localhost:5000/cb?x=2', false],
  ['localhost at another path', 'http://localhost/cb', 'http://localhost:5000/other', false],
  ['localhost as 127.0.0.1', 'http://localhost/cb', 'http://127.0.0.1:5000/cb', false],
  ['localhost over https', 'http://localhost/cb', 'https://localhost:5000/cb', false],
  ['localhost with a hash', 'http://localhost/cb', 'http://localhost:5000/cb#', false],
  ['localhost with a user name', 'http://localhost/cb', 'http://user@localhost:5000/cb', false],
  ['no address', 'http://localhost/cb', 'localhost:5000/cb', false],
]

test('an app may return only to an address it registered, on this computer at any port', async t => {
  const c = await setup(t)
  for (const [what, address, used, isKnown] of USED) {
    const { client_id: id } = await c.registered({ client_name: 'Agent', redirect_uris: [address] })
    assert.deepEqual(await c.apps.known(id, used), isKnown ? { agent: 'Agent' } : 'unknown_address', what)
  }
  for (const id of [newId('app'), 'app', '', '\u0000', 'http://agent.example.com/client.json', 'https://127.0.0.1/client.json']) assert.equal(await c.apps.known(id, CALLBACK), 'unknown_app', id)
})
