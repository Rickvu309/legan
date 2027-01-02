import { test, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import * as main from './index.js'
import { APP_CSP } from './headers.js'
import rules from '../../server/src/modules/identity/address.json' with { type: 'json' }

const worker = main.default

const assets = {
  seen: [],
  missing: new Set(),
  bodies: new Map(),
  async fetch(input) {
    const url = new URL(input instanceof Request ? input.url : input)
    this.seen.push(url.pathname)
    if (this.missing.has(url.pathname)) return new Response('missing', { status: 404 })
    const body = this.bodies.get(url.pathname) ?? ('asset ' + url.pathname)
    return new Response(body, { headers: { 'content-type': 'text/html' } })
  },
}

const realFetch = globalThis.fetch
let upstream
beforeEach(() => {
  assets.seen = []
  assets.bodies.clear()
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

test('/home, /privacy and /terms are the same page signed out and signed in, and ask the backend nothing', async () => {
  for (const path of ['/home', '/privacy', '/terms']) {
    for (const headers of [{}, { cookie: '__Host-legan_session=abc' }]) {
      const res = await worker.fetch(new Request(`https://legan.app${path}`, { headers }), env('https://api.example.test'))
      assert.equal(res.status, 200)
      assert.equal(await res.text(), `asset ${path}`)
    }
  }
  assert.deepEqual(upstream, [])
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

test('/api/* hands a runner the signature on the backend’s answer, and signs nothing itself', async () => {
  const signature = async answer => {
    globalThis.fetch = async () => answer
    const res = await worker.fetch(new Request('https://legan.app/api/runner/me'), env('https://api.example.test'))
    return [res.status, res.headers.get('x-legan-answer')]
  }
  assert.deepEqual(await signature(new Response('{}', { status: 401, headers: { 'x-legan-answer': '1' } })), [401, '1'])
  assert.deepEqual(await signature(new Response('{}', { status: 401 })), [401, null])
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

const COOKIE = '__Host-legan_session=abc123'
const API = 'https://api.example.test'
const signedIn = (path, extra = {}, method = 'GET', host = 'https://legan.app') => new Request(host + path, { method, headers: { cookie: 'theme=dark; ' + COOKIE, ...extra } })

function backendSays(answer) {
  globalThis.fetch = async (target, init) => {
    upstream.push({ url: String(target), init })
    if (answer instanceof Error) throw answer
    if (answer === 'hang') return new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(init.signal.reason)))
    if (typeof answer === 'number') return Response.json({ error: { code: 'x' } }, { status: answer })
    return Response.json(answer)
  }
}
const ACME = { account: { id: 'acct_1', email: 'lan@acme.vn' }, workspace: { slug: 'acme', name: 'Acme' } }
const NEW = { account: { id: 'acct_2', email: 'new@acme.vn' }, workspace: null }

test('a signed-out visitor at / gets the landing page with no backend call, edge-cached and varying on cookie', async () => {
  for (const req of [new Request('https://legan.app/'), new Request('https://legan.app/', { headers: { cookie: 'legan_session=x; other=1' } })]) {
    const res = await worker.fetch(req, env(API))
    assert.equal(res.status, 200)
    assert.equal(await res.text(), 'asset /')
    assert.equal(res.headers.get('cache-control'), 'public, max-age=300, stale-while-revalidate=86400')
    assert.equal(res.headers.get('vary'), 'cookie')
  }
  assert.equal(upstream.length, 0)
})

test('a signed-in visitor at / or /login goes to their workspace, and the redirect is never stored', async () => {
  backendSays(ACME)
  for (const path of ['/', '/login', '/login/']) {
    const res = await worker.fetch(signedIn(path, { 'cf-connecting-ip': '203.0.113.7' }), { ...env(API), EDGE_SECRET: 's3cret' })
    assert.equal(res.status, 302, path)
    assert.equal(res.headers.get('location'), 'https://legan.app/acme' + (path === '/' ? '' : '#'))
    assert.equal(res.headers.get('cache-control'), 'private, no-store')
    assert.equal(res.headers.get('vary'), 'cookie')
  }
  const call = upstream[0]
  assert.equal(call.url, API + '/api/auth/session')
  assert.equal(call.init.headers.get('cookie'), 'theme=dark; ' + COOKIE)
  assert.equal(call.init.headers.get('x-legan-edge'), 's3cret')
  assert.equal(call.init.headers.get('x-legan-client-ip'), '203.0.113.7')
  assert.equal(call.init.redirect, 'manual')
})

test('/login sends a signed-in visitor to a safe next address, and ignores one that leaves the site', async () => {
  backendSays(ACME)
  const cases = [
    ['/login?next=%2Facme%2Fprojects%3Ftab%3Da', 'https://legan.app/acme/projects?tab=a#'],
    ['/login?next=%2Facme%2Finbox%23c', 'https://legan.app/acme/inbox#c'],
    ['/login?next=%2F%2Fevil.example%2Fx', 'https://legan.app/acme#'],
    ['/login?next=https%3A%2F%2Fevil.example', 'https://legan.app/acme#'],
    ['/login?next=%2Flogin', 'https://legan.app/acme#'],
    ['/login?next=%2Fapp%2Finbox', 'https://legan.app/acme/inbox#'],
    ...rules.reserved.filter(name => name !== 'app').flatMap(name => [`/${name}`, `/${name}/x?a=b`].map(next => [`/login?next=${encodeURIComponent(next)}`, 'https://legan.app/acme#'])),
  ]
  for (const [path, location] of cases) {
    const res = await worker.fetch(signedIn(path), env(API))
    assert.equal(res.headers.get('location'), location, path)
  }
})

test('a signed-in account with no workspace yet is sent to /login, which shows it the workspace step', async () => {
  backendSays(NEW)
  const home = await worker.fetch(signedIn('/'), env(API))
  assert.equal(home.status, 302)
  assert.equal(home.headers.get('location'), 'https://legan.app/login')
  const old = await worker.fetch(signedIn('/app/#/projects'), env(API))
  assert.equal(old.headers.get('location'), 'https://legan.app/login')
  assets.seen = []
  const login = await worker.fetch(signedIn('/login'), env(API))
  assert.equal(login.status, 200)
  assert.deepEqual(assets.seen, ['/assets/app/login'])
})

test('a backend that is down, slow, refusing or odd never breaks / or /login', async () => {
  for (const answer of [new TypeError('fetch failed'), 503, 500, 401, 'hang', { nope: true }, { account: { id: 'a' }, workspace: { slug: '../evil' } }]) {
    backendSays(answer)
    const started = Date.now()
    for (const [path, page] of [['/', 'asset /'], ['/login', 'asset /assets/app/login']]) {
      const res = await worker.fetch(signedIn(path), env(API))
      assert.equal(res.status, 200, `${path} with ${String(answer)}`)
      assert.equal(await res.text(), page)
      if (path === '/') {
        assert.equal(res.headers.get('cache-control'), 'private, no-cache')
        assert.equal(res.headers.get('vary'), 'cookie')
      }
    }
    assert.ok(Date.now() - started < 4000, 'a hanging backend is cut off')
  }
  backendSays(ACME)
  const unset = await worker.fetch(signedIn('/'), env(''))
  assert.equal(await unset.text(), 'asset /')
  assert.equal(unset.headers.get('cache-control'), 'private, no-cache')
  assert.equal(unset.headers.get('vary'), 'cookie')
})

test('the sign-in page is never cached', async () => {
  const res = await worker.fetch(new Request('https://legan.app/login'), env(API))
  assert.equal(res.headers.get('cache-control'), 'private, no-store')
  assert.equal(res.headers.get('vary'), 'cookie')
  assert.equal(upstream.length, 0)
})

test('the sign-in page is the app build\'s login page with the app\'s security headers, no referrer and no index', async () => {
  const res = await worker.fetch(new Request('https://legan.app/login?next=%2Facme'), env(API))
  assert.equal(await res.text(), 'asset /assets/app/login')
  assert.equal(res.headers.get('content-security-policy'), APP_CSP)
  assert.equal(res.headers.get('x-frame-options'), 'DENY')
  assert.equal(res.headers.get('cross-origin-opener-policy'), 'same-origin')
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff')
  assert.equal(res.headers.get('referrer-policy'), 'no-referrer')
  assert.equal(res.headers.get('x-robots-tag'), 'noindex')
  const direct = await worker.fetch(new Request('https://legan.app/assets/app/login.html'), env(API))
  assert.equal(direct.status, 404)
})

test('a text file beside the app is read as UTF-8, so names with accents and the copyright sign show', async () => {
  const res = await worker.fetch(new Request('https://legan.app/assets/app/licences.txt'), env(API))
  assert.equal(res.status, 200)
  assert.equal(res.headers.get('content-type'), 'text/plain; charset=utf-8')
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff')
  assert.equal(res.headers.get('cache-control'), 'public, max-age=3600')
})

test('a missing sign-in page is not cached either', async () => {
  assets.missing.add('/assets/app/login')
  const res = await worker.fetch(new Request('https://legan.app/login'), env(API))
  assets.missing.clear()
  assert.equal(res.status, 404)
  assert.equal(res.headers.get('cache-control'), 'no-store')
})

test('/app addresses go to the workspace address and keep the rest of the path and the query', async () => {
  backendSays(ACME)
  const cases = [
    ['/app', 'https://legan.app/acme'],
    ['/app/', 'https://legan.app/acme'],
    ['/app/projects/launch-plan', 'https://legan.app/acme/projects/launch-plan'],
    ['/app/issue/CL-1?tab=a', 'https://legan.app/acme/issue/CL-1?tab=a'],
  ]
  for (const [path, location] of cases) {
    const res = await worker.fetch(signedIn(path), env(API))
    assert.equal(res.status, 302, path)
    assert.equal(res.headers.get('location'), location, path)
    assert.equal(res.headers.get('cache-control'), 'private, no-store')
  }
})

test('/app without a session or without a backend serves the app, which sends the visitor on with the hash intact', async () => {
  for (const [req, backend] of [[new Request('https://legan.app/app/projects'), API], [signedIn('/app/projects'), '']]) {
    assets.seen = []
    const res = await worker.fetch(req, env(backend))
    assert.equal(res.status, 200)
    assert.equal(res.headers.get('cache-control'), 'no-store')
    assert.deepEqual(assets.seen, ['/assets/app/'])
  }
  const old = await worker.fetch(new Request('https://legan.app/app/assets/index-abc12345.js'), env(API))
  assert.equal(old.status, 404)
  assert.equal(old.headers.get('content-type'), 'text/plain; charset=utf-8')
})

test('/<workspace> and anything under it serve the app page with no backend call, never cached', async () => {
  for (const path of ['/acme', '/acme/', '/acme/projects/1', '/someone-else/issue/CL-1?tab=a', '/a1-b2', '/' + 'x'.repeat(32)]) {
    assets.seen = []
    const res = await worker.fetch(new Request('https://legan.app' + path), env(API))
    assert.equal(res.status, 200, path)
    assert.equal(res.headers.get('cache-control'), 'no-store')
    assert.equal(res.headers.get('content-security-policy'), APP_CSP)
    assert.equal(res.headers.get('x-frame-options'), 'DENY')
    assert.deepEqual(assets.seen, ['/assets/app/'], path)
  }
  assert.equal(upstream.length, 0)
})

test('app shell responses attach Link preload headers for scripts, styles and primary font', async () => {
  assets.bodies.set('/assets/app/', [
    '<!doctype html><html><head>',
    '<script type="module" crossorigin src="/assets/app/index-CQYqdrw0.js"></script>',
    '<link rel="modulepreload" crossorigin href="/assets/app/live-DCNjeeLd.js">',
    '<link rel="stylesheet" crossorigin href="/assets/app/live-BDiZV1WL.css">',
    '<link rel="stylesheet" crossorigin href="/assets/app/index-BqTx5_aD.css">',
    '<link rel="preload" href="/assets/app/InterVariable-DiVDrmQJ.woff2" as="font" type="font/woff2" crossorigin>',
    '<link rel="stylesheet" href="/outside.css">',
    '</head><body><div id="root"></div></body></html>',
  ].join('\n'))
  const res = await worker.fetch(new Request('https://legan.app/acme/projects'), env(API))
  assert.equal(res.status, 200)
  assert.equal(res.headers.get('link'), [
    '</assets/app/index-CQYqdrw0.js>; rel=modulepreload; crossorigin',
    '</assets/app/live-DCNjeeLd.js>; rel=modulepreload; crossorigin',
    '</assets/app/live-BDiZV1WL.css>; rel=preload; as=style; crossorigin',
    '</assets/app/index-BqTx5_aD.css>; rel=preload; as=style; crossorigin',
    '</assets/app/InterVariable-DiVDrmQJ.woff2>; rel=preload; as=font; type="font/woff2"; crossorigin',
  ].join(', '))

  assets.bodies.set('/assets/app/login', [
    '<!doctype html><html><head>',
    '<script type="module" crossorigin src="/assets/app/login-XVX1LpdN.js"></script>',
    '<link rel="stylesheet" crossorigin href="/assets/app/live-BDiZV1WL.css">',
    '<link rel="preload" href="/assets/app/InterVariable-DiVDrmQJ.woff2" as="font" type="font/woff2" crossorigin>',
    '</head><body><div id="root"></div></body></html>',
  ].join('\n'))
  const loginRes = await worker.fetch(new Request('https://legan.app/login'), env(API))
  assert.equal(loginRes.status, 200)
  assert.equal(loginRes.headers.get('link'), [
    '</assets/app/login-XVX1LpdN.js>; rel=modulepreload; crossorigin',
    '</assets/app/live-BDiZV1WL.css>; rel=preload; as=style; crossorigin',
    '</assets/app/InterVariable-DiVDrmQJ.woff2>; rel=preload; as=font; type="font/woff2"; crossorigin',
  ].join(', '))

  assets.missing.add('/assets/app/')
  try {
    const missing = await worker.fetch(new Request('https://legan.app/acme'), env(API))
    assert.equal(missing.status, 404)
    assert.equal(missing.headers.get('link'), null)
  } finally {
    assets.missing.delete('/assets/app/')
  }
})

test('the app shell preloads only the chunks of the page it was asked for and never sends the route table', async () => {
  const table = {
    routes: [['/team/:id/issues', 'issues-list'], ['/team/:id', 'org'], ['/issues', 'issues-list'], ['/router', 'router'], ['/settings/:section', 'settings']],
    packs: {
      'issues-list': { scripts: ['issues-list-A1b2C3d4.js', 'Board-E5f6G7h8.js'], styles: ['issues-list-I9j0K1l2.css'] },
      org: { scripts: ['org-M3n4O5p6.js'], styles: [] },
      router: { scripts: ['router-R1s2T3u4.js'], styles: ['router-V5w6X7y8.css'] },
      settings: { scripts: ['settings-Q7r8S9t0.js', '../evil.js'], styles: ['settings-Z9a0B1c2.css'] },
    },
  }
  assets.bodies.set('/assets/app/', [
    '<!doctype html><html><head>',
    '<script type="module" crossorigin src="/assets/app/index-CQYqdrw0.js"></script>',
    '</head><body><div id="root"></div>',
    `<script type="application/json" id="legan-route-preloads">${JSON.stringify(table)}</script>`,
    '</body></html>',
  ].join('\n'))
  const shell = '</assets/app/index-CQYqdrw0.js>; rel=modulepreload; crossorigin'
  const cases = {
    '/acme/issues': [shell, '</assets/app/issues-list-A1b2C3d4.js>; rel=modulepreload; crossorigin', '</assets/app/Board-E5f6G7h8.js>; rel=modulepreload; crossorigin', '</assets/app/issues-list-I9j0K1l2.css>; rel=preload; as=style; crossorigin'],
    '/acme/team/mkt/issues?tab=all': [shell, '</assets/app/issues-list-A1b2C3d4.js>; rel=modulepreload; crossorigin', '</assets/app/Board-E5f6G7h8.js>; rel=modulepreload; crossorigin', '</assets/app/issues-list-I9j0K1l2.css>; rel=preload; as=style; crossorigin'],
    '/acme/team/mkt': [shell, '</assets/app/org-M3n4O5p6.js>; rel=modulepreload; crossorigin'],
    '/acme/router': [shell, '</assets/app/router-R1s2T3u4.js>; rel=modulepreload; crossorigin', '</assets/app/settings-Q7r8S9t0.js>; rel=modulepreload; crossorigin', '</assets/app/router-V5w6X7y8.css>; rel=preload; as=style; crossorigin', '</assets/app/settings-Z9a0B1c2.css>; rel=preload; as=style; crossorigin'],
    '/acme/settings/labels': [shell, '</assets/app/settings-Q7r8S9t0.js>; rel=modulepreload; crossorigin', '</assets/app/settings-Z9a0B1c2.css>; rel=preload; as=style; crossorigin'],
    '/acme': [shell],
    '/acme/': [shell],
    '/acme/no/such/page': [shell],
    '/app/issues': [shell],
  }
  for (const [path, link] of Object.entries(cases)) {
    assets.seen = []
    const res = await worker.fetch(new Request('https://legan.app' + path), env(API))
    assert.equal(res.status, 200, path)
    assert.equal(res.headers.get('link'), link.join(', '), path)
    assert.deepEqual(assets.seen, ['/assets/app/'], path)
    const body = await res.text()
    assert.ok(!body.includes('legan-route-preloads') && body.includes('<div id="root"></div>'), path)
  }

  assets.bodies.set('/assets/app/', '<html><head><script type="module" crossorigin src="/assets/app/index-CQYqdrw0.js"></script></head><body><script type="application/json" id="legan-route-preloads">{not json</script></body></html>')
  const broken = await worker.fetch(new Request('https://legan.app/acme/issues'), env(API))
  assert.equal(broken.headers.get('link'), shell)
  assert.ok(!(await broken.text()).includes('legan-route-preloads'))
})

test('reserved words, files and odd first segments are never a workspace', async () => {
  for (const path of ['/runner', '/runner/0.2.0', '/install.sh', '/install.ps1', '/runner/manifest.json', '/about/team', '/fonts/Inter.woff2', '/favicon.svg', '/og.png', '/landing.1x2y3z45.js', '/documentWord.1x2y3z45.js', '/canopy.webp', '/canopy.0123456789.webp', '/light.webp', '/shade.webp', '/limestone.webp', '/fern.webp', '/timber.webp', '/robots.txt', '/sitemap.xml', '/.well-known/security.txt', '/_next/x', '/ab', '/' + 'x'.repeat(33), '/-acme', '/Acme', '/login.js', '/loginx/../x', '/404']) {
    assets.seen = []
    const res = await worker.fetch(new Request('https://legan.app' + path), env(API))
    assert.notDeepEqual(assets.seen, ['/assets/app/'], path)
    assert.notEqual(res.headers.get('content-security-policy'), APP_CSP, path)
  }
})

test('no reserved word is served as a workspace, so an old address that became reserved stops leading to the app', async () => {
  for (const word of [...rules.reserved, 'settings', 'inbox']) {
    for (const path of ['/' + word, '/' + word + '/issues']) {
      if (word === 'app') continue
      assets.seen = []
      await worker.fetch(new Request('https://legan.app' + path), env(''))
      assert.notDeepEqual(assets.seen, ['/assets/app/'], path)
    }
  }
})

test('app pages carry the content security policy and refuse framing', async () => {
  const res = await worker.fetch(new Request('https://legan.app/acme/project/launch'), env(''))
  assert.equal(res.headers.get('content-security-policy'), APP_CSP)
  assert.match(APP_CSP, /frame-ancestors 'none'/)
  assert.match(APP_CSP, /script-src 'self'(;|$)/)
  assert.match(APP_CSP, /connect-src 'self'(;|$)/)
  assert.equal(res.headers.get('x-frame-options'), 'DENY')
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff')
  assert.equal(res.headers.get('referrer-policy'), 'strict-origin-when-cross-origin')
})

test('app files under /assets/app/ are cached for a year when hashed, an hour otherwise, and a missing one is a plain 404', async () => {
  assets.missing = new Set(['/assets/app/gone-12345678.js'])
  try {
    const js = await worker.fetch(new Request('https://legan.app/assets/app/index-B1igFZ6z.js'), env(''))
    assert.equal(js.status, 200)
    assert.equal(js.headers.get('cache-control'), 'public, max-age=31536000, immutable')
    assert.equal(js.headers.get('x-content-type-options'), 'nosniff')
    assert.deepEqual(assets.seen, ['/assets/app/index-B1igFZ6z.js'])

    const icon = await worker.fetch(new Request('https://legan.app/assets/app/favicon.svg'), env(''))
    assert.equal(icon.headers.get('cache-control'), 'public, max-age=3600')

    const recover = await worker.fetch(new Request('https://legan.app/assets/app/recover.js'), env(''))
    assert.equal(recover.headers.get('cache-control'), 'public, max-age=3600')

    for (const path of ['/assets/app/gone-12345678.js', '/assets/app/', '/assets/app/index.html', '/assets/app/sub/x.js', '/assets/app/noext']) {
      const gone = await worker.fetch(new Request('https://legan.app' + path), env(''))
      assert.equal(gone.status, 404, path)
      assert.equal(gone.headers.get('cache-control'), 'no-store')
      assert.equal(gone.headers.get('content-type'), 'text/plain; charset=utf-8')
      assert.equal(await gone.text(), 'Not found')
    }
  } finally {
    assets.missing = new Set()
  }
})

test('the Worker module exports only its handler, because the runtime reads every named export as an entrypoint', () => {
  assert.deepEqual(Object.keys(main), ['default'])
})

test('the install script and the runner manifest are served as text that is always checked again', async () => {
  for (const [path, type] of [['/install.sh', 'text/plain; charset=utf-8'], ['/install.ps1', 'text/plain; charset=utf-8'], ['/runner/manifest.json', 'application/json; charset=utf-8']]) {
    assets.seen = []
    const res = await worker.fetch(new Request('https://legan.app' + path), env(API))
    assert.equal(res.status, 200, path)
    assert.equal(await res.text(), 'asset ' + path)
    assert.equal(res.headers.get('content-type'), type)
    assert.equal(res.headers.get('cache-control'), 'public, max-age=0, must-revalidate')
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff')
    assert.deepEqual(assets.seen, [path])
  }
  assert.equal(upstream.length, 0)
})

test('runner files live under their version and are cached for a year', async () => {
  const res = await worker.fetch(new Request('https://legan.app/runner/0.2.0/cli.mjs'), env(API))
  assert.equal(res.status, 200)
  assert.equal(res.headers.get('content-type'), 'text/javascript; charset=utf-8')
  assert.equal(res.headers.get('cache-control'), 'public, max-age=31536000, immutable')
  for (const file of ['package.json', 'list.json', 'signature.json']) {
    const json = await worker.fetch(new Request('https://legan.app/runner/0.2.0/' + file), env(API))
    assert.equal(json.status, 200)
    assert.equal(json.headers.get('content-type'), 'application/json; charset=utf-8')
    assert.equal(json.headers.get('cache-control'), 'public, max-age=31536000, immutable')
  }
})

test('anything else under /runner, a missing runner file, or a write is a plain 404 and never the app', async () => {
  assets.missing.add('/runner/9.9.9/cli.mjs')
  try {
    for (const [method, path] of [['GET', '/runner'], ['GET', '/runner/'], ['GET', '/runner/latest/cli.mjs'], ['GET', '/runner/0.2.0/cli.js'], ['GET', '/runner/0.2.0/sub/cli.mjs'], ['GET', '/runner/9.9.9/cli.mjs'], ['POST', '/install.sh'], ['POST', '/install.ps1']]) {
      assets.seen = []
      const res = await worker.fetch(new Request('https://legan.app' + path, { method }), env(API))
      assert.equal(res.status, 404, `${method} ${path}`)
      assert.equal(await res.text(), 'Not found', `${method} ${path}`)
      assert.ok(!assets.seen.includes('/assets/app/'), `${method} ${path}`)
    }
  } finally {
    assets.missing.delete('/runner/9.9.9/cli.mjs')
  }
})

test('/version.json serves the commit the build stamped and is never cached', async () => {
  const stamped = { commit: 'c'.repeat(40), dirty: false }
  const versioned = { async fetch(input) { return new URL(input).pathname === '/version.json' ? Response.json(stamped) : new Response('missing', { status: 404 }) } }
  const res = await worker.fetch(new Request('https://legan.app/version.json', { headers: { cookie: '__Host-legan_session=s' } }), { ASSETS: versioned, BACKEND_ORIGIN: '' })
  assert.equal(res.status, 200)
  assert.equal(res.headers.get('cache-control'), 'no-store')
  assert.equal(res.headers.get('content-type'), 'application/json; charset=utf-8')
  assert.deepEqual(await res.json(), stamped)

  assets.missing.add('/version.json')
  const missing = await worker.fetch(new Request('https://legan.app/version.json'), env(''))
  assets.missing.delete('/version.json')
  assert.equal(missing.status, 404)
  assert.equal(missing.headers.get('cache-control'), 'no-store')
})

test('a page answers only to being read, so a form on another website can not open one', async () => {
  for (const host of ['https://legan.app', 'https://www.legan.app']) {
    for (const path of ['/', '/login', '/login/', '/logout', '/acme/inbox', '/app/projects', '/pricing']) {
      for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']) {
        const res = await worker.fetch(signedIn(path, {}, method, host), env(API))
        assert.equal(res.status, 405, `${method} ${host}${path}`)
        assert.equal(res.headers.get('allow'), 'GET, HEAD')
        assert.equal(res.headers.get('location'), null)
      }
    }
  }
  assert.equal(upstream.length, 0)
})

test('legacy /workbench workspace routes redirect to /work and keep ids and query strings', async () => {
  const cases = [
    ['/acme/workbench', 'https://legan.app/acme/work'],
    ['/acme/workbench/', 'https://legan.app/acme/work'],
    ['/acme/workbench?issue=ADV-1', 'https://legan.app/acme/work?issue=ADV-1'],
    ['/acme/workbench/ses-1?pane=doc-a&expand=1', 'https://legan.app/acme/work/ses-1?pane=doc-a&expand=1'],
    ['/app/workbench', 'https://legan.app/app/work'],
    ['/app/workbench/ses-1', 'https://legan.app/app/work/ses-1'],
  ]
  for (const [path, location] of cases) {
    const res = await worker.fetch(signedIn(path), env(API))
    assert.equal(res.status, 302, path)
    assert.equal(res.headers.get('location'), location, path)
    assert.equal(res.headers.get('cache-control'), 'private, no-store', path)
  }
  const notWork = await worker.fetch(signedIn('/acme/workbench-other'), env(API))
  assert.equal(notWork.status, 200)
})
