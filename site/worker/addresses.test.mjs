import { test, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import worker from './index.js'
import { FACTORY_PAGES } from '../../app/src/lib/places/places.ts'
import { STAYS_ON_SITE, addressOf, samePageAt } from './addresses.js'
import { APP_CSP, APP_HEADERS } from './headers.js'

const SITE = 'https://legan.app'
const TASK = 'https://task.legan.app'
const API = 'https://api.example.test'
const FROM_APP = { referer: SITE + '/', 'sec-fetch-site': 'same-origin', 'sec-fetch-dest': 'document' }
const CLEARED = '__Host-legan_session=; Max-Age=0; Path=/; HttpOnly; Secure; SameSite=Lax'
const markAt = time => `__Host-legan_signed_out=${time}; Max-Age=34560000; Path=/; HttpOnly; Secure; SameSite=Lax`
const SERVER_TIME = 1700000000123
const REDIRECTS = [301, 302, 303, 307, 308]
const SHELL = '<!doctype html><html lang="en"><head><script src="/assets/app/recover.js"></script><script type="module" crossorigin src="/assets/app/index-CQYqdrw0.js"></script></head><body><div id="root"></div></body></html>'
const LOGIN = SHELL.replace('id="root"', 'id="root" data-login')
const LANDING = '<!doctype html><title>landing</title>'
const NOT_FOUND = '<!doctype html><title>not found</title>'
const KEPT = '<!doctype html><script src="/assets/app/kept.js"></script>'

const ASSETS = {
  async fetch(input) {
    const { pathname } = new URL(input instanceof Request ? input.url : input)
    const page = { '/': LANDING, '/assets/app/': SHELL, '/assets/app/login': LOGIN, '/404': NOT_FOUND, '/assets/app/kept': KEPT }[pathname]
    if (page) return new Response(page, { headers: { 'content-type': 'text/html' } })
    if (/\.[a-z0-9]+$/.test(pathname) && !pathname.includes('missing')) return new Response('file ' + pathname)
    return new Response(NOT_FOUND, { status: 404, headers: { 'content-type': 'text/html' } })
  },
}

let live
let down
let calls
let lines
const real = { fetch: globalThis.fetch, log: console.log, warn: console.warn }

beforeEach(() => {
  live = new Map([['site-token', SITE], ['task-token', TASK]])
  down = null
  calls = []
  lines = []
  console.log = line => lines.push(String(line))
  console.warn = line => lines.push(String(line))
  globalThis.fetch = async (target, init) => {
    const url = new URL(target)
    const headers = new Headers(init.headers)
    calls.push({ path: url.pathname, method: init.method ?? 'GET', headers, body: init.body })
    if (down === 'refused') throw new TypeError('fetch failed')
    if (down === 'slow') return new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(init.signal.reason)))
    if (typeof down === 'number') return Response.json({ error: { code: 'x' } }, { status: down })
    const token = /__Host-legan_session=([\w-]+)/.exec(headers.get('cookie') ?? '')?.[1]
    if (url.pathname === '/api/auth/session') {
      if (!live.has(token)) return Response.json({ error: { code: 'unauthenticated' } }, { status: 401 })
      return Response.json({ account: { id: 'acct_1', email: 'person@example.com' }, workspace: token.startsWith('new-') ? null : { slug: 'acme', name: 'Acme' } })
    }
    if (url.pathname === '/api/auth/sign-out') {
      if (headers.get('origin') !== headers.get('x-legan-origin')) return new Response(null, { status: 403 })
      live.delete(token)
      return new Response(null, { status: 204, headers: [['set-cookie', markAt(SERVER_TIME)], ['set-cookie', CLEARED]] })
    }
    return new Response('api')
  }
})

afterEach(() => {
  globalThis.fetch = real.fetch
  console.log = real.log
  console.warn = real.warn
  STAYS_ON_SITE.clear()
})

const settings = (move, extra = {}) => ({ ASSETS, BACKEND_ORIGIN: API, TASK_ORIGIN: TASK, ...(move === undefined ? {} : { TASK_MOVE: move }), ...extra })
const ask = (address, { cookie, method = 'GET', headers = {}, env = settings('on') } = {}) =>
  worker.fetch(new Request(address, { method, headers: { ...(cookie ? { cookie: `__Host-legan_session=${cookie}` } : {}), ...headers } }), env)

const BEGIN = '/api/auth/handover/begin'
const TRIED = '__Host-legan_handover=v'

async function follow(address, { jar = {}, env, headers = {} }) {
  const seen = new Set()
  let at = address
  let hash = ''
  const tried = new Set()
  for (;;) {
    assert.ok(!seen.has(at), `goes in a circle: ${[...seen, at].join(' -> ')}`)
    seen.add(at)
    const { origin } = new URL(at)
    const cookie = [jar[origin] && `__Host-legan_session=${jar[origin]}`, tried.has(origin) && TRIED].filter(Boolean).join('; ')
    const res = await ask(at, { env, headers: cookie ? { ...headers, cookie } : headers })
    if (res.headers.get('location')?.startsWith(origin + BEGIN)) {
      assert.ok(!tried.has(origin), `asks the other address twice: ${[...seen].join(' -> ')}`)
      tried.add(origin)
      seen.delete(at)
      continue
    }
    if (res.headers.getSetCookie().includes(CLEARED)) delete jar[origin]
    if (!REDIRECTS.includes(res.status)) return { at, hash, status: res.status, body: await res.text(), res, seen: [...seen] }
    assert.equal(res.status, 302, at)
    assert.equal(res.headers.get('cache-control'), 'private, no-store', at)
    assert.equal(res.headers.get('vary'), 'cookie', at)
    const [next, ...fragment] = res.headers.get('location').split('#')
    if (fragment.length) hash = fragment.join('#')
    at = next
  }
}

const kindOf = body => ({ [LANDING]: 'landing', [NOT_FOUND]: 'missing' })[body] ?? (body.includes('data-login') ? 'login' : body.includes('id="root"') ? 'app' : 'other')

const NEVER_REDIRECTED = ['/api', '/api/health', '/api/machines/poll?wait=1', '/assets/app/index-CQYqdrw0.js', '/assets/app/missing-12345678.js', '/version.json', '/install.sh', '/install.ps1', '/runner', '/runner/manifest.json', '/runner/0.2.0/cli.mjs', '/runner/latest']

test('the runner and installer paths are never answered with a redirect, because a connected computer that meets one drops its key for good', async () => {
  for (const origin of [SITE, TASK, 'https://www.legan.app']) {
    for (const move of ['on', 'split', 'back', undefined]) {
      for (const cookie of [undefined, 'site-token', 'task-token']) {
        for (const path of NEVER_REDIRECTED) {
          for (const method of ['GET', 'HEAD', 'POST', 'DELETE']) {
            const res = await ask(origin + path, { cookie, method, env: settings(move) })
            assert.ok(!REDIRECTS.includes(res.status), `${method} ${origin}${path} with the move ${move} answered ${res.status}`)
            assert.equal(res.headers.get('location'), null)
            assert.equal(res.headers.get('x-robots-tag'), null)
          }
        }
      }
    }
  }
})

const PAGES = [
  ['/', { out: ['landing', '/'], in: ['app', '/acme'], taskOut: ['login', '/login'] }],
  ['/login?next=%2Facme%2Finbox', { out: ['login'], in: ['app', '/acme/inbox'] }],
  ['/acme', { out: ['app'], in: ['app'] }],
  ['/acme/issue/LEG-1?tab=a&q=%2F%2Fx', { out: ['app'], in: ['app'] }],
  ['/app', { out: ['app'], in: ['app', '/acme'] }],
  ['/app/issue/LEG-1?tab=a', { out: ['app'], in: ['app', '/acme/issue/LEG-1?tab=a'] }],
  ['/pricing', { out: ['missing'], in: ['missing'] }],
]

for (const [state, set] of [['working', null], ['refusing connections', 'refused'], ['answering 503', 503], ['too slow', 'slow']]) {
  test(`every page ends at the right place without a circle while the backend is ${state}`, { timeout: 60_000 }, async () => {
    const people = [[], [SITE], [TASK], [SITE, TASK]].flatMap(places => ['live', 'dead'].map(session => ({ places, session })))
    await Promise.all(PAGES.flatMap(([path, wants]) => [SITE, TASK].flatMap(start => ['on', 'back', 'off', undefined].flatMap(move => people.map(async ({ places, session }) => {
      down = set
      const jar = Object.fromEntries(places.map(origin => [origin, session === 'dead' ? 'dead' : origin === SITE ? 'site-token' : 'task-token']))
      const label = `${start}${path}, move ${move}, ${session} session at ${places.join(' and ') || 'neither'}`
      const moves = move === 'on' && start === SITE && path !== '/pricing' && (path !== '/' || SITE in jar)
      const lands = moves ? TASK : start
      const known = set === null && session === 'live' && lands in jar
      const [page, address = path] = known ? wants.in : (lands === TASK && wants.taskOut) || wants.out
      const end = await follow(start + path, { jar, env: settings(move) })
      assert.equal(end.at, lands + address, label)
      assert.equal(kindOf(end.body), page, label)
      assert.equal(end.status, page === 'missing' ? 404 : 200, label)
      assert.ok(end.seen.length <= 3, label)
      if (lands === TASK) assert.equal(end.res.headers.get('x-robots-tag'), 'noindex', label)
    })))))
  })
}

const FACTORY = ['/acme/factory', '/acme/factory/', '/acme//factory/p1', '/acme/factory/p1/work-orders?view=board', '/acme/factory/p1/agents/c1', '/acme/requirement/REQ-1', '/acme/blueprint/BP-1?a=b', '/acme/work-order/WO-1/review?attempt=2', '/acme/test-case/TC-1', '/acme/test-run/TR-1', '/acme/feedback/FB-1', '/acme/theme/THM-1']
const TASKS = ['/acme/issues', '/acme/issue/LEG-1?tab=a&q=%2F%2Fx', '/acme/factoryx', '/acme/requirements/REQ-1', '/acme/search?q=a&type=factory', '/acme/project/p1?tab=factory', '/acme/document/factory', '/acme/settings/factory']
const loginFor = path => '/login?next=' + encodeURIComponent(path)
const EVERY_KIND = [
  '/', '/login', '/login/', '/kept', '/acme', '/acme/', '/acme?a=b', '/app', '/app/', '/app/issue/LEG-1?tab=a', '/app/factory/p1', '/app/work-order/WO-1?a=b', '/pricing', '/favicon.svg', '/robots.txt',
  ...FACTORY, ...TASKS, ...['/acme', '/app', '/app/issue/LEG-1', '/app/factory/p1', '//evil.example', ...FACTORY, ...TASKS].map(loginFor),
]
const STATES = [undefined, 'on', 'split', 'back']
const PEOPLE = ['none', 'live', 'dead', 'new-'].flatMap(here => ['none', 'live', 'dead', 'new-'].map(there => ({ here, there })))
const jarOf = ({ here, there }) => Object.fromEntries([[SITE, here, 'site'], [TASK, there, 'task']].filter(([, session]) => session !== 'none')
  .map(([origin, session, name]) => [origin, session === 'live' ? `${name}-token` : session === 'new-' ? `new-${name}` : 'dead']))

test('no page at either address goes in a circle or takes more than two steps, in any state, for anyone', async () => {
  live.set('new-site', SITE).set('new-task', TASK)
  await Promise.all(STATES.flatMap(state => [SITE, TASK].flatMap(start => EVERY_KIND.flatMap(path => PEOPLE.map(async person => {
    const end = await follow(start + path, { jar: jarOf(person), env: settings(state) })
    const label = `${state}, ${JSON.stringify(person)}: ${end.seen.join(' -> ')}`
    assert.ok(end.seen.length <= 3, label)
    assert.ok([200, 404].includes(end.status), label)
    if (state === 'split' && kindOf(end.body) === 'app') {
      const place = new URL(end.at).pathname.split('/').filter(Boolean)[1]
      assert.equal(new URL(end.at).origin, place === undefined ? TASK : FACTORY_PAGES.has(place) ? SITE : TASK, label)
    }
  })))))
})

test('split: the Factory is served at legan.app and every other page at task.legan.app, in one step, signed in or not', async () => {
  const env = settings('split')
  for (const cookie of [undefined, 'site-token', 'dead']) {
    for (const [paths, home, away] of [[FACTORY, SITE, TASK], [TASKS, TASK, SITE]]) {
      for (const path of paths) {
        const served = await ask(home + path, { cookie, env })
        assert.equal(served.status, 200, home + path)
        assert.equal(kindOf(await served.text()), 'app')
        for (const page of [path, loginFor(path)]) {
          const moved = await ask(away + page, { cookie, env })
          assert.equal(moved.status, 302, away + page)
          assert.equal(moved.headers.get('location'), home + page)
          assert.equal(moved.headers.get('cache-control'), 'private, no-store')
          assert.equal(moved.headers.get('vary'), 'cookie')
        }
      }
    }
  }
  assert.equal(calls.length, 0)
})

test('split: signing in at legan.app leads to the Factory, and at task.legan.app to the task app', async () => {
  const env = settings('split')
  const end = async (address, jar = {}) => {
    const { at, body } = await follow(address, { jar, env })
    return [at, kindOf(body)]
  }
  const site = () => ({ [SITE]: 'site-token' })
  const task = () => ({ [TASK]: 'task-token' })
  assert.deepEqual(await end(SITE + '/'), [SITE + '/', 'landing'])
  assert.deepEqual(await end(SITE + '/login'), [SITE + '/login', 'login'])
  for (const path of ['/', '/login', '/acme', '/acme/', '/app', loginFor('/acme')]) assert.deepEqual(await end(SITE + path, site()), [SITE + '/acme/factory', 'app'], path)
  assert.deepEqual(await end(SITE + '/acme?a=b', site()), [SITE + '/acme/factory?a=b', 'app'])
  for (const jar of [{}, { [SITE]: 'dead' }, { [TASK]: 'task-token' }]) {
    assert.deepEqual(await end(SITE + '/acme?a=b', { ...jar }), [SITE + '/acme/factory?a=b', 'app'])
    assert.deepEqual(await end(SITE + '/app', { ...jar }), [SITE + '/app/factory', 'app'])
  }
  for (const path of ['/', '/login', '/acme', '/app']) assert.deepEqual(await end(TASK + path, task()), [TASK + '/acme', 'app'], path)
  assert.deepEqual(await end(TASK + '/app/factory/p1', site()), [SITE + '/acme/factory/p1', 'app'])
  assert.deepEqual(await end(SITE + loginFor('/acme/issue/LEG-1')), [TASK + loginFor('/acme/issue/LEG-1'), 'login'])
  assert.deepEqual(await end(TASK + loginFor('/acme/factory/p1'), site()), [SITE + '/acme/factory/p1', 'app'])
  live.set('new-site', SITE)
  assert.deepEqual(await end(SITE + '/', { [SITE]: 'new-site' }), [SITE + '/login', 'login'])
})

test('split: every app page says where each kind of page lives and frames nothing, and no other state says it', async () => {
  const tag = `<meta name="legan-places" content="factory=${SITE} task=${TASK}">\n`
  for (const page of [SITE + '/acme/factory', TASK + '/acme/issues', TASK + '/acme']) {
    const res = await ask(page, { env: settings('split') })
    assert.equal(await res.text(), SHELL.replace('</head>', tag + '</head>'), page)
    assert.equal(res.headers.get('content-security-policy'), APP_CSP)
  }
  for (const state of STATES.filter(state => state !== 'split')) {
    for (const page of [SITE + '/acme/factory', TASK + '/acme/issues']) assert.ok(!(await (await ask(page, { env: settings(state) })).text()).includes('legan-places'), `${page}, ${state}`)
  }
})

test('split: the address says which app it is, keeps both sign-ins linked and takes no text', () => {
  const read = (origin, state) => addressOf(new URL(origin + '/acme'), settings(state))
  for (const [origin, app, other] of [[SITE, 'factory', TASK], [TASK, 'task', SITE]]) {
    assert.deepEqual(read(origin, 'split'), { serves: app === 'task' ? 'task' : 'site', app, places: { factory: SITE, task: TASK }, other, linked: true, textAt: null, end: TASK })
    for (const state of STATES.filter(state => state !== 'split')) assert.deepEqual([read(origin, state).app, read(origin, state).places], [null, null])
  }
})

test('split: logging out ends the sign-in at both addresses, and /kept answers the other address alone', async () => {
  for (const own of [SITE, TASK]) {
    const jar = { [SITE]: 'site-token', [TASK]: 'task-token' }
    live = new Map([['site-token', SITE], ['task-token', TASK]])
    const end = await follow(own + '/logout', { jar, env: settings('split'), headers: { referer: own + '/' } })
    assert.equal(kindOf(end.body), 'login')
    assert.deepEqual([jar, live.size], [{}, 0])
    const res = await ask(own + '/kept', { env: settings('split') })
    assert.match(res.headers.get('content-security-policy'), new RegExp(`frame-ancestors ${own === SITE ? TASK : SITE}$`))
  }
})

test('an old page address goes to the same page at the new address at once, never stored, signed in or not, without asking the backend', async () => {
  for (const cookie of [undefined, 'site-token', 'dead']) {
    for (const method of ['GET', 'HEAD']) {
      for (const path of ['/login', '/login/', '/login?next=%2Facme', '/acme', '/acme/', '/acme/issue/LEG-1?tab=a&tab=b', '/app', '/app/projects?x=%20', '/app/old.js', '/acme/%2F%2Fevil.example', '/acme//evil.example/x', '/acme/T%C3%A0i-li%E1%BB%87u', ...(cookie ? ['/?a=b'] : [])]) {
        const res = await ask(SITE + path, { method, cookie })
        assert.equal(res.status, 302, path)
        assert.equal(res.headers.get('location'), TASK + path)
        assert.equal(res.headers.get('cache-control'), 'private, no-store')
        assert.equal(res.headers.get('vary'), 'cookie')
      }
    }
  }
  assert.equal(calls.length, 0)
})

test('the move to the new login page lets a sign-in link keep its token, and a login that is already done drops it', async () => {
  assert.ok(!(await ask(SITE + '/login')).headers.get('location').includes('#'))
  for (const [origin, cookie, move] of [[TASK, 'task-token', 'on'], [SITE, 'site-token', 'back'], [SITE, 'site-token', undefined]]) {
    assert.equal((await ask(origin + '/login', { cookie, env: settings(move) })).headers.get('location'), origin + '/acme#')
  }
})

test('a path that names another site never leads there', async () => {
  const evil = ['//evil.example/x', '/\\evil.example', '/%2F%2Fevil.example', '/%5Cevil.example', '//evil.example', '///evil.example', '/https://evil.example', '/@evil.example', '/acme//evil.example', '/acme/..//evil.example', '/app//evil.example', '/app/\\evil.example', '/login//evil.example', '/.evil.example', '/acme/%0d%0aLocation:%20https://evil.example', '/logout//evil.example', '/' + 'a/'.repeat(8000), '/acme/' + 'x'.repeat(15_000)]
  for (const path of evil) {
    for (const origin of [SITE, TASK]) {
      for (const cookie of [undefined, 'site-token']) {
        const res = await ask(origin + path, { cookie, headers: FROM_APP })
        const location = res.headers.get('location')
        if (location) assert.ok([SITE, TASK].includes(new URL(location).origin), `${origin}${path.slice(0, 60)} leads to ${location.slice(0, 80)}`)
      }
    }
    assert.equal(new URL(samePageAt(TASK, new URL(SITE + path))).origin, TASK, path.slice(0, 60))
  }
  for (const next of ['//evil.example/x', 'https://evil.example', '/\\evil.example', '/logout/../..//evil.example']) {
    const res = await ask(`${TASK}/login?next=${encodeURIComponent(next)}`, { cookie: 'site-token' })
    assert.equal(res.headers.get('location'), TASK + '/acme#')
  }
})

test('without TASK_ORIGIN nothing changes, whatever TASK_MOVE says', async () => {
  for (const TASK_ORIGIN of [undefined, '', 'not an address']) {
    for (const TASK_MOVE of ['on', undefined]) {
      const env = { ASSETS, BACKEND_ORIGIN: API, TASK_ORIGIN, TASK_MOVE }
      const shell = await ask(SITE + '/acme', { cookie: 'site-token', env })
      assert.equal(await shell.text(), SHELL)
      assert.equal(shell.headers.get('content-security-policy'), APP_CSP)
      assert.equal(kindOf(await (await ask(SITE + '/login', { env })).text()), 'login')
      assert.equal((await ask(SITE + '/kept', { env })).status, 404)
      assert.equal((await ask(TASK + '/', { env })).status, 200)
    }
  }
  const out = await ask(SITE + '/logout', { cookie: 'site-token', headers: FROM_APP, env: { ASSETS, BACKEND_ORIGIN: API } })
  assert.equal(out.headers.get('location'), SITE + '/login?here#')
  assert.deepEqual(out.headers.getSetCookie(), [markAt(SERVER_TIME), CLEARED])
  assert.ok(!live.has('site-token'))
})

test('the settings are read on every request, and the address is the whole host with its port', async () => {
  const env = { ASSETS, BACKEND_ORIGIN: API, TASK_ORIGIN: 'http://task.legan.localhost:4100' }
  const old = 'http://legan.localhost:4100/acme?a=b'
  assert.equal((await ask(old, { env })).status, 200)
  env.TASK_MOVE = 'on'
  assert.equal((await ask(old, { env })).headers.get('location'), 'http://task.legan.localhost:4100/acme?a=b')
  assert.equal((await ask('http://task.legan.localhost:4200/acme', { env })).headers.get('location'), 'http://task.legan.localhost:4100/acme')
  assert.match(await (await ask('http://task.legan.localhost:4100/acme', { env })).text(), /<meta name="legan-other-address" content="http:\/\/legan\.localhost:4100">/)
  env.TASK_MOVE = 'off'
  assert.equal((await ask(old, { env })).status, 200)
})

test('the app page names the other address and may frame it only where unsent text can still be there', async () => {
  for (const [own, move, other] of [[TASK, 'on', SITE], [SITE, 'back', TASK], [TASK, 'back', null], [SITE, 'off', null], [TASK, 'off', null], [SITE, undefined, null], [TASK, undefined, null]]) {
    for (const path of ['/acme/inbox', '/app']) {
      const res = await ask(own + path, { env: settings(move) })
      const label = `${own}${path}, move ${move}`
      assert.equal(await res.text(), other ? SHELL.replace('</head>', `<meta name="legan-other-address" content="${other}">\n</head>`) : SHELL, label)
      assert.equal(res.headers.get('content-security-policy'), other ? `${APP_CSP}; frame-src 'self' ${other}` : APP_CSP, label)
      assert.match(res.headers.get('link'), /modulepreload/, label)
    }
  }
  STAYS_ON_SITE.add('blueprint')
  assert.equal(await (await ask(SITE + '/acme/blueprint')).text(), SHELL)
})

test('/kept can be framed by the other address alone, runs its one script and nothing else, and is gone when there was no move', async () => {
  for (const [own, other] of [[SITE, TASK], [TASK, SITE]]) {
    for (const move of ['on', 'back']) {
      const res = await ask(own + '/kept', { cookie: 'site-token', env: settings(move) })
      assert.equal(res.status, 200)
      assert.equal(await res.text(), KEPT)
      assert.equal(res.headers.get('content-security-policy'), `default-src 'none'; script-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors ${other}`)
      assert.equal(res.headers.get('x-frame-options'), null)
      assert.equal(res.headers.get('cache-control'), 'no-store')
      assert.equal(res.headers.get('x-robots-tag'), 'noindex')
      assert.equal(res.headers.get('x-content-type-options'), 'nosniff')
    }
    for (const move of ['off', undefined, 'yes']) {
      const res = await ask(own + '/kept', { env: settings(move) })
      assert.equal(res.status, 404)
      assert.equal(res.headers.get('x-frame-options'), APP_HEADERS['x-frame-options'])
    }
    assert.equal((await ask(own + '/assets/app/kept')).status, 404)
    assert.equal((await ask(own + '/assets/app/kept.html')).status, 404)
  }
  assert.equal(calls.length, 0)
})

test('a page named in STAYS_ON_SITE is served on the old address while everything else moves', async () => {
  assert.equal(STAYS_ON_SITE.size, 0)
  assert.equal((await ask(SITE + '/acme/blueprint')).status, 302)
  STAYS_ON_SITE.add('blueprint')
  for (const cookie of [undefined, 'site-token']) {
    for (const path of ['/acme/blueprint', '/acme/blueprint/', '/acme/blueprint/B-1?tab=a']) {
      const res = await ask(SITE + path, { cookie })
      assert.equal(res.status, 200, path)
      const body = await res.text()
      assert.equal(kindOf(body), 'app')
      assert.equal(body, SHELL, path)
    }
  }
  for (const path of ['/acme', '/acme/', '/acme/inbox', '/acme/blueprints', '/acme/issue/blueprint', '/login']) {
    for (const cookie of [undefined, 'site-token']) assert.equal((await ask(SITE + path, { cookie })).headers.get('location'), TASK + path)
  }
})

test('the new address serves the app alone: none of the landing page, and no robots.txt that would hide noindex from a crawler', async () => {
  for (const path of ['/index', '/index.html', '/robots.txt', '/sitemap.xml', '/og.png', '/canopy.0123456789.webp', '/landing.12345678.js', '/404', '/pricing', '/fonts/../robots.txt', '/fonts/x/y.woff2', '/.well-known/security.txt', '/logo.png']) {
    const res = await ask(TASK + path)
    assert.equal(res.status, 404, path)
    assert.equal(await res.text(), NOT_FOUND, path)
    assert.equal(res.headers.get('x-robots-tag'), 'noindex', path)
  }
  for (const path of ['/favicon.svg', '/fonts/InterVariable.0123456789.woff2']) assert.equal(await (await ask(TASK + path)).text(), 'file ' + path)
  for (const path of ['/', '/login', '/acme', '/app']) assert.equal((await ask(TASK + path)).headers.get('x-robots-tag'), 'noindex', path)
  for (const move of ['on', 'back', undefined]) {
    const robots = await ask(SITE + '/robots.txt', { env: settings(move) })
    assert.equal(robots.status, 200)
    assert.equal(robots.headers.get('x-robots-tag'), null)
  }
})

test('www still leads to legan.app, and an old link on it reaches the new address', async () => {
  const res = await ask('https://www.legan.app/acme/inbox?a=b')
  assert.equal(res.status, 301)
  assert.equal(res.headers.get('location'), SITE + '/acme/inbox?a=b')
})

for (const [state, set] of [['working', null], ['refusing connections', 'refused'], ['refusing the request', 403], ['too slow', 'slow']]) {
  test(`logging out from the app ends every session there is and stops at a login page while the backend is ${state}`, async () => {
    let people = 0
    await Promise.all([SITE, TASK].flatMap(own => ['on', 'back', 'off', undefined].flatMap(move => [{}, { 'sec-fetch-site': 'same-origin', 'sec-fetch-dest': 'document' }, { 'sec-fetch-site': 'same-site' }].flatMap(sent => [[], [SITE], [TASK], [SITE, TASK]].map(async places => {
      down = set
      const person = people++
      const jar = Object.fromEntries(places.map(origin => [origin, `person-${person}-${origin === SITE ? 'site' : 'task'}`]))
      for (const [origin, session] of Object.entries(jar)) live.set(session, origin)
      const mine = { ...jar }
      const label = `${own}, move ${move}, signed in at ${places.join(' and ') || 'neither'}`
      const other = own === SITE ? TASK : SITE
      const linked = move === 'on' || move === 'back'
      const end = await follow(own + '/logout', { jar, env: settings(move), headers: { referer: own + '/', ...sent } })
      const last = move === 'on' ? TASK : move === 'back' ? SITE : own
      assert.deepEqual(end.seen, [own + '/logout', ...(linked ? [other + '/logout?last'] : []), last + '/login?here'], label)
      assert.equal(kindOf(end.body), 'login', label)
      assert.equal(end.hash, '', label)
      for (const origin of places) {
        const ended = origin === own || linked
        assert.equal(origin in jar, !ended, label)
        if (set === null) assert.equal(live.has(mine[origin]), !ended, label)
      }
    })))))
    assert.equal(lines.some(line => line.includes('logout.session_not_ended')), set !== null)
  })
}

test('no hop of logging out hides the Referer, because the next address needs it to end its session', async () => {
  for (const own of [SITE, TASK]) {
    for (const move of ['on', 'back']) {
      for (const path of ['/logout', '/logout?last']) {
        const res = await ask(own + path, { cookie: 'site-token', headers: FROM_APP, env: settings(move) })
        assert.deepEqual(res.headers.getSetCookie(), [markAt(SERVER_TIME), CLEARED])
        assert.equal(res.headers.get('referrer-policy'), null)
      }
    }
  }
})

test('logging out calls the backend as the address the person is on', async () => {
  for (const [own, cookie] of [[SITE, 'site-token'], [TASK, 'task-token']]) {
    calls = []
    await ask(own + '/logout', { cookie, headers: { ...FROM_APP, authorization: 'Bearer x', 'x-legan-origin': 'https://evil.example', 'cf-connecting-ip': '203.0.113.7' }, env: settings('on', { EDGE_SECRET: 's3cret' }) })
    assert.equal(calls.length, 1)
    const [{ path, method, headers, body }] = calls
    assert.deepEqual([method, path, body], ['POST', '/api/auth/sign-out', '{}'])
    assert.deepEqual(Object.fromEntries(headers), {
      'content-type': 'application/json', cookie: `__Host-legan_session=${cookie}`, origin: own, 'x-forwarded-host': new URL(own).host, 'x-forwarded-proto': 'https',
      'x-legan-client-ip': '203.0.113.7', 'x-legan-edge': 's3cret', 'x-legan-origin': own,
    })
    assert.ok(!live.has(cookie))
  }
})

test('only a page of ours, opened as a page, ends a session', async () => {
  const refused = [
    { headers: { ...FROM_APP, 'sec-fetch-site': 'cross-site' } },
    { headers: { ...FROM_APP, 'sec-fetch-site': 'none' } },
    { headers: { ...FROM_APP, 'sec-fetch-dest': 'image' } },
    { headers: { ...FROM_APP, 'sec-fetch-dest': 'iframe' } },
    { headers: { ...FROM_APP, 'sec-fetch-dest': 'empty' } },
    { headers: { 'sec-fetch-site': 'same-origin', 'sec-fetch-dest': 'document' } },
    { headers: {} },
    ...['https://evil.example/', 'https://docs.legan.app/', 'https://legan.app.evil.example/', 'http://legan.app/', 'https://legan.app:8443/', 'about:blank', 'legan.app'].map(referer => ({ headers: { ...FROM_APP, referer } })),
    { headers: FROM_APP, method: 'HEAD' },
  ]
  for (const own of [SITE, TASK]) {
    for (const move of ['on', 'back', undefined]) {
      for (const path of ['/logout', '/logout?last', '/logout?next=https://evil.example']) {
        for (const asked of refused) {
          const res = await ask(own + path, { cookie: 'site-token', env: settings(move), ...asked })
          assert.equal(res.status, 302)
          assert.equal(res.headers.get('location'), (move === 'on' ? TASK : move === 'back' ? SITE : own) + '/login?here#')
          assert.equal(res.headers.get('set-cookie'), null, JSON.stringify(asked))
        }
      }
    }
  }
  assert.equal(calls.length, 0)
  assert.equal(live.size, 2)
})

test('split: without a session, the sign-in page first asks the other address, and in no other state', async () => {
  for (const [own, page] of [[SITE, '/acme/factory/p1?a=b#c'], [TASK, '/acme/inbox?a=b#c']]) {
    const asked = (path, more = {}) => ask(own + path, { env: settings('split'), ...more })
    const first = await asked(loginFor(page))
    assert.equal(first.status, 302)
    assert.equal(first.headers.get('location'), `${own}${BEGIN}?next=${encodeURIComponent(page)}`)
    assert.equal(first.headers.get('cache-control'), 'private, no-store')
    for (const path of ['/login', loginFor('https://evil.example/acme'), loginFor('//evil.example'), loginFor('/login')]) {
      assert.equal((await asked(path)).headers.get('location'), own + BEGIN, path)
    }
    assert.equal((await asked('/login', { cookie: 'ended-token' })).headers.get('location'), own + BEGIN)
    for (const state of STATES.filter(state => state !== 'split')) {
      const res = await asked('/login', { env: settings(state) })
      assert.ok(!(res.headers.get('location') ?? '').includes(BEGIN), String(state))
    }
  }
  assert.equal((await ask(SITE + '/login', { env: { ASSETS, BACKEND_ORIGIN: API, TASK_MOVE: 'split' } })).status, 200)
})

test('split: the other address is asked once: a hand-over cookie, an answer, a mail link, a session or a HEAD request shows the page', async () => {
  live.set('new-token', SITE)
  for (const [own, page, token] of [[SITE, '/acme/factory', 'site-token'], [TASK, '/acme/inbox', 'task-token']]) {
    const next = '&next=' + encodeURIComponent(page)
    const shown = async (path, more = {}) => {
      const res = await ask(own + path, { env: settings('split'), ...more })
      assert.equal(res.status, 200, path)
    }
    await shown('/login', { headers: { cookie: TRIED } })
    await shown('/login?a' + next, { headers: { cookie: 'a=b; ' + TRIED } })
    await shown('/login?mail')
    await shown('/login?here')
    await shown('/login?here' + next)
    await shown('/login', { method: 'HEAD' })
    await shown('/login', { cookie: 'new-token' })
    assert.equal((await ask(own + loginFor(page), { cookie: token, env: settings('split') })).headers.get('location'), own + page + '#')
  }
})

test('a logout leaves the time the server gave it at each address, and the time of the Worker only when the server gave none', async () => {
  for (const state of STATES) {
    for (const own of [SITE, TASK]) {
      for (const path of ['/logout', '/logout?last']) {
        for (const cookie of ['site-token', undefined]) {
          const out = async () => {
            const res = await ask(own + path, { cookie, headers: FROM_APP, env: settings(state) })
            assert.equal(res.status, 302)
            return res.headers.getSetCookie()
          }
          down = null
          assert.deepEqual(await out(), [markAt(SERVER_TIME), CLEARED])
          for (const broken of ['refused', 503]) {
            down = broken
            const before = Date.now()
            const [mark, cleared] = await out()
            const time = Number(/=(\d+);/.exec(mark)?.[1])
            assert.ok(time >= before && time <= Date.now(), mark)
            assert.deepEqual([mark, cleared], [markAt(time), CLEARED])
          }
        }
      }
    }
  }
})

test('split: a logout ends at a sign-in page that asks nobody, also when it is loaded again', async () => {
  const env = settings('split')
  for (const [own, token] of [[SITE, 'site-token'], [TASK, 'task-token']]) {
    for (const broken of [null, 503]) {
      down = broken
      const end = await follow(own + '/logout', { jar: { [own]: token }, env, headers: { referer: own + '/' } })
      down = null
      assert.equal(end.at, TASK + '/login?here')
      const again = await ask(end.at, { env })
      assert.equal(again.status, 200)
      assert.equal(kindOf(await again.text()), 'login')
    }
  }
})

test('split: the marks in the address of the sign-in page only ever keep the hand-over from starting', async () => {
  for (const own of [SITE, TASK]) {
    for (const mark of ['here', 'mail', 'here=1', 'mail=begin', 'here&mail']) {
      for (const state of STATES) {
        const res = await ask(`${own}/login?${mark}`, { env: settings(state) })
        assert.ok(!(res.headers.get('location') ?? '').includes(BEGIN), `${own}, ${mark}, ${state}`)
        if (state === 'split') assert.equal(res.status, 200)
      }
    }
  }
})

test('split: a hand-over step without an answer from the backend shows the sign-in page, and any other answer passes unchanged', async () => {
  for (const [own, page] of [[SITE, '/acme/factory'], [TASK, '/acme/inbox']]) {
    for (const step of ['begin', 'issue', 'finish']) {
      for (const broken of ['refused', 'slow', 503, 404]) {
        down = broken
        const res = await ask(`${own}/api/auth/handover/${step}?next=${encodeURIComponent(page)}&token=x`, { env: settings('split') })
        assert.equal(res.status, 302)
        assert.equal(res.headers.get('location'), `${own}/login?here&next=${encodeURIComponent(page)}`)
      }
      down = null
      assert.equal(await (await ask(`${own}/api/auth/handover/${step}`, { env: settings('split') })).text(), 'api')
    }
    down = 503
    assert.equal((await ask(own + BEGIN + '?next=%2F%2Fevil.example', { env: settings('split') })).headers.get('location'), own + '/login?here')
    assert.equal((await ask(own + BEGIN, { env: settings('split', { BACKEND_ORIGIN: '' }) })).headers.get('location'), own + '/login?here')
  }
})

test('the backend hears which address a request came to, and never a copy the visitor sent', async () => {
  for (const own of [SITE, TASK]) {
    for (const path of ['/api/me', '/login']) {
      for (const env of [settings('back'), settings(undefined), { ASSETS, BACKEND_ORIGIN: API }]) {
        calls = []
        await ask(own + path, { cookie: 'site-token', headers: { 'x-legan-origin': 'https://evil.example', 'x-forwarded-host': 'evil.example' }, env })
        assert.equal(calls[0].headers.get('x-legan-origin'), own, own + path)
        assert.equal(calls[0].headers.get('x-forwarded-host'), new URL(own).host)
      }
    }
  }
})

test('each move leaves one line with the kind of page and nothing about who or what', async () => {
  for (const [path, page] of [['/?q=secret', 'home'], ['/login?next=%2Fsecret', 'login'], ['/acme/issue/LEG-1?q=secret', 'workspace'], ['/app/secret', 'app']]) {
    lines = []
    await ask(SITE + path, { cookie: 'site-token' })
    assert.deepEqual(lines, [JSON.stringify({ event: 'address.moved', page })], path)
  }
  lines = []
  for (const path of ['/', '/robots.txt', '/pricing', '/api/me', '/logout', '/kept']) await ask(SITE + path)
  for (const path of ['/', '/login', '/acme']) await ask(TASK + path)
  for (const path of ['/login', '/acme']) await ask(SITE + path, { env: settings('back') })
  assert.deepEqual(lines, [])
})

test('the published settings name the new address, keep the switch out, and keep the Worker name that task email is bound to', () => {
  const config = JSON.parse(readFileSync(join(import.meta.dirname, '../wrangler.jsonc'), 'utf8'))
  assert.equal(config.name, 'legan-web')
  assert.equal(config.vars.TASK_ORIGIN, TASK)
  assert.equal('TASK_MOVE' in config.vars, false)
  assert.deepEqual(config.routes.map(route => route.pattern), ['legan.app', 'www.legan.app', 'task.legan.app'])
  assert.ok(config.routes.every(route => route.custom_domain === true))
})
