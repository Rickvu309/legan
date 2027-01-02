import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import { test, type TestContext } from 'node:test'
import { Hono } from 'hono'
import { DatabaseTimeout, migrate, newId, startModules, type Db, type Env } from '../../platform/index.ts'
import { eraseAccount, inThisOrder, testPlatform, untilWaiting } from '../../platform/testing/index.ts'
import { identity } from '../identity/index.ts'
import { workspace } from '../workspace/index.ts'
import { grants } from './index.ts'
import { createStore, type Grant } from './store.ts'

const OWN = 'https://mcp.legan.test/mcp'
const CALLBACK = 'http://127.0.0.1:8123/callback'
const APP = newId('app')
const OTHER = 'https://other.example/client.json'
const SECOND = 1000
const MINUTE = 60 * SECOND
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
const NOBODY_ERASED: Parameters<typeof createStore>[1] = { workspaceToStore: async (_tx, account) => account, isReaderIn: async () => true }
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
  await platform.db.query('insert into grants_clients (id, redirect_uris, created_at) values ($1, $2, $3)', [APP, [CALLBACK], platform.clock.now()])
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
  const handles = startModules([identity, workspace, grants], started)
  handles.at(-1)?.direct?.(app)
  const askedAtStart = [...asked]

  const { clock } = platform
  const store = createStore(platform, NOBODY_ERASED)
  const reader = { workspace: newId('acct'), person: newId('acct') }
  const post = async (path: string, body: string | ReadableStream<Uint8Array>, type = 'application/x-www-form-urlencoded', headers: Fields = {}): Promise<Said> => {
    const res = await app.request(path, { method: 'POST', headers: { 'content-type': type, ...headers }, body, ...(typeof body !== 'string' && { duplex: 'half' }) } as RequestInit)
    return { status: res.status, body: (await res.json()) as Fields, headers: res.headers }
  }
  const send = (path: string, fields: Fields, headers?: Fields) => post(path, new URLSearchParams(fields).toString(), undefined, headers)

  const ask = (verifier: string) => store.ask({ clientId: APP, agent: 'Stand-in', redirectUri: CALLBACK, resource: OWN, level: 'act', state: 'state-1' }, challengeOf(verifier))
  const allowed = async (choice: Pick<Grant, 'level' | 'projects' | 'repositories'> = { level: 'act', projects: 'all', repositories: 'all' }, verifier = randomBytes(32).toString('base64url')) => {
    const id = await ask(verifier)
    await store.openAsk(id, reader)
    const answer = await store.answerAsk(id, reader, choice)
    assert.ok(answer && typeof answer === 'object' && answer.code)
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
  const erase = (accountId: Grant['workspace'], within: Db = platform.db) => eraseAccount({ ...platform, db: within }, handles, accountId, { settleMs: 0, stopMs: 0 })
  const logged = (event: string) => platform.logs.filter(line => line['event'] === event).length
  return { platform, clock, store, reader, broken, askedAtStart, jobs, post, send, ask, allowed, exchange, refresh, revoke, connect, works, holdConnections, count, connections, erase, logged }
}

function during(db: Db, part: string, meanwhile: () => Promise<void>): Db {
  let isFirst = true
  return {
    ...db,
    tx: (work, limits) => db.tx(tx => work({
      ...tx,
      async query(sql, params) {
        const answer = await tx.query(sql, params)
        if (isFirst && sql.includes(part)) {
          isFirst = false
          await meanwhile()
        }
        return answer as never
      },
    }), limits),
  }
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
  const other = { ...c.reader, person: newId('acct') }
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

test('two answers to one ask at the same moment give one code, and one that waits past the 30 minutes gives none', async t => {
  const c = await setup(t)
  const choice = { level: 'read', projects: 'all', repositories: 'all' } as const
  const opened = async () => {
    const id = await c.ask('v'.repeat(43))
    await c.store.openAsk(id, c.reader)
    return id
  }
  const atOnce = (jobs: ReadonlyArray<() => Promise<unknown>>) => inThisOrder(c.platform, tx => tx.query('select 1 from grants_asks for update'), jobs)
  const id = await opened()
  const [first, second] = await atOnce([() => c.store.answerAsk(id, c.reader, choice), () => c.store.answerAsk(id, c.reader, choice)])
  assert.ok(first && typeof first === 'object' && 'code' in first && first.code)
  assert.equal(second, 'answered')
  assert.equal(await c.count('grants_codes'), 1)

  const late = await opened()
  c.clock.advance(30 * MINUTE - 1)
  const answers = await atOnce([() => c.store.answerAsk(late, c.reader, choice), () => {
    c.clock.advance(1)
    return c.store.answerAsk(late, c.reader, choice)
  }])
  assert.deepEqual(answers, [null, null])
})

test('an ask takes a challenge of exactly 43 URL-safe characters', async t => {
  const c = await setup(t)
  const send = (challenge: string) => c.store.ask({ clientId: APP, agent: 'Stand-in', redirectUri: CALLBACK, resource: OWN, level: 'act', state: null }, challenge)
  for (const challenge of ['', 'a'.repeat(42), 'a'.repeat(44), `${'a'.repeat(42)}+`, `${'a'.repeat(43)}=`, `${'a'.repeat(43)}\n`]) await assert.rejects(send(challenge), { status: 400, code: 'invalid_request' })
  assert.ok(await send(`${'a'.repeat(41)}-_`))
})

test('a code or a replaced refresh token whose 60 seconds end while it waits is too late', async t => {
  const c = await setup(t)
  const lateBoth = (job: () => Promise<Said>) => c.holdConnections([job, () => {
    c.clock.advance(1)
    return job()
  }])
  const allowed = await c.allowed()
  c.clock.advance(MINUTE - 1)
  for (const said of await lateBoth(() => c.exchange(allowed))) refusedWith(said, 'invalid_grant')
  const { refresh } = await c.connect()
  pairOf(await c.refresh(refresh))
  c.clock.advance(MINUTE - 1)
  for (const said of await lateBoth(() => c.refresh(refresh))) refusedWith(said, 'invalid_grant')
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
  refusedWith(await c.exchange(allowed, { client_id: OTHER }), 'invalid_grant')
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

test('a refresh token works for 60 seconds after it was replaced, also when its follower was replaced since', async t => {
  const c = await setup(t)
  const first = await c.connect()
  const second = pairOf(await c.refresh(first.refresh))
  c.clock.advance(2 * SECOND)
  const third = pairOf(await c.refresh(second.refresh))
  const again = pairOf(await c.refresh(first.refresh))
  assert.deepEqual(await Promise.all([first, second, third, again].map(pair => c.works(pair.access))), [true, true, true, true])
  c.clock.advance(MINUTE - 2 * SECOND)
  assert.deepEqual(await Promise.all([first, second, third, again].map(pair => c.works(pair.access))), [false, true, true, true])
  pairOf(await c.refresh(second.refresh))
  refusedWith(await c.refresh(first.refresh), 'invalid_grant')
  assert.equal(await c.works(third.access), false)
  assert.equal(c.logged('grants.refresh_used_again'), 1)
})

test('of two pairs of one app, a use of one 60 seconds after the other was renewed ends the connection, whichever came first, which is what exposes a stolen token', async t => {
  const c = await setup(t)
  for (const renews of [0, 1]) {
    const { refresh } = await c.connect()
    const pairs = [pairOf(await c.refresh(refresh)), pairOf(await c.refresh(refresh))]
    const [going, left] = renews ? pairs.toReversed() : pairs
    assert.ok(going && left)
    c.clock.advance(HOUR)
    const renewed = pairOf(await c.refresh(going.refresh))
    c.clock.advance(MINUTE)
    assert.equal(await c.works(renewed.access), true)
    refusedWith(await c.refresh(left.refresh), 'invalid_grant')
    assert.equal(await c.works(renewed.access), false)
  }
  assert.deepEqual((await c.connections()).map(one => one.ended), [true, true])
})

test('an account erase and a revoke or a second use of a code go one after the other, whichever starts first', async t => {
  const c = await setup(t)
  for (const [name, job] of [['revoke', 'revoke'], ['second use', 'exchange']] as const) {
    const start = async () => {
      const allowed = await c.allowed()
      const { refresh } = pairOf(await c.exchange(allowed))
      return (within: Db) => {
        const store = createStore({ ...c.platform, db: within }, NOBODY_ERASED)
        return job === 'revoke' ? store.revoke(refresh) : store.exchange({ ...allowed, clientId: APP, redirectUri: CALLBACK }, OWN)
      }
    }
    const none = async (order: string) => assert.deepEqual(await Promise.all(['grants_asks', 'grants_grants', 'grants_codes', 'grants_tokens'].map(c.count)), [0, 0, 0, 0], `${name}, ${order}`)

    const inside = await start()
    let waiting: Promise<unknown> | undefined
    await c.erase(c.reader.workspace, during(c.platform.db, 'delete from grants_tokens ', async () => {
      waiting = inside(c.platform.db)
      await untilWaiting(c.platform, 1)
    }))
    assert.ok(waiting)
    assert.equal((await waiting) ?? null, null)
    await none('erase first')

    const before = await start()
    let erasing: Promise<unknown> | undefined
    const ended = await before(during(c.platform.db, 'for no key update', async () => {
      erasing = c.erase(c.reader.workspace)
      await untilWaiting(c.platform, 1)
    }))
    assert.equal(ended ?? null, null)
    assert.ok(erasing)
    await erasing
    await none('erase second')
  }
})

test('two refreshes at the same moment both work, and both pairs go on for those 60 seconds', async t => {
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
  refusedWith(await c.refresh(refresh, { client_id: OTHER }), 'invalid_grant')
  refusedWith(await c.refresh(access), 'invalid_grant')
  refusedWith(await c.refresh('unknown'), 'invalid_grant')
  assert.equal(await c.store.refresh({ token: refresh, clientId: APP }, 'https://mcp.other.test/mcp'), null)
  assert.equal(await c.works(access), true)
  pairOf(await c.refresh(refresh))
})

test('a resource must be the configured address, and a missing one means it', async t => {
  const c = await setup(t)
  const allowed = await c.allowed()
  const others = [`${OWN}/`, 'https://mcp.legan.test', 'https://mcp.other.test/mcp', 'http://mcp.legan.test/mcp', 'https://mcp.legan.test:8443/mcp', `${OWN}?a=1`, 'mcp']
  for (const resource of others) refusedWith(await c.exchange(allowed, { resource }), 'invalid_target')
  const { refresh } = pairOf(await c.exchange(allowed, { resource: '' }))
  for (const resource of others) refusedWith(await c.refresh(refresh, { resource }), 'invalid_target')
  const next = pairOf(await c.refresh(refresh, { resource: 'https://MCP.legan.test:443/mcp' }))
  assert.equal(await c.works(next.access), true)
})

test('a request that is not a whole token request gets an OAuth error', async t => {
  const c = await setup(t)
  const { code, verifier } = await c.allowed()
  const whole = { grant_type: 'authorization_code', code, code_verifier: verifier, client_id: APP }
  refusedWith(await c.send('/oauth/token', { ...whole, grant_type: 'password' }), 'unsupported_grant_type')
  for (const name of Object.keys(whole)) refusedWith(await c.send('/oauth/token', { ...whole, [name]: '' }), 'invalid_request')
  for (const fields of [{ grant_type: 'refresh_token', client_id: APP }, { grant_type: 'refresh_token', refresh_token: 'some' }] as Fields[]) refusedWith(await c.send('/oauth/token', fields), 'invalid_request')
  refusedWith(await c.post('/oauth/token', `${new URLSearchParams(whole)}&client_id=app-two`), 'invalid_request')
  for (const type of ['application/json', 'text/plain', '']) refusedWith(await c.post('/oauth/token', new URLSearchParams(whole).toString(), type), 'invalid_request')
  pairOf(await c.post('/oauth/token', `${new URLSearchParams(whole)}&audience=one&audience=two`, 'application/x-www-form-urlencoded; charset=UTF-8'))
})

test('a body that breaks off gets an OAuth error that is not kept', async t => {
  const c = await setup(t)
  for (const path of ['/oauth/token', '/oauth/revoke']) {
    const broken = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('grant_type=refresh_token&token=some'))
      },
      pull(controller) {
        controller.error(new Error('connection lost'))
      },
    })
    const said = await c.post(path, broken)
    refusedWith(said, 'invalid_request')
    assert.equal(said.headers.get('cache-control'), 'no-store')
  }
})

test('revoking either token ends the connection, an unknown or ended one answers 200 too, and a request that can’t be read 400', async t => {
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
  const unknown = await c.revoke('unknown')
  assert.deepEqual([unknown.status, unknown.body], [200, {}])
  const token = `token=${other.refresh}`
  for (const [body, type] of [['{"token":"some"}', 'application/json'], [token, 'application/json'], ['', undefined], ['token=', undefined], [`${token}&${token}`, undefined]] as const) refusedWith(await c.post('/oauth/revoke', body, type), 'invalid_request')
  assert.equal(await c.works(other.access), true)
  assert.equal((await c.post('/oauth/revoke', `${token}&token_type_hint=refresh_token&hint=one&hint=two`)).status, 200)
  assert.equal(await c.works(other.access), false)
})

test('a database that fails or is busy gives an OAuth error without its words', async t => {
  const c = await setup(t)
  c.broken.error = new Error('relation of the inside')
  for (const said of [await c.refresh('some'), await c.revoke('some')]) assert.deepEqual([said.status, said.body, said.headers.get('cache-control')], [500, { error: 'server_error' }, 'no-store'])
  c.broken.error = new DatabaseTimeout('lock', 'ordinary work', 10)
  for (const said of [await c.refresh('some'), await c.revoke('some')]) assert.deepEqual([said.status, said.body], [503, { error: 'temporarily_unavailable' }])
})

test('an app whose registration is gone hears so, for a code and for a renewal, and one that is known hears that its grant ended', async t => {
  const c = await setup(t)
  const { refresh } = await c.connect()
  const { code, verifier } = await c.allowed()
  for (const id of [newId('app'), 'app', '\u0000']) {
    for (const said of [await c.refresh('some', { client_id: id }), await c.exchange({ code: 'some', verifier }, { client_id: id })]) refusedWith(said, 'invalid_client')
  }
  for (const id of [APP, OTHER]) refusedWith(await c.refresh('some', { client_id: id }), 'invalid_grant')
  await c.platform.db.query('delete from grants_clients')
  pairOf(await c.refresh(refresh))
  refusedWith(await c.exchange({ code, verifier: 'other' }), 'invalid_client')
})

test('the sign-ins of one network run four at once and those of all eight, and the others wait three seconds and are told when to come back', { timeout: 30_000 }, async t => {
  const c = await setup(t)
  const { refresh } = await c.connect()
  const [held, free] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()]
  const lock = c.platform.db.tx(async tx => {
    await tx.query('select 1 from grants_grants for update')
    held.resolve()
    await free.promise
  })
  await held.promise
  const from = (network: string, token: string) => c.send('/oauth/token', { grant_type: 'refresh_token', refresh_token: token, client_id: APP }, { 'x-real-ip': network })
  const waits = Array.from({ length: 5 }, () => from('198.51.100.1', refresh))
  try {
    refusedWith(await from('198.51.100.2', 'some'), 'invalid_grant')
    waits.push(...Array.from({ length: 4 }, () => from('198.51.100.2', refresh)))
    for (const { status, body, headers } of [await Promise.race(waits), await from('198.51.100.3', 'some')]) {
      assert.deepEqual([status, body, headers.get('retry-after'), headers.get('cache-control')], [503, { error: 'temporarily_unavailable' }, '5', 'no-store'])
    }
  } finally {
    free.resolve()
    await lock
  }
  assert.deepEqual((await Promise.all(waits)).map(({ status }) => status).toSorted(), [...Array<number>(8).fill(200), 503])
})

test('no table and no log line holds a secret, only tables hold its SHA-256', async t => {
  const c = await setup(t)
  const verifier = randomBytes(32).toString('base64url')
  const ask = await c.ask(verifier)
  await c.store.openAsk(ask, c.reader)
  const answer = await c.store.answerAsk(ask, c.reader, { level: 'act', projects: 'all', repositories: 'all' })
  assert.ok(answer && typeof answer === 'object' && answer.code)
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

test('the codes of an ended connection go a day after its end, and those of a live one stay', async t => {
  const c = await setup(t)
  const { refresh } = await c.connect()
  await c.connect()
  await c.revoke(refresh)
  c.clock.advance(DAY - 1)
  await c.store.sweep()
  assert.equal(await c.count('grants_codes'), 2)
  c.clock.advance(1)
  await c.store.sweep()
  assert.deepEqual([await c.count('grants_codes'), await c.count('grants_grants')], [1, 2])
})

test('the sweep passes over rows that somebody holds and takes them the next time', async t => {
  const c = await setup(t)
  const ended = [await c.connect(), await c.connect()]
  for (const { refresh } of ended) await c.revoke(refresh)
  await c.connect()
  await c.connect()
  c.clock.advance(61 * DAY)
  await c.allowed()
  await c.allowed()
  c.clock.advance(30 * MINUTE)
  const left = async () => [...(await Promise.all(['grants_asks', 'grants_grants', 'grants_tokens', 'grants_codes'].map(c.count))), (await c.connections()).filter(one => one.ended).length]
  assert.deepEqual(await left(), [6, 6, 4, 6, 2])
  await c.platform.db.tx(async tx => {
    for (const held of [
      'grants_asks',
      'grants_tokens',
      'grants_grants where connected_at is null',
      'grants_grants where ended_at is not null',
      'grants_grants where connected_at is not null and ended_at is null',
    ]) await tx.query(`select 1 from ${held} limit 1 for update`)
    await c.store.sweep()
  })
  assert.deepEqual(await left(), [1, 5, 1, 4, 3])
  await c.store.sweep()
  assert.deepEqual(await left(), [0, 4, 0, 2, 4])
})
