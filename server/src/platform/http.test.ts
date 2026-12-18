import assert from 'node:assert/strict'
import { test } from 'node:test'
import { brotliDecompressSync, gunzipSync } from 'node:zlib'
import { z } from 'zod'
import { createApp, createDb, HttpError, Secret, type Module } from './index.ts'
import { TEST_SITE_ORIGIN, testApp } from './testing/index.ts'

const notes: Module = {
  name: 'notes',
  migrations: new URL('./fixtures/no-migrations/', import.meta.url),
  start: () => ({
    routes(app) {
      app.get('/notes/missing', () => {
        throw new HttpError(404, 'note_missing', 'That note is gone.')
      })
      app.get('/notes/crash', () => {
        throw new Error('secret internals')
      })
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

  const logged = platform.logs.find(line => line['event'] === 'http.error')
  assert.ok(logged, 'the 500 is logged')
  assert.match(String(logged['requestId']), /^req_/)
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

test('a browser mutation from another origin, or without JSON, is refused', async t => {
  const { app } = await setup(t)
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
