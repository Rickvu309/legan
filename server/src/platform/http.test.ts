import assert from 'node:assert/strict'
import { test } from 'node:test'
import { brotliDecompressSync, gunzipSync } from 'node:zlib'
import { z } from 'zod'
import { createApp, createDb, HttpError, Secret, takesUpTo, type Module } from './index.ts'
import { TEST_FACTORY_ORIGIN, TEST_SITE_ORIGIN, TEST_TASK_ORIGIN, testApp } from './testing/index.ts'

const notes: Module = {
  name: 'notes',
  migrations: new URL('./fixtures/no-migrations/', import.meta.url),
  start: platform => ({
    routes(app) {
      app.get('/notes/missing', () => {
        throw new HttpError(404, 'note_missing', 'That note is gone.')
      })
      app.get('/notes/crash', () => {
        throw new Error('secret internals')
      })
      app.get('/notes/busy', () => platform.db.tx(tx => tx.query('select pg_sleep(20)'), { queryMs: 100 }).then(() => new Response()))
      app.get('/notes/large', c => c.json({ items: Array.from({ length: 100 }, (_, i) => ({ id: i, text: 'hello world '.repeat(5) })) }))
      app.get('/notes/stream', () => new Response('event: ready\ndata: {}\n\n', { status: 200, headers: { 'content-type': 'text/event-stream; charset=utf-8' } }))
      app.get('/notes/binary', () => new Response(new Uint8Array(2048).fill(7), { status: 200, headers: { 'content-type': 'application/octet-stream' } }))
      app.post('/notes', async c => {
        const body = z.object({ title: z.string().min(1) }).parse(await c.req.json())
        return c.json({ title: body.title, requestId: c.get('requestId') }, 201)
      })
    },
  }),
}

async function setup(t: test.TestContext) {
  const { app, platform } = await testApp([notes])
  t.after(() => platform.close())
  return { app, platform }
}

const json = (body: unknown, headers: Record<string, string> = {}) => ({
  method: 'POST',
  headers: { origin: TEST_SITE_ORIGIN, 'content-type': 'application/json', ...headers },
  body: JSON.stringify(body),
})

async function assertError(response: Response, status: number, code: string) {
  assert.equal(response.status, status)
  const body = (await response.json()) as { error: { code: string; message: string } }
  assert.deepEqual(Object.keys(body), ['error'])
  assert.equal(body.error.code, code)
  assert.equal(typeof body.error.message, 'string')
  assert.match(response.headers.get('x-request-id') ?? '', /^req_[0-9A-Z]{26}$/)
  return body.error
}

test('every error answers with the envelope and a request id', async t => {
  const { app, platform } = await setup(t)
  await assertError(await app.request('/api/notes/missing'), 404, 'note_missing')
  await assertError(await app.request('/api/nothing-here'), 404, 'not_found')
  await assertError(await app.request('/api/notes', json({ title: '' })), 400, 'invalid_request')
  await assertError(await app.request('/api/notes', { ...json({}), body: '{not json' }), 400, 'invalid_json')
  const crash = await assertError(await app.request('/api/notes/crash'), 500, 'internal')
  assert.ok(!crash.message.includes('secret internals'))
  assert.match((await assertError(await app.request('/api/notes/busy'), 503, 'database_busy')).message, /Try again/)

  const logged = platform.logs.find(line => line['event'] === 'http.error')
  assert.ok(logged, 'the 500 is logged')
  assert.match(String(logged['requestId']), /^req_/)
})

test('an address with a character that no id has names nothing', async t => {
  const { app } = await setup(t)
  const res = await app.request('/api/notes/large%00')
  assert.deepEqual([res.status, ((await res.json()) as { error: { code: string } }).error.code], [404, 'not_found'])
  assert.equal((await app.request('/api/notes/large?from=%00')).status, 200)
})

test('a request id is returned on success too and matches the log line', async t => {
  const { app, platform } = await setup(t)
  const response = await app.request('/api/notes', json({ title: 'Plan' }))
  assert.equal(response.status, 201)
  const { requestId } = (await response.json()) as { requestId: string }
  assert.equal(response.headers.get('x-request-id'), requestId)
  const line = platform.logs.find(l => l['event'] === 'http.request' && l['requestId'] === requestId)
  assert.equal(line?.['status'], 201)
})

test('every answer to a runner is signed as Legan’s: a yes, a stream, a refusal, a crash and an unknown path', async t => {
  const runner: Module = {
    ...notes,
    name: 'runner',
    start: () => ({
      routes(app) {
        app.get('/runner/yes', c => c.json({}))
        app.delete('/runner/gone', c => c.body(null, 204))
        app.get('/runner/file', () => new Response(new Uint8Array(2048).fill(7), { headers: { 'content-type': 'application/octet-stream' } }))
        app.get('/runner/large', c => c.json({ text: 'hello world '.repeat(500) }))
        app.get('/runner/removed', () => {
          throw new HttpError(401, 'device_unauthorized', 'This computer was removed.')
        })
        app.get('/runner/crash', () => {
          throw new Error('secret internals')
        })
        app.post('/runner/body', async c => c.json(await c.req.json()))
      },
    }),
  }
  const { app, platform } = await testApp([notes, runner], { edgeSecret: 'edge-secret-for-signed-answers' })
  t.after(() => platform.close())
  const edge = { 'x-legan-edge': 'edge-secret-for-signed-answers' }
  const signed = async (path: string, init: RequestInit = {}) => {
    const response = await app.request(path, { ...init, headers: { ...edge, 'accept-encoding': 'br', ...init.headers } })
    return [response.status, response.headers.get('x-legan-answer')]
  }
  assert.deepEqual(await signed('/api/runner/yes'), [200, '1'])
  assert.deepEqual(await signed('/api/runner/gone', { method: 'DELETE' }), [204, '1'])
  assert.deepEqual(await signed('/api/runner/file'), [200, '1'])
  assert.deepEqual(await signed('/api/runner/large'), [200, '1'])
  assert.deepEqual(await signed('/api/runner/removed'), [401, '1'])
  assert.deepEqual(await signed('/api/runner/crash'), [500, '1'])
  assert.deepEqual(await signed('/api/runner/body', { method: 'POST', body: '{not json', headers: { 'content-type': 'application/json' } }), [400, '1'])
  assert.deepEqual(await signed('/api/runner/body', { method: 'POST', body: '{}', headers: { origin: 'https://elsewhere.example', 'content-type': 'application/json' } }), [403, '1'])
  assert.deepEqual(await signed('/api/runner/nothing-here'), [404, '1'])
  assert.deepEqual(await signed('/api/runner/yes', { headers: { 'x-legan-edge': 'wrong' } }), [404, '1'])
  assert.deepEqual(await signed('/api/notes/missing'), [404, null])
})

test('a browser mutation from another origin, or without JSON, is refused', async t => {
  const { app } = await setup(t)
  const elsewhere = await app.request('/api/notes', json({ title: 'x' }, { origin: 'https://evil.example' }))
  assert.equal(((await elsewhere.json()) as { error: { message: string } }).error.message, 'Legan can’t take changes from this page. Reload it, or open Legan at its usual address.')
  await assertError(await app.request('/api/notes', json({ title: 'x' }, { origin: 'https://evil.example' })), 403, 'origin_refused')
  await assertError(await app.request('/api/notes', json({ title: 'x' }, { origin: 'null' })), 403, 'origin_refused')
  const cookieOnly = { method: 'POST', headers: { cookie: '__Host-legan_session=abc', 'content-type': 'application/json' }, body: '{"title":"x"}' }
  await assertError(await app.request('/api/notes', cookieOnly), 403, 'origin_refused')
  await assertError(await app.request('/api/notes', json({ title: 'x' }, { 'content-type': 'text/plain' })), 415, 'unsupported_content_type')
})

test('the right origin, a runner bearer token or a webhook with neither header passes the guard', async t => {
  const { app } = await setup(t)
  assert.equal((await app.request('/api/notes', json({ title: 'x' }))).status, 201)
  const runner = { method: 'POST', headers: { authorization: 'Bearer dev_token', 'content-type': 'application/json' }, body: '{"title":"x"}' }
  assert.equal((await app.request('/api/notes', runner)).status, 201)
  const webhook = { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"title":"x"}' }
  assert.equal((await app.request('/api/notes', webhook)).status, 201)
})

test('the origin check reads the configured site, never the Host header', async t => {
  const { app } = await setup(t)
  const railway = 'https://legan-api.up.railway.app'
  const asRailway = json({ title: 'x' }, { host: 'legan-api.up.railway.app', origin: railway })
  await assertError(await app.request(`${railway}/api/notes`, asRailway), 403, 'origin_refused')
  const fromSite = json({ title: 'x' }, { host: 'legan-api.up.railway.app' })
  assert.equal((await app.request(`${railway}/api/notes`, fromSite)).status, 201)
})

test('with an edge secret set, only requests that carry it are served, and health is exempt', async t => {
  const secret = 'edge-secret-0123456789-abcdefghijkl'
  const { app, platform } = await testApp([notes], { edgeSecret: secret })
  t.after(() => platform.close())
  await assertError(await app.request('/api/notes', json({ title: 'x' })), 404, 'not_found')
  await assertError(await app.request('/api/notes', json({ title: 'x' }, { 'x-legan-edge': 'wrong' })), 404, 'not_found')
  await assertError(await app.request('/api/notes', json({ title: 'x' }, { 'x-legan-edge': `${secret}x` })), 404, 'not_found')
  assert.equal((await app.request('/api/notes', json({ title: 'x' }, { 'x-legan-edge': secret }))).status, 201)
  assert.equal((await app.request('/api/health')).status, 200)
})

const EDGE = 'edge-secret-0123456789-abcdefghijkl'
const through = (origin: string, headers: Record<string, string> = {}) =>
  ({ 'x-legan-edge': EDGE, 'x-legan-origin': origin, 'x-forwarded-host': 'legan-api.up.railway.app', 'x-forwarded-proto': 'https', ...headers })

async function allAddresses(t: test.TestContext, edgeSecret?: string) {
  const { app, platform } = await testApp([notes], { taskOrigin: TEST_TASK_ORIGIN, factoryOrigin: TEST_FACTORY_ORIGIN, ...(edgeSecret ? { edgeSecret } : {}) })
  t.after(() => platform.close())
  return app
}

test('with every address set, a change is taken from exactly the three addresses', async t => {
  const app = await allAddresses(t)
  for (const origin of [TEST_SITE_ORIGIN, TEST_TASK_ORIGIN, TEST_FACTORY_ORIGIN]) assert.equal((await app.request('/api/notes', json({ title: 'x' }, { origin }))).status, 201, origin)
  for (const origin of [
    'null', '', '*', 'https://evil.example', 'https://www.legan.test', 'https://docs.legan.test', 'https://a.task.legan.test', 'https://task.legan.test.evil.example',
    'https://eviltask.legan.test', 'https://TASK.legan.test', 'https://task.legan.test:443', 'https://task.legan.test:8443', 'https://task.legan.test.', 'https://task.legan.test/',
    'http://task.legan.test', 'http://legan.test', 'https://legan.test@evil.example', `${TEST_SITE_ORIGIN}, ${TEST_TASK_ORIGIN}`, `${TEST_SITE_ORIGIN} ${TEST_TASK_ORIGIN}`,
  ]) await assertError(await app.request('/api/notes', json({ title: 'x' }, { origin })), 403, 'origin_refused')
  await assertError(await app.request('/api/notes', { method: 'POST', headers: { cookie: 'a=b', 'content-type': 'application/json' }, body: '{"title":"x"}' }), 403, 'origin_refused')
})

test('an address that is not set is a stranger', async t => {
  const { app } = await setup(t)
  await assertError(await app.request('/api/notes', json({ title: 'x' }, { origin: TEST_FACTORY_ORIGIN })), 403, 'origin_refused')
  await assertError(await app.request('/api/notes', json({ title: 'x' }, { origin: TEST_TASK_ORIGIN })), 403, 'origin_refused')
})

test('behind the edge, a page changes things only through its own address', async t => {
  const app = await allAddresses(t, EDGE)
  const asked = (origin: string, headers: Record<string, string>) => app.request('/api/notes', json({ title: 'x' }, { origin, ...headers }))
  for (const origin of [TEST_SITE_ORIGIN, TEST_TASK_ORIGIN, TEST_FACTORY_ORIGIN]) assert.equal((await asked(origin, through(origin))).status, 201, origin)
  await assertError(await asked(TEST_SITE_ORIGIN, through(TEST_TASK_ORIGIN)), 403, 'origin_refused')
  await assertError(await asked(TEST_TASK_ORIGIN, through(TEST_SITE_ORIGIN)), 403, 'origin_refused')
  await assertError(await asked(TEST_FACTORY_ORIGIN, through(TEST_TASK_ORIGIN)), 403, 'origin_refused')
  await assertError(await asked(TEST_TASK_ORIGIN, through(TEST_FACTORY_ORIGIN)), 403, 'origin_refused')
  await assertError(await asked('https://evil.example', through('https://evil.example')), 403, 'origin_refused')
})

test('behind the edge, a Worker that names no address, or one the server does not know, leaves the exact list in charge', async t => {
  const app = await allAddresses(t, EDGE)
  const unknown: Record<string, string>[] = [{}, { 'x-legan-origin': '' }, { 'x-legan-origin': 'https://preview.example' }, { 'x-legan-origin': 'https://TASK.legan.test' }]
  for (const named of unknown) {
    const headers = { 'x-legan-edge': EDGE, 'x-forwarded-host': 'legan-api.up.railway.app', ...named }
    for (const origin of [TEST_SITE_ORIGIN, TEST_TASK_ORIGIN, TEST_FACTORY_ORIGIN]) assert.equal((await app.request('/api/notes', json({ title: 'x' }, { origin, ...headers }))).status, 201, origin)
    for (const origin of ['https://evil.example', 'https://preview.example', 'null']) await assertError(await app.request('/api/notes', json({ title: 'x' }, { origin, ...headers })), 403, 'origin_refused')
  }
})

test('a new Worker with a server that knows one address keeps the site working', async t => {
  const { app, platform } = await testApp([notes], { edgeSecret: EDGE })
  t.after(() => platform.close())
  assert.equal((await app.request('/api/notes', json({ title: 'x' }, through(TEST_SITE_ORIGIN)))).status, 201)
  await assertError(await app.request('/api/notes', json({ title: 'x' }, { origin: TEST_TASK_ORIGIN, ...through(TEST_TASK_ORIGIN) })), 403, 'origin_refused')
})

test('without an edge secret, a visitor cannot steer the check with the address header', async t => {
  const app = await allAddresses(t)
  assert.equal((await app.request('/api/notes', json({ title: 'x' }, { 'x-legan-origin': TEST_TASK_ORIGIN }))).status, 201)
  await assertError(await app.request('/api/notes', json({ title: 'x' }, { origin: 'https://evil.example', 'x-legan-origin': 'https://evil.example' })), 403, 'origin_refused')
})

test('the smoke probe can tell without a session whether an address is accepted', async t => {
  const app = await allAddresses(t, EDGE)
  const probe = (origin: string, via: string) => app.request('/api/edge-probe', { method: 'POST', headers: { origin, 'content-type': 'application/json', ...through(via) }, body: '{}' })
  await assertError(await probe(TEST_SITE_ORIGIN, TEST_SITE_ORIGIN), 404, 'not_found')
  await assertError(await probe(TEST_TASK_ORIGIN, TEST_TASK_ORIGIN), 404, 'not_found')
  await assertError(await probe(TEST_TASK_ORIGIN, TEST_SITE_ORIGIN), 403, 'origin_refused')
  await assertError(await probe('https://evil.example', TEST_SITE_ORIGIN), 403, 'origin_refused')
})

test('a forged address header without the edge secret reach nothing, so the origin check can trust them', async t => {
  const app = await allAddresses(t, EDGE)
  for (const secret of ['', 'wrong']) {
    const forged = through(TEST_TASK_ORIGIN, { 'x-legan-edge': secret })
    await assertError(await app.request('/api/notes', json({ title: 'x' }, { origin: TEST_TASK_ORIGIN, ...forged })), 404, 'not_found')
    await assertError(await app.request('/api/notes', json({ title: 'x' }, { origin: 'https://evil.example', ...forged })), 404, 'not_found')
  }
})

test('no page of another site may read an answer or send a header of its own', async t => {
  const app = await allAddresses(t)
  for (const origin of ['https://evil.example', TEST_SITE_ORIGIN, TEST_TASK_ORIGIN, TEST_FACTORY_ORIGIN]) {
    const asked = await app.request('/api/notes', { method: 'OPTIONS', headers: { origin, 'access-control-request-method': 'POST', 'access-control-request-headers': 'authorization' } })
    assert.equal(asked.status, 404)
    const read = await app.request('/api/notes/large', { headers: { origin } })
    for (const answer of [asked, read]) assert.deepEqual([...answer.headers.keys()].filter(name => name.startsWith('access-control-')), [])
  }
})

test('health reports the database, and 503 when it cannot be reached', async t => {
  const { app, platform } = await setup(t)
  const ok = await app.request('/api/health')
  assert.equal(ok.status, 200)
  assert.deepEqual(await ok.json(), { ok: true, version: '0.1.1', db: 'ok' })

  const dead = createDb(new Secret('postgres://legan:legan@127.0.0.1:1/legan'), platform.log)
  t.after(() => dead.close())
  const down = await createApp([], { ...platform, db: dead }).request('/api/health')
  assert.equal(down.status, 503)
  assert.deepEqual(await down.json(), { ok: false, version: '0.1.1', db: 'unreachable' })
})

test('a module may use only a module started before it', async t => {
  const { platform } = await setup(t)
  const first: Module<{ hello(): string }> = { name: 'first', migrations: notes.migrations, start: () => ({ hello: () => 'hi' }) }
  let heard = ''
  const second: Module = { name: 'second', migrations: notes.migrations, start: (_platform, use) => ((heard = use(first).hello()), {}) }
  createApp([first, second], platform)
  assert.equal(heard, 'hi')
  assert.throws(() => createApp([second, first], platform), /second uses first, which is not started before it/)
})

test('HttpError refuses 502 and 504, which the edge replaces with its own page', () => {
  assert.throws(() => new HttpError(502, 'upstream_failed', 'It failed.'), RangeError)
  assert.throws(() => new HttpError(504, 'upstream_slow', 'It was slow.'), RangeError)
  assert.equal(new HttpError(503, 'upstream_failed', 'It failed.').status, 503)
})

test('JSON compresses with gzip and brotli while SSE and binary responses stay uncompressed', async t => {
  const { app } = await setup(t)
  const gzipRes = await app.request('/api/notes/large', { headers: { 'accept-encoding': 'gzip' } })
  assert.equal(gzipRes.status, 200)
  assert.equal(gzipRes.headers.get('content-encoding'), 'gzip')
  const gzipBody = JSON.parse(gunzipSync(Buffer.from(await gzipRes.arrayBuffer())).toString('utf8')) as { items: unknown[] }
  assert.equal(gzipBody.items.length, 100)

  const brRes = await app.request('/api/notes/large', { headers: { 'accept-encoding': 'br' } })
  assert.equal(brRes.status, 200)
  assert.equal(brRes.headers.get('content-encoding'), 'br')
  const brBody = JSON.parse(brotliDecompressSync(Buffer.from(await brRes.arrayBuffer())).toString('utf8')) as { items: unknown[] }
  assert.equal(brBody.items.length, 100)

  const sse = await app.request('/api/notes/stream', { headers: { 'accept-encoding': 'gzip, br' } })
  assert.equal(sse.status, 200)
  assert.equal(sse.headers.get('content-encoding'), null)
  assert.equal(await sse.text(), 'event: ready\ndata: {}\n\n')

  const binary = await app.request('/api/notes/binary', { headers: { 'accept-encoding': 'gzip, br' } })
  assert.equal(binary.status, 200)
  assert.equal(binary.headers.get('content-encoding'), null)
  assert.equal((await binary.arrayBuffer()).byteLength, 2048)

  const small = await app.request('/api/health', { headers: { 'accept-encoding': 'gzip, br' } })
  assert.equal(small.status, 200)
  assert.equal(small.headers.get('content-encoding'), null)
  assert.deepEqual(await small.json(), { ok: true, version: '0.1.1', db: 'ok' })
})

test('a route can pass a request on within the server, through the same guards and limits, and gets the answer the other route gives', async t => {
  const passing: Module = {
    name: 'passing',
    migrations: new URL('./fixtures/no-migrations/', import.meta.url),
    start: () => ({
      routes(app) {
        app.post('/passing/on', takesUpTo(1000), async c => c.get('within')(new Request(new URL('/api/passing/to', c.req.url), { method: 'POST', headers: c.req.raw.headers, body: await c.req.text() })))
        app.post('/passing/bare', c => c.get('within')(new Request(new URL('/api/passing/to', c.req.url), { method: 'POST' })))
        app.post('/passing/to', takesUpTo(10, 'Too much here.'), async c => c.json({ heard: await c.req.text() }))
      },
    }),
  }
  const { app, platform } = await testApp([passing], { edgeSecret: EDGE })
  t.after(() => platform.close())
  const send = (path: string, body: string) => app.request(path, { method: 'POST', headers: { 'content-type': 'text/plain', 'x-legan-edge': EDGE }, body })
  assert.deepEqual(await (await send('/api/passing/on', 'hello')).json(), { heard: 'hello' })
  assert.equal((await assertError(await send('/api/passing/on', 'x'.repeat(11)), 413, 'too_large')).message, 'Too much here.')
  await assertError(await send('/api/passing/bare', ''), 404, 'not_found')
})
