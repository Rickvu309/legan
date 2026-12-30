import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import { test, type TestContext } from 'node:test'
import { Hono } from 'hono'
import { DatabaseTimeout, migrate, newId, startModules, type Db, type Env } from '../../platform/index.ts'
import { inThisOrder, testPlatform } from '../../platform/testing/index.ts'
import { identity } from '../identity/index.ts'
import { workspace } from '../workspace/index.ts'
import { grants } from './index.ts'
import { createStore, type Grant } from './store.ts'

const OWN = 'https://mcp.legan.test/mcp'
const CALLBACK = 'http://127.0.0.1:8123/callback'
const APP = 'app-one'
const SECOND = 1000
const MINUTE = 60 * SECOND
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
const TABLES = ['grants_clients', 'grants_asks', 'grants_grants', 'grants_codes', 'grants_tokens']

type Fields = Record<string, string>
type Said = { status: number; body: Fields; headers: Headers }
type Pair = { access: string; refresh: string }

const sha256 = (value: string) => createHash('sha256').update(value).digest()
const challengeOf = (verifier: string) => sha256(verifier).toString('base64url')
const pairOf = ({ status, body }: Said): Pair => {
  assert.equal(status, 200, JSON.stringify(body))
  assert.ok(body['access_token'] && body['refresh_token'])
  return { access: body['access_token'], refresh: body['refresh_token'] }
}
const refusedWith = ({ status, body }: Said, error: string) => assert.deepEqual([status, body], [400, { error }])

async function setup(t: TestContext) {
  const platform = await testPlatform()
  t.after(() => platform.close())
  await migrate(platform.db, [identity, workspace, grants])
  const broken: { error?: Error } = {}
  const asked: string[] = []
  const jobs: { ms: number; job: () => unknown; atOnce: boolean }[] = []
  const heard = <T>(what: string, ask: () => Promise<T>) => {
    asked.push(what)
    return broken.error ? Promise.reject(broken.error) : ask()
  }
  const db: Db = {
    ...platform.db,
    query: (sql, params) => heard(sql, () => platform.db.query(sql, params)),
    tx: (fn, limits) => heard('begin', () => platform.db.tx(fn, limits)),
  }
  const started = {
    ...platform,
    db,
    config: { ...platform.config, mcp: { mode: 'on' as const, accounts: new Set<string>(), host: 'mcp.legan.test' } },
    every: (ms: number, job: () => unknown, options?: { atOnce?: boolean }) => void jobs.push({ ms, job, atOnce: options?.atOnce ?? false }),
  }
  const app = new Hono<Env>()
  app.use((c, next) => {
    c.set('log', platform.log)
    return next()
  })
  const handle = startModules([identity, workspace, grants], started).at(-1)
  handle?.direct?.(app)
  const askedAtStart = [...asked]

  const { clock } = platform
  const store = createStore(platform)
  const reader = { workspace: newId('acct'), person: newId('acct') }
  const post = async (path: string, body: string, type = 'application/x-www-form-urlencoded'): Promise<Said> => {
    const res = await app.request(path, { method: 'POST', headers: { 'content-type': type }, body })
    return { status: res.status, body: (await res.json()) as Fields, headers: res.headers }
  }
  const send = (path: string, fields: Fields) => post(path, new URLSearchParams(fields).toString())

  const ask = (verifier: string) => store.ask({ clientId: APP, agent: 'Stand-in', redirectUri: CALLBACK, resource: OWN, level: 'act', state: 'state-1' }, challengeOf(verifier))
  const allowed = async (choice: Pick<Grant, 'level' | 'projects' | 'repositories'> = { level: 'act', projects: 'all', repositories: 'all' }, verifier = randomBytes(32).toString('base64url')) => {
    const id = await ask(verifier)
    await store.openAsk(id, reader)
    const answer = await store.answerAsk(id, reader, choice)
    assert.ok(answer && answer !== 'answered' && answer.code)
    return { code: answer.code, verifier }
  }
  const exchange = ({ code, verifier }: { code: string; verifier: string }, more: Fields = {}) =>
    send('/oauth/token', { grant_type: 'authorization_code', code, code_verifier: verifier, client_id: APP, redirect_uri: CALLBACK, ...more })
  const refresh = (token: string, more: Fields = {}) => send('/oauth/token', { grant_type: 'refresh_token', refresh_token: token, client_id: APP, ...more })
  const revoke = (token: string) => send('/oauth/revoke', { token })
  const connect = async () => pairOf(await exchange(await allowed()))
  const works = async (token: string) => (await store.byAccess(token, OWN)) !== null
  const holdConnections = (jobsInOrder: ReadonlyArray<() => Promise<Said>>) =>
    inThisOrder(platform, tx => tx.query('select id from grants_grants order by id for update'), jobsInOrder) as Promise<Said[]>
  const count = async (table: string) => (await platform.db.query<{ n: number }>(`select count(*)::int as n from ${table}`)).rows[0]?.n
  const connections = async () => (await platform.db.query<{ generation: number; ended: boolean }>('select generation, ended_at is not null as ended from grants_grants order by id')).rows
  return { platform, clock, store, reader, broken, askedAtStart, jobs, post, send, ask, allowed, exchange, refresh, revoke, connect, works, holdConnections, count, connections }
}

test('a code becomes a pair of tokens for the person, workspace, level and places that were allowed', async t => {
  const c = await setup(t)
  const said = await c.exchange(await c.allowed({ level: 'suggest', projects: ['portal'], repositories: [] }), { resource: OWN })
  const { access } = pairOf(said)
  assert.deepEqual([said.body['token_type'], said.body['expires_in'], said.body['scope'], said.headers.get('cache-control')], ['Bearer', 3600, 'legan:suggest', 'no-store'])
  const grant = await c.store.byAccess(access, OWN)
  assert.ok(grant)
  assert.deepEqual(grant, { id: grant.id, ...c.reader, agent: 'Stand-in', level: 'suggest', projects: ['portal'], repositories: [] })
})

test('an ask lives 30 minutes, belongs to the first person who opens it and is answered once', async t => {
  const c = await setup(t)
  const choice = { level: 'read', projects: 'all', repositories: 'all' } as const
  const other = { workspace: newId('acct'), person: newId('acct') }
  const id = await c.ask('v'.repeat(43))
  assert.equal(await c.store.answerAsk(id, c.reader, choice), null)
  c.clock.advance(30 * MINUTE - 1)
  assert.deepEqual(await c.store.openAsk(id, c.reader), { clientId: APP, agent: 'Stand-in', redirectUri: CALLBACK, resource: OWN, level: 'act', state: 'state-1', answered: false })
  assert.equal(await c.store.openAsk(id, other), null)
  assert.equal(await c.store.answerAsk(id, other, choice), null)
  assert.deepEqual(await c.store.answerAsk(id, c.reader, null), { redirectUri: CALLBACK, state: 'state-1', code: null })
  assert.equal(await c.store.answerAsk(id, c.reader, choice), 'answered')
  assert.equal((await c.store.openAsk(id, c.reader))?.answered, true)
  assert.equal(await c.count('grants_grants'), 0)

  const late = await c.ask('v'.repeat(43))
  await c.store.openAsk(late, c.reader)
  c.clock.advance(30 * MINUTE)
  assert.equal(await c.store.openAsk(late, c.reader), null)
  assert.equal(await c.store.answerAsk(late, c.reader, choice), null)
})

test('a code lives 60 seconds', async t => {
  const c = await setup(t)
  const [first, second] = [await c.allowed(), await c.allowed()]
  c.clock.advance(MINUTE - 1)
  pairOf(await c.exchange(first))
  c.clock.advance(1)
  refusedWith(await c.exchange(second), 'invalid_grant')
})

test('a code is tied to the app, the return address, the resource and the challenge, and a refused try does not use it up', async t => {
  const c = await setup(t)
  const allowed = await c.allowed()
  refusedWith(await c.exchange(allowed, { client_id: 'app-two' }), 'invalid_grant')
  refusedWith(await c.exchange(allowed, { redirect_uri: 'http://127.0.0.1:8123/other' }), 'invalid_grant')
  refusedWith(await c.exchange(allowed, { code_verifier: 'w'.repeat(43) }), 'invalid_grant')
  refusedWith(await c.exchange(allowed, { code: 'unknown' }), 'invalid_grant')
  assert.equal(await c.store.exchange({ ...allowed, clientId: APP, redirectUri: CALLBACK }, 'https://mcp.other.test/mcp'), null)
  pairOf(await c.exchange(allowed))
})

test('a verifier has 43 to 128 characters', async t => {
  const c = await setup(t)
  for (const [length, status] of [[42, 400], [43, 200], [128, 200], [129, 400]] as const) assert.equal((await c.exchange(await c.allowed(undefined, 'a'.repeat(length)))).status, status, String(length))
})

test('a second use of a code ends the connection, also long after its 60 seconds', async t => {
  const c = await setup(t)
  for (const wait of [0, 2 * HOUR]) {
    const allowed = await c.allowed()
    const first = pairOf(await c.exchange(allowed))
    c.clock.advance(wait)
    const { access, refresh } = pairOf(await c.refresh(first.refresh))
    await c.store.sweep()
    refusedWith(await c.exchange(allowed), 'invalid_grant')
    assert.equal(await c.works(access), false)
    refusedWith(await c.refresh(refresh), 'invalid_grant')
  }
  assert.deepEqual((await c.connections()).map(one => one.ended), [true, true])
})

test('two uses of one code at the same moment give tokens once, and those end', async t => {
  const c = await setup(t)
  const allowed = await c.allowed()
  const [first, second] = await c.holdConnections([() => c.exchange(allowed), () => c.exchange(allowed)])
  assert.ok(first && second)
  const { access, refresh } = pairOf(first)
  refusedWith(second, 'invalid_grant')
  assert.equal(await c.works(access), false)
  refusedWith(await c.refresh(refresh), 'invalid_grant')
  assert.deepEqual(await c.connections(), [{ generation: 1, ended: true }])
})

test('an access token lives 1 hour, and a refresh token is not one', async t => {
  const c = await setup(t)
  const { access, refresh } = await c.connect()
  assert.equal(await c.works(refresh), false)
  assert.equal(await c.works('unknown'), false)
  assert.equal(await c.store.byAccess(access, 'https://mcp.other.test/mcp'), null)
  c.clock.advance(HOUR - 1)
  assert.equal(await c.works(access), true)
  c.clock.advance(1)
  assert.equal(await c.works(access), false)
})

test('a refresh token lives 60 days from its last use', async t => {
  const c = await setup(t)
  const first = await c.connect()
  c.clock.advance(60 * DAY - 1)
  const second = pairOf(await c.refresh(first.refresh))
  c.clock.advance(60 * DAY - 1)
  await c.store.sweep()
  const third = pairOf(await c.refresh(second.refresh))
  c.clock.advance(60 * DAY)
  refusedWith(await c.refresh(third.refresh), 'invalid_grant')
})

test('a refresh token is replaced at each use, the old one works 60 more seconds, and a later use ends the connection', async t => {
  const c = await setup(t)
  const first = await c.connect()
  const second = pairOf(await c.refresh(first.refresh))
  assert.equal(new Set([first.access, first.refresh, second.access, second.refresh]).size, 4)
  c.clock.advance(MINUTE - 1)
  const again = pairOf(await c.refresh(first.refresh))
  assert.deepEqual(await Promise.all([first, second, again].map(pair => c.works(pair.access))), [true, true, true])
  c.clock.advance(1)
  assert.deepEqual(await Promise.all([first, second, again].map(pair => c.works(pair.access))), [false, true, true])
  refusedWith(await c.refresh(first.refresh), 'invalid_grant')
  assert.deepEqual(await Promise.all([second, again].map(pair => c.works(pair.access))), [false, false])
  refusedWith(await c.refresh(second.refresh), 'invalid_grant')
})

test('two refreshes at the same moment both work, and both pairs go on', async t => {
  const c = await setup(t)
  const { refresh } = await c.connect()
  const answers = await c.holdConnections([() => c.refresh(refresh), () => c.refresh(refresh)])
  const [first, second] = answers.map(pairOf)
  assert.ok(first && second)
  assert.deepEqual([await c.works(first.access), await c.works(second.access)], [true, true])
  assert.deepEqual(await c.connections(), [{ generation: 2, ended: false }])
  pairOf(await c.refresh(second.refresh))
  pairOf(await c.refresh(first.refresh))
})

test('a refresh that waits for the end of its connection gets nothing, and one just before the end gets tokens that no longer work', async t => {
  const c = await setup(t)
  const early = await c.connect()
  const [ended, late] = await c.holdConnections([() => c.revoke(early.refresh), () => c.refresh(early.refresh)])
  assert.ok(ended && late)
  assert.equal(ended.status, 200)
  refusedWith(late, 'invalid_grant')
  assert.equal(await c.count('grants_tokens'), 0)

  const next = await c.connect()
  const [given, after] = await c.holdConnections([() => c.refresh(next.refresh), () => c.revoke(next.refresh)])
  assert.ok(given && after)
  const { access, refresh } = pairOf(given)
  assert.equal(after.status, 200)
  assert.equal(await c.works(access), false)
  refusedWith(await c.refresh(refresh), 'invalid_grant')
  assert.equal(await c.count('grants_tokens'), 0)
})

test('a refresh by another app, with an access token or with an unknown one is refused and ends nothing', async t => {
  const c = await setup(t)
  const { access, refresh } = await c.connect()
  refusedWith(await c.refresh(refresh, { client_id: 'app-two' }), 'invalid_grant')
  refusedWith(await c.refresh(access), 'invalid_grant')
  refusedWith(await c.refresh('unknown'), 'invalid_grant')
  assert.equal(await c.store.refresh({ token: refresh, clientId: APP }, 'https://mcp.other.test/mcp'), null)
  assert.equal(await c.works(access), true)
  pairOf(await c.refresh(refresh))
})

test('a resource must be the configured address, and a missing one means it', async t => {
  const c = await setup(t)
  const allowed = await c.allowed()
  const others = [`${OWN}/`, 'https://mcp.legan.test', 'https://mcp.other.test/mcp', 'http://mcp.legan.test/mcp', 'https://mcp.legan.test:8443/mcp', `${OWN}?a=1`, 'mcp', '']
  for (const resource of others) refusedWith(await c.exchange(allowed, { resource }), 'invalid_target')
  const { refresh } = pairOf(await c.exchange(allowed))
  for (const resource of others) refusedWith(await c.refresh(refresh, { resource }), 'invalid_target')
  const next = pairOf(await c.refresh(refresh, { resource: 'https://MCP.legan.test:443/mcp' }))
  assert.equal(await c.works(next.access), true)
})

test('a request that is not a whole token request gets an OAuth error', async t => {
  const c = await setup(t)
  const { code, verifier } = await c.allowed()
  const whole = { grant_type: 'authorization_code', code, code_verifier: verifier, client_id: APP, redirect_uri: CALLBACK }
  refusedWith(await c.send('/oauth/token', { ...whole, grant_type: 'password' }), 'unsupported_grant_type')
  for (const name of Object.keys(whole)) refusedWith(await c.send('/oauth/token', { ...whole, [name]: '' }), 'invalid_request')
  for (const fields of [{ grant_type: 'refresh_token', client_id: APP }, { grant_type: 'refresh_token', refresh_token: 'some' }] as Fields[]) refusedWith(await c.send('/oauth/token', fields), 'invalid_request')
  refusedWith(await c.post('/oauth/token', `${new URLSearchParams(whole)}&client_id=app-two`), 'invalid_request')
  const asJson = await c.post('/oauth/token', JSON.stringify(whole), 'application/json')
  refusedWith(asJson, 'invalid_request')
  assert.equal(asJson.headers.get('cache-control'), 'no-store')
  pairOf(await c.post('/oauth/token', new URLSearchParams(whole).toString(), 'application/x-www-form-urlencoded; charset=UTF-8'))
})

test('revoking either token ends the connection, and anything else to revoke answers 200 too', async t => {
  const c = await setup(t)
  const other = await c.connect()
  for (const kind of ['access', 'refresh'] as const) {
    const pair = await c.connect()
    for (let time = 0; time < 2; time++) {
      const { status, body, headers } = await c.revoke(pair[kind])
      assert.deepEqual([status, body, headers.get('cache-control')], [200, {}, 'no-store'])
    }
    assert.equal(await c.works(pair.access), false)
    refusedWith(await c.refresh(pair.refresh), 'invalid_grant')
  }
  for (const said of [await c.revoke('unknown'), await c.send('/oauth/revoke', {}), await c.post('/oauth/revoke', '{"token":"some"}', 'application/json')]) assert.deepEqual([said.status, said.body], [200, {}])
  assert.equal(await c.works(other.access), true)
})

test('a database that fails or is busy gives an OAuth error without its words', async t => {
  const c = await setup(t)
  c.broken.error = new Error('relation of the inside')
  for (const said of [await c.refresh('some'), await c.revoke('some')]) assert.deepEqual([said.status, said.body, said.headers.get('cache-control')], [500, { error: 'server_error' }, 'no-store'])
  c.broken.error = new DatabaseTimeout('lock', 'ordinary work', 10)
  for (const said of [await c.refresh('some'), await c.revoke('some')]) assert.deepEqual([said.status, said.body], [503, { error: 'temporarily_unavailable' }])
})

test('no table and no log line holds a secret, only tables hold its SHA-256', async t => {
  const c = await setup(t)
  const verifier = randomBytes(32).toString('base64url')
  const ask = await c.ask(verifier)
  await c.store.openAsk(ask, c.reader)
  const answer = await c.store.answerAsk(ask, c.reader, { level: 'act', projects: 'all', repositories: 'all' })
  assert.ok(answer && answer !== 'answered' && answer.code)
  const first = pairOf(await c.exchange({ code: answer.code, verifier }))
  const second = pairOf(await c.refresh(first.refresh))
  const rows: string[] = []
  for (const table of TABLES) rows.push(...(await c.platform.db.query<{ row: string }>(`select t::text as row from ${table} t`)).rows.map(one => one.row))
  const stored = rows.join('\n')
  const secrets = [ask, answer.code, verifier, first.access, first.refresh, second.access, second.refresh]
  for (const secret of secrets) {
    assert.ok(stored.includes(sha256(secret).toString('hex')))
    for (const plain of [secret, Buffer.from(secret).toString('hex'), Buffer.from(secret, 'base64url').toString('hex')]) assert.equal(stored.includes(plain), false)
  }
  await c.exchange({ code: answer.code, verifier })
  const logged = JSON.stringify(c.platform.logs)
  assert.match(logged, /grants\.code_used_again/)
  for (const secret of secrets) assert.equal(logged.includes(secret), false)
})

test('starting asks the database nothing, and expired rows go at the hourly sweep while live ones stay', async t => {
  const c = await setup(t)
  assert.deepEqual(c.askedAtStart, [])
  const sweeps = c.jobs.filter(({ ms }) => ms === HOUR)
  assert.deepEqual(sweeps.map(({ atOnce }) => atOnce), [false])
  const sweep = async () => {
    await sweeps[0]?.job()
    return Promise.all(['grants_asks', 'grants_grants', 'grants_codes', 'grants_tokens'].map(c.count))
  }

  const { refresh } = await c.connect()
  const unused = await c.allowed()
  assert.deepEqual(await sweep(), [2, 2, 2, 2])
  c.clock.advance(MINUTE - 1)
  assert.deepEqual(await sweep(), [2, 2, 2, 2])
  c.clock.advance(1)
  assert.deepEqual(await sweep(), [2, 1, 1, 2])
  refusedWith(await c.exchange(unused), 'invalid_grant')
  c.clock.advance(29 * MINUTE)
  assert.deepEqual(await sweep(), [0, 1, 1, 2])
  c.clock.advance(30 * MINUTE)
  assert.deepEqual(await sweep(), [0, 1, 1, 1])
  pairOf(await c.refresh(refresh))
  c.clock.advance(60 * DAY)
  assert.deepEqual(await sweep(), [0, 1, 1, 0])
  assert.deepEqual(await c.connections(), [{ generation: 2, ended: false }])
  c.clock.advance(MINUTE)
  await sweep()
  assert.deepEqual(await c.connections(), [{ generation: 2, ended: true }])
})
