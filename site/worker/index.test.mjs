import { test, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import worker from './index.js'

const assets = {
  seen: [],
  async fetch(input) {
    const url = new URL(input instanceof Request ? input.url : input)
    this.seen.push(url.pathname)
    return new Response('asset ' + url.pathname, { headers: { 'content-type': 'text/html' } })
  },
}

const realFetch = globalThis.fetch
let upstream
beforeEach(() => {
  assets.seen = []
  upstream = []
  globalThis.fetch = async (target, init) => {
    upstream.push({ url: String(target), init, body: init.body ? await new Response(init.body).text() : null })
    return new Response('ok', { status: 201, headers: { 'x-backend': 'yes' } })
  }
})
afterEach(() => { globalThis.fetch = realFetch })

const env = origin => ({ ASSETS: assets, BACKEND_ORIGIN: origin })

test('/ serves the landing page from static assets', async () => {
  const res = await worker.fetch(new Request('https://legan.app/'), env(''))
  assert.equal(await res.text(), 'asset /')
})

test('/api/* passes method, headers, body and query to the backend', async () => {
  const req = new Request('https://legan.app/api/runs?limit=5', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer t' },
    body: JSON.stringify({ prompt: 'Draft the brief' }),
    duplex: 'half',
  })
  const res = await worker.fetch(req, env('https://api.example.test'))
  assert.equal(res.status, 201)
  assert.equal(res.headers.get('x-backend'), 'yes')
  const [call] = upstream
  assert.equal(call.url, 'https://api.example.test/api/runs?limit=5')
  assert.equal(call.init.method, 'POST')
  assert.equal(call.init.redirect, 'manual')
  assert.equal(call.init.headers.get('authorization'), 'Bearer t')
  assert.equal(call.init.headers.get('content-type'), 'application/json')
  assert.equal(call.init.headers.get('x-forwarded-host'), 'legan.app')
  assert.equal(call.body, '{"prompt":"Draft the brief"}')
})

test('/api/* sends the edge secret and replaces any the client sent', async () => {
  const req = new Request('https://legan.app/api/me', {
    headers: { 'x-legan-edge': 'forged', 'x-legan-client-ip': '6.6.6.6', 'cf-connecting-ip': '203.0.113.7' },
  })
  await worker.fetch(req, { ...env('https://api.example.test'), EDGE_SECRET: 's3cret' })
  assert.equal(upstream[0].init.headers.get('x-legan-edge'), 's3cret')
  assert.equal(upstream[0].init.headers.get('x-legan-client-ip'), '203.0.113.7')

  await worker.fetch(new Request('https://legan.app/api/me', { headers: { 'x-legan-edge': 'forged', 'x-legan-client-ip': '6.6.6.6' } }), env('https://api.example.test'))
  assert.equal(upstream[1].init.headers.has('x-legan-edge'), false)
  assert.equal(upstream[1].init.headers.has('x-legan-client-ip'), false)
})

test('/api/* streams the response without buffering it', async () => {
  let push
  const events = new ReadableStream({ start(c) { push = c } })
  globalThis.fetch = async () => new Response(events, { headers: { 'content-type': 'text/event-stream' } })
  const res = await worker.fetch(new Request('https://legan.app/api/runs/1/events'), env('https://api.example.test'))
  assert.equal(res.headers.get('content-type'), 'text/event-stream')
  const reader = res.body.getReader()
  push.enqueue(new TextEncoder().encode('data: one\n\n'))
  const first = await reader.read()
  assert.equal(new TextDecoder().decode(first.value), 'data: one\n\n', 'the first event arrives while the stream is still open')
  push.close()
  assert.equal((await reader.read()).done, true)
})

test('/api/* answers 503 with the error envelope when BACKEND_ORIGIN is empty', async () => {
  for (const origin of ['', '  ', undefined]) {
    const res = await worker.fetch(new Request('https://legan.app/api/health'), env(origin))
    assert.equal(res.status, 503)
    assert.equal(res.headers.get('content-type'), 'application/json')
    const body = await res.json()
    assert.equal(body.error.code, 'backend_unavailable')
    assert.equal(typeof body.error.message, 'string')
  }
  assert.equal(upstream.length, 0)
})

test('www.legan.app redirects to legan.app and keeps the path', async () => {
  const res = await worker.fetch(new Request('https://www.legan.app/login?next=%2Fapp'), env(''))
  assert.equal(res.status, 301)
  assert.equal(res.headers.get('location'), 'https://legan.app/login?next=%2Fapp')
})

test('/login serves the sign-in page and /app routes serve the app page, never cached', async () => {
  for (const [path, page] of [['/login', '/login'], ['/login/', '/login'], ['/app', '/app'], ['/app/projects/1', '/app']]) {
    assets.seen = []
    const res = await worker.fetch(new Request('https://legan.app' + path), env(''))
    assert.equal(res.status, 200)
    assert.equal(res.headers.get('cache-control'), 'no-store')
    assert.deepEqual(assets.seen, [page])
  }
  for (const path of ['/application', '/login.js', '/loginx']) {
    const other = await worker.fetch(new Request('https://legan.app' + path), env(''))
    assert.equal(await other.text(), 'asset ' + path)
  }
})
