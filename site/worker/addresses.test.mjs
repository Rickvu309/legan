import { test, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import worker from './index.js'
import { safeNext } from '../../app/src/lib/address.ts'
import { PRODUCTS } from '../products.js'
import { STAYS_ON_SITE, addressOf, samePageAt } from './addresses.js'
import { APP_CSP, APP_HEADERS } from './headers.js'

const SITE = 'https://legan.app'
const TASK = 'https://task.legan.app'
const OFFICE = 'https://office.legan.app'
const FACTORY = 'https://factory.legan.app'
const API = 'https://api.example.test'
const FROM_APP = { referer: SITE + '/', 'sec-fetch-site': 'same-origin', 'sec-fetch-dest': 'document' }
const CLEARED = '__Host-legan_session=; Max-Age=0; Path=/; HttpOnly; Secure; SameSite=Lax'
const markAt = time => `__Host-legan_signed_out=${time}; Max-Age=34560000; Path=/; HttpOnly; Secure; SameSite=Lax`
const SERVER_TIME = 1700000000123
const NOBODY = '__Secure-legan_family=none; Max-Age=34560000; Domain=legan.app; Path=/; HttpOnly; Secure; SameSite=Lax'
const REDIRECTS = [301, 302, 303, 307, 308]
const SHELL = '<!doctype html><html lang="en"><head><script src="/assets/app/recover.js"></script><script type="module" crossorigin src="/assets/app/index-CQYqdrw0.js"></script></head><body><div id="root"></div></body></html>'
const LOGIN = SHELL.replace('id="root"', 'id="root" data-login')
const LANDING = '<!doctype html><title>landing</title>'
const NOT_FOUND = '<!doctype html><title>not found</title>'
const CHOOSE = SHELL.replace('id="root"', 'id="root" data-choose')
const UNSENT = SHELL.replace('id="root"', 'id="root" data-unsent')
const CONSENT = SHELL.replace('id="root"', 'id="root" data-consent')
const KEPT = '<!doctype html><script src="/assets/app/kept.js"></script>'

const ASSETS = {
  async fetch(input) {
    const { pathname } = new URL(input instanceof Request ? input.url : input)
    const page = { '/': LANDING, '/home': 'the home page', '/assets/app/': SHELL, '/assets/app/login': LOGIN, '/assets/app/choose': CHOOSE, '/assets/app/unsent': UNSENT, '/assets/app/oauth': CONSENT, '/404': NOT_FOUND, '/assets/app/kept': KEPT }[pathname]
    if (page) return new Response(page, { headers: { 'content-type': 'text/html' } })
    if (/\.[a-z0-9]+$/.test(pathname) && !pathname.includes('missing')) return new Response('file ' + pathname)
    return new Response(NOT_FOUND, { status: 404, headers: { 'content-type': 'text/html' } })
  },
}

const LISTED = structuredClone(PRODUCTS)
const SEEN = structuredClone(PRODUCTS)
const beforeOffice = products => Object.assign(products.find(product => product.key === 'task'), { address: TASK, nextAddress: OFFICE, oldAddresses: [] })
const SMALL = ['router', 'bot']
const setSmall = (products, change) => {
  for (const product of products) if (SMALL.includes(product.key)) Object.assign(product, { open: false, ready: undefined, oldAddresses: [] }, change)
}
beforeOffice(PRODUCTS)
setSmall(PRODUCTS)
setSmall(SEEN)

let live
let down
let calls
let lines
let late
const real = { fetch: globalThis.fetch, timeout: AbortSignal.timeout, log: console.log, warn: console.warn }
const waits = new WeakMap()
const givesUp = signal => new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)))

beforeEach(() => {
  live = new Map([['site-token', SITE], ['task-token', TASK]])
  down = null
  late = {}
  calls = []
  lines = []
  AbortSignal.timeout = ms => {
    const signal = real.timeout.call(AbortSignal, 1)
    waits.set(signal, ms)
    return signal
  }
  console.log = line => lines.push(String(line))
  console.warn = line => lines.push(String(line))
  globalThis.fetch = async (target, init) => {
    const url = new URL(target)
    const headers = new Headers(init.headers)
    calls.push({ path: url.pathname, method: init.method ?? 'GET', headers, body: init.body })
    if (down === 'refused') throw new TypeError('fetch failed')
    if (down === 'slow') return givesUp(init.signal)
    if (late[url.pathname]?.shift() > waits.get(init.signal)) return givesUp(init.signal)
    if (down === 'old') return new Response(null, { status: 204 })
    if (down === 'split') return new Response(null, { status: 204, headers: [['set-cookie', NOBODY], ['set-cookie', markAt(SERVER_TIME)], ['set-cookie', CLEARED], ['set-cookie', 'other=1']] })
    if (down === 'page') return new Response('<!doctype html>', { status: 200, headers: { 'content-type': 'text/html' } })
    if (down === 'garbage') return new Response('{', { status: 200 })
    if (down === 302) return new Response(null, { status: 302, headers: { location: 'https://evil.example/' } })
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
  AbortSignal.timeout = real.timeout
  console.log = real.log
  console.warn = real.warn
  STAYS_ON_SITE.clear()
})

const settings = (move, extra = {}) => ({ ASSETS, BACKEND_ORIGIN: API, SITE_ORIGIN: SITE, ...(move === undefined ? {} : { TASK_MOVE: move }), ...(move === 'split' ? { SPLIT_SINCE: SINCE } : {}), ...extra })
const ask = (address, { cookie, method = 'GET', headers = {}, env = settings('on') } = {}) =>
  worker.fetch(new Request(address, { method, headers: { ...(cookie ? { cookie: `__Host-legan_session=${cookie}` } : {}), ...headers } }), env)

const BEGIN = '/api/auth/handover/begin'
const STILL_IN = /<meta name="legan-sign-in" content="still-in">\n<\/head>/
const SINCE = '1798000000000'

function handedOver(address, jar) {
  const { origin, searchParams } = new URL(address)
  const next = searchParams.get('next')
  const query = next ? '&next=' + encodeURIComponent(next) : ''
  assert.notEqual(origin, SITE, 'legan.app asks nobody')
  if (!live.has(jar[SITE]) || jar[SITE].startsWith('new-')) return `${SITE}/login?app=${nameOf(origin)}${query}`
  jar[origin] = `${nameOf(origin)}-handed`
  live.set(jar[origin], origin)
  return origin + (next ?? '/')
}

async function follow(address, { jar = {}, env, headers = {} }) {
  const seen = []
  const met = new Set()
  let at = address
  let hash = ''
  for (;;) {
    const { origin } = new URL(at)
    const step = `${at} ${jar[origin] ?? ''}`
    assert.ok(!met.has(step), `goes in a circle: ${[...seen, at].join(' -> ')}`)
    met.add(step)
    seen.push(at)
    const res = await ask(at, { cookie: jar[origin], env, headers })
    if (res.headers.get('location')?.startsWith(origin + BEGIN)) {
      at = handedOver(res.headers.get('location'), jar)
      continue
    }
    if (res.headers.getSetCookie().includes(CLEARED)) delete jar[origin]
    if (!REDIRECTS.includes(res.status)) return { at, hash, status: res.status, body: await res.text(), res, seen }
    assert.equal(res.status, 302, at)
    assert.equal(res.headers.get('cache-control'), 'private, no-store', at)
    assert.equal(res.headers.get('vary'), 'cookie', at)
    const [next, ...fragment] = res.headers.get('location').split('#')
    if (fragment.length) hash = fragment.join('#')
    at = next
  }
}

const kindOf = body => ({ [LANDING]: 'landing', [NOT_FOUND]: 'missing' })[body] ?? (body.includes('data-choose') ? 'choose' : body.includes('data-unsent') ? 'unsent' : body.includes('data-consent') ? 'consent' : body.includes('data-login') ? 'login' : body.includes('id="root"') ? 'app' : 'other')

const NEVER_REDIRECTED = ['/api', '/api/health', '/api/machines/poll?wait=1', '/assets/app/index-CQYqdrw0.js', '/assets/app/missing-12345678.js', '/version.json', '/install.sh', '/install.ps1', '/runner', '/runner/manifest.json', '/runner/0.2.0/cli.mjs', '/runner/latest']

test('the runner and installer paths are never answered with a redirect, because a connected computer that meets one drops its key for good', async () => {
  for (const origin of [SITE, TASK, FACTORY, 'https://www.legan.app']) {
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
  ['/app/settings/connections/email?from=mail', { out: ['app'], in: ['app', '/acme/settings/connections/email?from=mail'] }],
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

const FACTORY_PATHS = ['/acme/factory', '/acme/factory/', '/acme//factory/p1', '/acme/factory/p1/work-orders?view=board', '/acme/factory/p1/agents/c1', '/acme/requirement/REQ-1', '/acme/blueprint/BP-1?a=b', '/acme/work-order/WO-1/review?attempt=2', '/acme/test-case/TC-1', '/acme/test-run/TR-1', '/acme/feedback/FB-1', '/acme/theme/THM-1']
const TASKS = ['/acme/issues', '/acme/issue/LEG-1?tab=a&q=%2F%2Fx', '/acme/factoryx', '/acme/requirements/REQ-1', '/acme/search?q=a&type=factory', '/acme/project/p1?tab=factory', '/acme/document/factory', '/acme/settings/factory']
const loginFor = path => '/login?next=' + encodeURIComponent(path)
const EVERY_KIND = [
  '/', '/login', '/login/', '/kept', '/acme', '/acme/', '/acme?a=b', '/app', '/app/', '/app/issue/LEG-1?tab=a', '/app/factory/p1', '/app/work-order/WO-1?a=b', '/pricing', '/favicon.svg', '/robots.txt',
  ...FACTORY_PATHS, ...TASKS, ...['/acme', '/app', '/app/issue/LEG-1', '/app/factory/p1', '//evil.example', ...FACTORY_PATHS, ...TASKS].map(loginFor),
]
const STATES = [undefined, 'on', 'split', 'back']
const ALL = [SITE, TASK, FACTORY]
const NAME_TAG = /<meta name="legan-kept" content="[0-9a-f]{16}">\n/
const NAMES = new Map([[SITE, 'site'], [TASK, 'task'], [FACTORY, 'factory']])
const nameOf = origin => new URL(origin).hostname.split('.')[0]
const SESSIONS = ['none', 'live', 'dead']
const PEOPLE = [...SESSIONS.flatMap(site => SESSIONS.flatMap(task => SESSIONS.map(factory => [site, task, factory]))), ['new', 'new', 'new'], ['new', 'none', 'live'], ['live', 'new', 'none'], ['none', 'live', 'new']]
const jarOf = person => Object.fromEntries(ALL.map((origin, i) => [origin, person[i]]).filter(([, session]) => session !== 'none')
  .map(([origin, session]) => [origin, { live: `${NAMES.get(origin)}-token`, new: `new-${NAMES.get(origin)}`, dead: 'dead' }[session]]))
const inWorkspace = path => path.split('?')[0].split('/').filter(Boolean)[1]
const livesAt = path => (PRODUCTS.find(product => product.key === 'factory').pages.includes(inWorkspace(path)) ? FACTORY : TASK)

test('no page at any address goes in a circle or takes more steps than the way to legan.app and back, in any state, for anyone, and in split every app page ends where it lives', async () => {
  live.set('factory-token', FACTORY)
  for (const [origin, name] of NAMES) live.set(`new-${name}`, origin)
  await Promise.all(STATES.flatMap(state => ALL.flatMap(start => EVERY_KIND.flatMap(path => PEOPLE.map(async person => {
    const jar = jarOf(person)
    const end = await follow(start + path, { jar, env: settings(state) })
    const label = `${state}, ${person}: ${end.seen.join(' -> ')}`
    assert.ok(end.seen.length <= (state === 'split' ? 6 : 3), label)
    assert.ok([200, 404].includes(end.status), label)
    const { origin, pathname } = new URL(end.at)
    const kind = kindOf(end.body)
    if (state !== 'split') {
      if (['on', 'back'].includes(state) && end.at === FACTORY + '/kept') assert.equal(kind, 'other', label)
      else assert.notEqual(origin, FACTORY, label)
      assert.notEqual(kind, 'choose', label)
    } else if (kind === 'app') assert.equal(origin, inWorkspace(pathname) === undefined ? TASK : livesAt(pathname), label)
    else if (['choose', 'landing'].includes(kind)) assert.equal(origin, SITE, label)
  })))))
})

test('split: each app is served at its own address and leads to every other page in one step, signed in or not', async () => {
  const env = settings('split')
  for (const cookie of [undefined, 'site-token', 'dead']) {
    for (const [paths, home] of [[FACTORY_PATHS, FACTORY], [TASKS, TASK]]) {
      for (const path of paths) {
        const served = await ask(home + path, { cookie, env })
        assert.equal(served.headers.get('x-robots-tag'), 'noindex')
        if (cookie) {
          assert.equal(served.status, 200, home + path)
          assert.equal(kindOf(await served.text()), 'app')
        } else {
          assert.equal(served.status, 302, home + path)
          assert.equal(served.headers.get('location'), home + loginFor(safeNext(path, home)))
        }
        for (const away of ALL.filter(origin => origin !== home)) {
          for (const [page, end] of [[path, ''], [loginFor(path), '#']]) {
            const moved = await ask(away + page, { cookie, env })
            assert.equal(moved.status, 302, away + page)
            assert.equal(moved.headers.get('location'), home + page + end)
            assert.equal(moved.headers.get('cache-control'), 'private, no-store')
            assert.equal(moved.headers.get('vary'), 'cookie')
          }
        }
      }
    }
  }
  assert.equal(calls.length, 0)
})

test('split: signing in leads to the page that offers the apps at legan.app, and to its own app at the other two', async () => {
  const env = settings('split')
  live.set('factory-token', FACTORY)
  const end = async (address, jar = {}) => {
    const { at, body } = await follow(address, { jar: { ...jar }, env })
    return [at, kindOf(body)]
  }
  const [site, task, factory] = ALL.map(origin => ({ [origin]: `${NAMES.get(origin)}-token` }))
  const hubLogin = (app, next) => `${SITE}/login?app=${app}${next ? '&next=' + encodeURIComponent(next) : ''}`
  assert.deepEqual(await end(SITE + '/'), [SITE + '/', 'landing'])
  assert.deepEqual(await end(SITE + '/login'), [SITE + '/login', 'login'])
  for (const path of ['/', '/login', '/acme', '/app', loginFor('/acme'), loginFor('/app')]) assert.deepEqual(await end(SITE + path, site), [SITE + '/acme', 'choose'], path)
  assert.deepEqual(await end(SITE + '/acme'), [SITE + loginFor('/acme'), 'login'])
  assert.deepEqual(await end(SITE + '/acme?choose&x=1'), [SITE + loginFor('/acme?choose'), 'login'])
  assert.deepEqual(await end(SITE + loginFor('/acme?choose'), site), [SITE + '/acme?choose', 'choose'])
  assert.deepEqual(await end(SITE + '/?choose', site), [SITE + '/acme?choose', 'choose'])
  assert.deepEqual(await end(SITE + '/?choose'), [SITE + '/?choose', 'landing'])
  assert.deepEqual(await end(SITE + '/app'), [SITE + '/login', 'login'])
  for (const jar of [task, site]) for (const path of ['/', '/login', '/acme']) assert.deepEqual(await end(TASK + path, jar), [TASK + '/acme', 'app'], path)
  for (const jar of [factory, site]) for (const path of ['/', '/login', '/acme', loginFor('/acme')]) assert.deepEqual(await end(FACTORY + path, jar), [FACTORY + '/acme/factory', 'app'], path)
  assert.deepEqual(await end(FACTORY + '/acme?a=b', factory), [FACTORY + '/acme/factory?a=b', 'app'])
  assert.deepEqual(await end(FACTORY + '/acme?a=b', { [FACTORY]: 'dead' }), [FACTORY + '/acme/factory?a=b', 'app'])
  for (const jar of [{}, task]) assert.deepEqual(await end(FACTORY + '/acme?a=b', jar), [hubLogin('factory', '/acme/factory?a=b'), 'login'])
  assert.deepEqual(await end(FACTORY + '/'), [hubLogin('factory'), 'login'])
  assert.deepEqual(await end(TASK + '/acme/issue/LEG-1?tab=a'), [hubLogin('task', '/acme/issue/LEG-1?tab=a'), 'login'])
  assert.deepEqual(await end(SITE + '/app/factory/p1', factory), [FACTORY + '/acme/factory/p1', 'app'])
  assert.deepEqual(await end(SITE + loginFor('/acme/factory/p1'), site), [FACTORY + '/acme/factory/p1', 'app'])
  for (const [origin, name] of NAMES) live.set(`new-${name}`, origin)
  assert.deepEqual(await end(SITE + '/', { [SITE]: 'new-site' }), [SITE + '/login', 'login'])
  for (const [app, origin] of [['task', TASK], ['factory', FACTORY]]) assert.deepEqual(await end(origin + '/', { [SITE]: 'new-site' }), [hubLogin(app), 'login'])
})

const CLOSED = ['https://router.legan.app', 'https://bot.legan.app']

test('an app page may ask a product that opens while it is open, and nothing else names that address before', async () => {
  for (const page of [TASK + '/acme/issues', FACTORY + '/acme/factory']) {
    const res = await ask(page, { cookie: 'site-token', env: settings('split') })
    const policy = Object.fromEntries(res.headers.get('content-security-policy').split('; ').map(part => [part.split(' ')[0], part.split(' ').slice(1)]))
    assert.deepEqual(policy['frame-src'].slice(-2), CLOSED, page)
    for (const [name, sources] of Object.entries(policy)) if (name !== 'frame-src') assert.deepEqual(sources.filter(source => CLOSED.includes(source)), [], name)
    const text = await res.text()
    for (const address of CLOSED) assert.equal(text.includes(address), false)
  }
  for (const origin of ALL) {
    const kept = await ask(origin + '/kept', { env: settings('split') })
    const said = JSON.stringify([...kept.headers]) + await kept.text()
    for (const address of CLOSED) assert.equal(said.includes(address), false, `${origin}/kept`)
  }
  for (const state of STATES.filter(state => state !== 'split')) for (const page of [TASK + '/acme/issues', SITE + '/acme/issues']) for (const address of CLOSED) {
    assert.equal(JSON.stringify([...(await ask(page, { cookie: 'site-token', env: settings(state) })).headers]).includes(address), false, `${page}, ${state}`)
  }
  const today = (await ask(TASK + '/acme/issues', { cookie: 'site-token', env: settings('split') })).headers.get('content-security-policy').split(/[; ]+/)
  assert.deepEqual(today.filter(source => source === OFFICE), [], 'office. is asked only from ready on')
})

test('split: every app page and the page that offers the apps say where each app lives, each names the addresses its text may be at, and no other state says it', async () => {
  const tag = `<meta name="legan-places" content="task=${TASK} factory=${FACTORY}">\n`
  for (const [page, body, others] of [[FACTORY + '/acme/factory', SHELL, `${SITE} ${TASK}`], [TASK + '/acme/issues', SHELL, SITE], [TASK + '/acme', SHELL, SITE], [SITE + '/acme', CHOOSE, `${TASK} ${FACTORY}`]]) {
    const res = await ask(page, { cookie: 'site-token', env: settings('split') })
    assert.equal((await res.text()).replace(NAME_TAG, ''), body.replace('</head>', `<meta name="legan-other-address" content="${others}">\n${tag}</head>`), page)
    const framed = [...ALL.filter(origin => origin !== new URL(page).origin), ...CLOSED].join(' ')
    assert.equal(res.headers.get('content-security-policy'), `${APP_CSP}; frame-src 'self' ${framed}`, 'each page with a Log out asks every app first')
    assert.equal(res.headers.get('x-robots-tag'), 'noindex')
    assert.match(res.headers.get('cache-control'), /no-store/)
  }
  for (const state of STATES.filter(state => state !== 'split')) {
    for (const page of [SITE + '/acme/factory', TASK + '/acme/issues']) assert.ok(!(await (await ask(page, { env: settings(state) })).text()).includes('legan-places'), `${page}, ${state}`)
  }
})

const roleOf = (origin, state, extra) => addressOf(new URL(origin + '/acme'), settings(state, extra))

test('split: the address says its role, its app and every other address, keeps the sign-ins linked, and names where its text may be', () => {
  for (const [origin, serves, app, home, other, textAt] of [[SITE, 'hub', null, '', TASK, null], [TASK, 'app', 'task', '', SITE, SITE], [FACTORY, 'app', 'factory', '/factory', TASK, `${SITE} ${TASK}`]]) {
    assert.deepEqual(roleOf(origin, 'split'), { serves, app, home, places: { factory: FACTORY, task: TASK }, other, others: ALL.filter(one => one !== origin), linked: true, textAt, lateAt: null, end: SITE, hub: SITE })
    for (const state of STATES.filter(state => state !== 'split')) assert.deepEqual([roleOf(origin, state).hub, roleOf(origin, state).app, roleOf(origin, state).places], [null, null, null])
  }
})

async function withList(change, run) {
  const before = [...PRODUCTS]
  const products = structuredClone(before)
  change(products)
  PRODUCTS.splice(0, PRODUCTS.length, ...products)
  try {
    await run(products)
  } finally {
    PRODUCTS.splice(0, PRODUCTS.length, ...before)
  }
}

const CRM = 'https://crm.legan.app'
const officeOpens = products => Object.assign(products.find(product => product.key === 'task'), { address: OFFICE, nextAddress: null, oldAddresses: [TASK] })
const crmOpens = products => products.push({ key: 'crm', name: 'CRM', icon: 'project', line: 'Keep customers.', address: CRM, open: true, pages: ['customers'], home: '/customers', drafts: [], oldAddresses: [], stage: 'Beta' })

test('every pair of addresses and every kind of page of the list: one step to the page’s own address, two at most through a sign-in, and no circle, with Office and a new product in the list', async () => {
  for (const change of [() => {}, officeOpens, crmOpens, products => (officeOpens(products), crmOpens(products))]) {
    await withList(change, async products => {
      const apps = products.filter(product => product.open)
      const main = apps.find(product => product.pages === '*')
      const old = apps.flatMap(product => product.oldAddresses)
      const env = settings('split')
      for (const app of apps) for (const start of [SITE, ...apps.map(one => one.address), ...old]) {
        for (const word of app === main ? ['issues', 'settings'] : app.pages) {
          const page = `/acme/${word}/x?a=b`
          for (const path of [page, loginFor(page)]) {
            const jar = { [app.address]: 'site-token' }
            const end = await follow(start + path, { jar, env })
            assert.equal(end.at, app.address + page, end.seen.join(' -> '))
            const origins = end.seen.map(at => new URL(at).origin)
            const steps = origins.filter((origin, i) => i && origin !== origins[i - 1]).length
            if (path === page) assert.equal(end.seen.length, start === app.address ? 1 : 2, end.seen.join(' -> '))
            else assert.ok(steps <= 2, end.seen.join(' -> '))
          }
        }
      }
      for (const app of apps) assert.equal((await follow(app.address + '/acme', { jar: { [app.address]: 'site-token' }, env })).at, app.address + '/acme' + app.home)
      for (const page of ['/', '/acme', '/login']) assert.equal((await follow(SITE + page, { env, headers: {} })).res.status, 200, page)
    })
  }
})

test('Office opens with the list alone: legan.app stays the hub, office. is the app, and task. leads every page there but answers /api and /kept itself', async () => {
  await withList(officeOpens, async () => {
    const env = settings('split')
    const places = { task: OFFICE, factory: FACTORY }
    assert.deepEqual(roleOf(SITE, 'split'), { serves: 'hub', app: null, home: '', places, other: OFFICE, others: [OFFICE, FACTORY, TASK], linked: true, textAt: null, lateAt: null, end: SITE, hub: SITE })
    assert.deepEqual(roleOf(OFFICE, 'split'), { serves: 'app', app: 'task', home: '', places, other: SITE, others: [SITE, FACTORY, TASK], linked: true, textAt: `${SITE} ${TASK}`, lateAt: null, end: SITE, hub: SITE })
    assert.equal(roleOf(FACTORY, 'split').textAt, `${SITE} ${OFFICE} ${TASK}`)
    for (const path of ['/', '/acme/issue/LEG-1?tab=a', '/login?next=%2Facme%2Finbox', '/app/issues', '/logout', '/robots.txt']) {
      const res = await ask(TASK + path, { cookie: 'task-token', env })
      assert.deepEqual([res.status, res.headers.get('location')], [302, OFFICE + path])
    }
    const kept = await ask(TASK + '/kept', { cookie: 'task-token', env })
    assert.equal(kept.status, 200)
    assert.ok((await kept.text()).includes(`<meta name="legan-other-address" content="${SITE} ${OFFICE} ${FACTORY}">\n<meta name="legan-places" content="task=${OFFICE} factory=${FACTORY}">`))
    for (const path of NEVER_REDIRECTED) for (const origin of [SITE, OFFICE, TASK]) assert.ok(!REDIRECTS.includes((await ask(origin + path, { env })).status), origin + path)
    assert.equal(roleOf(OFFICE, 'on').serves, 'app')
    assert.deepEqual([roleOf(SITE, 'on').serves, roleOf(SITE, 'on').other, roleOf(TASK, 'on').other], ['moved', OFFICE, OFFICE])
  })
})

const next = value => ({ NEXT_ADDRESS: value })

test('until the switch office. is known and nobody is sent there: it leads every page to task., answers /api and /kept itself, and no other address names it', async () => {
  for (const value of [undefined, '', 'yes', 'On', 'split']) {
    const env = settings('split', next(value))
    for (const origin of ALL) assert.deepEqual(roleOf(origin, 'split', next(value)), roleOf(origin, 'split'), `${value}, ${origin}`)
    for (const path of ['/', '/acme/issue/LEG-1?tab=a', '/login?next=%2Facme%2Finbox', '/app/issues', '/logout', '/robots.txt']) {
      const res = await ask(OFFICE + path, { env })
      assert.deepEqual([res.status, res.headers.get('location')], [302, TASK + path], `${value}, ${path}`)
    }
    const kept = await ask(OFFICE + '/kept', { env })
    assert.ok((await kept.text()).includes(`<meta name="legan-other-address" content="${SITE} ${TASK} ${FACTORY}">\n<meta name="legan-places" content="task=${TASK} factory=${FACTORY}">`))
    for (const path of NEVER_REDIRECTED) assert.ok(!REDIRECTS.includes((await ask(OFFICE + path, { env })).status), path)
    for (const page of [SITE + '/acme', TASK + '/acme/issues', FACTORY + '/acme/factory', TASK + '/kept', SITE + '/kept']) {
      const res = await ask(page, { cookie: 'site-token', env })
      assert.doesNotMatch(await res.text() + res.headers.get('content-security-policy'), /office\./, page)
    }
  }
})

test('the switch gives the same answers as a list that names office. itself, and once the list does, the switch changes nothing', async () => {
  const says = (state, extra) => [...ALL, OFFICE].map(origin => roleOf(origin, state, extra))
  for (const state of STATES) {
    const switched = says(state, next('on'))
    await withList(officeOpens, async () => {
      for (const value of [undefined, 'on', 'back']) assert.deepEqual(says(state, next(value)), switched, `${state}, ${value}`)
    })
  }
})

test('the published list names office. as the address and keeps task. as an old one', async () => {
  await withList(officeOpens, products => {
    assert.deepEqual(products, SEEN)
  })
})

test('no page goes in a circle at any address, in any state, before the switch, after it and after going back', async () => {
  const places = [...ALL, OFFICE]
  live.set('factory-token', FACTORY)
  live.set('office-token', OFFICE)
  const people = [{}, { [TASK]: 'task-token' }, { [SITE]: 'site-token' }, { [OFFICE]: 'office-token' }, { [SITE]: 'site-token', [TASK]: 'task-token', [OFFICE]: 'office-token' }, { [TASK]: 'dead', [OFFICE]: 'dead' }]
  for (const value of [undefined, 'on', 'back']) await Promise.all(STATES.flatMap(state => places.flatMap(start => [...EVERY_KIND, UNSENT_PAGE].flatMap(path => people.map(async person => {
    const end = await follow(start + path, { jar: { ...person }, env: settings(state, next(value)) })
    const label = `${value}, ${state}: ${end.seen.join(' -> ')}`
    assert.ok(end.seen.length <= (state === 'split' ? 6 : 3), label)
    assert.ok([200, 404].includes(end.status), label)
    if (kindOf(end.body) === 'app') assert.equal(new URL(end.at).origin, state === 'split' && livesAt(new URL(end.at).pathname) === FACTORY ? FACTORY : ['on', 'split'].includes(state) || new URL(end.at).origin !== SITE ? (value === 'on' ? OFFICE : TASK) : SITE, label)
  })))))
})

test('after the switch every old link to task. opens the same page at office. in one step, and the runner, the installers and /api stay where they are', async () => {
  const env = settings('split', next('on'))
  for (const path of [...TASKS, '/acme/issue/LEG-1?tab=a']) for (const cookie of [undefined, 'task-token', 'dead']) {
    const res = await ask(TASK + path, { cookie, env })
    assert.deepEqual([res.status, res.headers.get('location'), res.headers.get('cache-control')], [302, OFFICE + path, 'private, no-store'])
  }
  for (const path of NEVER_REDIRECTED) for (const origin of [SITE, OFFICE, TASK, FACTORY]) assert.ok(!REDIRECTS.includes((await ask(origin + path, { env })).status), origin + path)
})

test('going back sends everyone to task. again, and the text left at office. is asked for from every app', async () => {
  const env = settings('split', next('back'))
  assert.deepEqual(roleOf(TASK, 'split', next('back')), { ...roleOf(TASK, 'split'), others: [SITE, FACTORY, OFFICE], textAt: `${SITE} ${OFFICE}` })
  assert.equal(roleOf(FACTORY, 'split', next('back')).textAt, `${SITE} ${TASK} ${OFFICE}`)
  for (const path of ['/', '/acme/issue/LEG-1?tab=a', '/login']) assert.equal((await ask(OFFICE + path, { env })).headers.get('location'), TASK + path)
  const shell = await ask(TASK + '/acme/issues', { cookie: 'task-token', env })
  assert.ok(shell.headers.get('content-security-policy').endsWith(`frame-src 'self' ${[SITE, FACTORY, OFFICE, ...CLOSED].join(' ')}`))
  assert.equal((await ask(OFFICE + '/kept', { env })).status, 200)
  assert.equal((await ask(OFFICE + UNSENT_PAGE, { env })).status, 200)
})

test('the page that offers the apps may ask every address that can hold unsent text, before the switch, after it and on the way back', async () => {
  for (const [value, others] of [[undefined, [TASK, FACTORY]], ['on', [OFFICE, FACTORY, TASK]], ['back', [TASK, FACTORY, OFFICE]]]) {
    const env = settings('split', next(value))
    const res = await ask(SITE + '/acme?choose', { cookie: 'site-token', env })
    const [, framed] = res.headers.get('content-security-policy').split("; frame-src 'self' ")
    assert.deepEqual(framed.split(' ').sort(), [...others, ...CLOSED].sort(), value)
    const [, named] = /<meta name="legan-other-address" content="([^"]*)">/.exec(await res.text())
    assert.deepEqual(named.split(' ').sort(), [...others].sort(), value)
    for (const origin of others) {
      const parents = (await ask(origin + '/kept', { env })).headers.get('content-security-policy').split('; ').find(part => part.startsWith('frame-ancestors '))
      assert.ok(parents.split(' ').some(source => source === SITE), `${origin}/kept lets legan.app ask, ${value}`)
    }
  }
})

test('a sign-in that began at task. for the text left there ends there after the switch, and every other one ends at office.', async () => {
  const env = settings('split', next('on'))
  const signedIn = { cookie: 'site-token', env }
  const login = (app, path) => `${SITE}/login?app=${app}&next=${encodeURIComponent(path)}`
  const to = async address => (await ask(address, signedIn)).headers.get('location')
  assert.equal(await to(login('task', UNSENT_PAGE)), `${TASK}${BEGIN}?next=${encodeURIComponent(UNSENT_PAGE)}#`)
  assert.equal(await to(login('office', UNSENT_PAGE)), `${OFFICE}${BEGIN}?next=${encodeURIComponent(UNSENT_PAGE)}#`)
  for (const app of ['task', 'office']) for (const open of ['', '&open']) assert.equal(await to(login(app, '/acme/inbox') + open), OFFICE + loginFor('/acme/inbox') + '#', app)
  assert.equal(await to(login('factory', '/acme/factory')), FACTORY + loginFor('/acme/factory') + '#')
  for (const value of [undefined, 'back']) for (const app of ['task', 'office']) assert.equal((await ask(login(app, '/acme/inbox'), { cookie: 'site-token', env: settings('split', next(value)) })).headers.get('location'), TASK + loginFor('/acme/inbox') + '#')
  assert.equal((await ask(login('constructor', UNSENT_PAGE), signedIn)).status, 302)
})

test('split: a logout in a tab still open at task. after the switch ends the sign-ins of office. and legan.app too', async () => {
  const env = settings('split', next('on'))
  live.set('office-token', OFFICE)
  const jar = { [TASK]: 'task-token', [OFFICE]: 'office-token', [SITE]: 'site-token' }
  const end = await follow(TASK + '/logout', { jar, env, headers: { referer: TASK + '/acme/issues', 'sec-fetch-site': 'same-origin', 'sec-fetch-dest': 'document' } })
  assert.equal(new URL(end.at).origin, SITE)
  assert.ok(!live.has('office-token') && !live.has('site-token'), end.seen.join(' -> '))
})

test('an address with another beginning is never read as ours: nothing is cut off a setting', () => {
  const env = { ...settings('split'), SITE_ORIGIN: 'https://task.example.test' }
  assert.deepEqual(addressOf(new URL('https://task.example.test/acme'), env).places, { task: 'https://task.task.example.test', factory: 'https://factory.task.example.test' })
  assert.equal(addressOf(new URL('https://task.example.test/acme'), env).hub, 'https://task.example.test')
})

test('a product whose address is not open has its pages in the app the person is in, and nobody is sent to its address', async () => {
  const env = settings('split')
  for (const path of ['/acme/router', '/acme/router/hubs?a=b', '/acme/bot']) {
    for (const own of [TASK, FACTORY]) {
      const res = await ask(own + path, { cookie: 'site-token', env })
      assert.deepEqual([res.status, kindOf(await res.text())], [200, 'app'], own + path)
      assert.equal((await follow(own + loginFor(path), { jar: { [own]: 'site-token' }, env })).at, own + path)
    }
    assert.equal((await follow(SITE + path, { jar: { [TASK]: 'site-token' }, env })).at, TASK + path)
  }
  await withList(products => Object.assign(products.find(product => product.key === 'router'), { open: true, icon: 'project' }), async () => {
    const res = await ask(TASK + '/acme/router', { cookie: 'site-token', env })
    assert.deepEqual([res.status, res.headers.get('location')], [302, 'https://router.legan.app/acme/router'])
  })
})

const UNSENT_PAGE = '/app/unsent'
const signInFrom = page => /<meta name="legan-sign-in-at" content="([^"]+)">/.exec(page)?.[1]
const [ROUTER, BOT] = CLOSED
const readyList = products => (officeOpens(products), setSmall(products, { ready: true }))
const READY_PATHS = {
  leadsOn: ['/', '/login', '/login?next=%2Facme%2Frouter', '/signup', '/logout', '/logout?last', '/acme', '/acme/router', '/acme/router/hubs?a=b', '/acme/bot?open=settings', '/acme/issue/LEG-1?tab=a', '/app', '/app/issue/LEG-1', '/pricing', '/robots.txt', '/favicon.svg'],
  answers: { '/kept': 'other', [UNSENT_PAGE]: 'unsent', [UNSENT_PAGE + '/']: 'unsent' },
}

test('a ready address: every page leads to the same page of Office, /kept and the page of text left behind answer there, and what a computer calls is never led away', async () => {
  await withList(readyList, async () => {
    for (const cookie of [undefined, 'dead', 'site-token']) for (const origin of CLOSED) {
      const env = settings('split')
      for (const path of READY_PATHS.leadsOn) for (const method of ['GET', 'HEAD']) {
        const res = await ask(origin + path, { cookie, env, method })
        const factory = path.includes('factory')
        assert.deepEqual([res.status, res.headers.get('location'), res.headers.get('cache-control')], [302, (factory ? FACTORY : OFFICE) + path, 'private, no-store'], `${method} ${origin}${path}`)
      }
      for (const path of FACTORY_PATHS) assert.equal((await ask(origin + path, { cookie, env })).headers.get('location'), FACTORY + path)
      for (const [path, kind] of Object.entries(READY_PATHS.answers)) {
        const res = await ask(origin + path, { cookie, env })
        assert.deepEqual([res.status, res.headers.get('location'), kindOf(await res.text())], [200, null, kind], origin + path)
      }
      for (const move of STATES) for (const path of NEVER_REDIRECTED) for (const method of ['GET', 'HEAD', 'POST', 'DELETE']) {
        const res = await ask(origin + path, { cookie, method, env: settings(move) })
        assert.ok(!REDIRECTS.includes(res.status), `${method} ${origin}${path}, ${move}, answered ${res.status}`)
      }
    }
  })
})

test('text at a ready address: Office asks it only after the start, every address may frame it, a logout anywhere reaches it, and its own sign-in ends there again', async () => {
  await withList(readyList, async () => {
    const env = settings('split')
    const others = [SITE, OFFICE, FACTORY, TASK, ...CLOSED]
    for (const [page, asked] of [[OFFICE + '/acme/issues', `${SITE} ${TASK}`], [FACTORY + '/acme/factory', `${SITE} ${OFFICE} ${TASK}`]]) {
      const res = await ask(page, { cookie: 'site-token', env })
      const text = await res.text()
      assert.ok(text.includes(`<meta name="legan-other-address" content="${asked}">\n<meta name="legan-late-address" content="${ROUTER} ${BOT}">\n<meta name="legan-places" content="task=${OFFICE} factory=${FACTORY}">`), page)
      const framed = /frame-src 'self' (.*)$/.exec(res.headers.get('content-security-policy'))[1].split(' ')
      assert.deepEqual(framed.toSorted(), others.filter(origin => origin !== new URL(page).origin).toSorted())
    }
    for (const origin of others) {
      const kept = await ask(origin + '/kept', { env })
      const allowed = /frame-ancestors (.*)$/.exec(kept.headers.get('content-security-policy'))[1].split(' ')
      assert.deepEqual(allowed.toSorted(), others.filter(one => one !== origin).toSorted(), origin)
      const text = await kept.text()
      assert.ok(text.includes(`<meta name="legan-other-address" content="${allowed.join(' ')}">`))
      assert.equal(text.includes('<meta name="legan-ready" content="yes">'), CLOSED.includes(origin), origin)
    }
    for (const origin of CLOSED) {
      const link = signInFrom(await (await ask(origin + UNSENT_PAGE, { env })).text())
      assert.equal(link, BEGIN + '?next=%2Fapp%2Funsent')
      for (const jar of [{ [SITE]: 'site-token' }, {}]) {
        const end = await follow(handedOver(origin + link, jar), { jar, env })
        if (jar[SITE]) assert.deepEqual([end.at, kindOf(end.body)], [origin + UNSENT_PAGE, 'unsent'])
        else assert.deepEqual([new URL(end.at).origin, kindOf(end.body)], [SITE, 'login'])
      }
      assert.equal((await follow(`${SITE}/login?app=${nameOf(origin)}&next=%2Facme%2Frouter`, { jar: { [SITE]: 'site-token', [OFFICE]: 'site-token' }, env })).at, OFFICE + '/acme/router')
    }
  })
})

test('one ready address opens: its pages move there, the other stays ready, and closing it again leads the same pages back to Office', async () => {
  const opens = products => (readyList(products), Object.assign(products.find(product => product.key === 'router'), { open: true, ready: undefined, icon: 'project' }))
  const env = settings('split')
  const ends = async path => Promise.all([SITE, OFFICE, TASK, FACTORY, ...CLOSED].map(async origin => new URL((await follow(origin + path, { jar: Object.fromEntries([SITE, OFFICE, FACTORY, ROUTER].map(at => [at, 'site-token'])), env })).at).origin))
  await withList(readyList, async () => assert.deepEqual(new Set((await ends('/acme/router')).slice(1)), new Set([OFFICE, FACTORY])))
  await withList(opens, async () => {
    assert.deepEqual(new Set(await ends('/acme/router/hubs?a=b')), new Set([ROUTER]))
    assert.deepEqual([roleOf(ROUTER, 'split').textAt, roleOf(ROUTER, 'split').lateAt, roleOf(OFFICE, 'split').lateAt], [`${SITE} ${OFFICE} ${TASK}`, BOT, BOT])
    assert.equal(roleOf(BOT, 'split').serves, 'waiting')
  })
})

test('before the split the Factory’s address leads every page to the same page of the task app, and serves only /kept itself once there was a move', async () => {
  for (const state of [undefined, 'on', 'back', 'off']) {
    const kept = await ask(FACTORY + '/kept', { cookie: 'factory-token', env: settings(state) })
    assert.deepEqual([kept.status, kept.headers.get('location')], ['on', 'back'].includes(state) ? [200, null] : [302, TASK + '/kept'], state)
    for (const path of ['/', '/login', '/logout', '/kept/', '/kept/x', '/kepts', '/acme', '/acme/factory/p1', '/acme/issues?a=b', '/app', '/favicon.svg', '/robots.txt', '/pricing']) {
      const res = await ask(FACTORY + path, { cookie: 'factory-token', env: settings(state) })
      assert.equal(res.status, 302, path)
      assert.equal(res.headers.get('location'), TASK + path)
    }
  }
  assert.equal(calls.length, 0)
})

const signedInEverywhere = () => {
  live = new Map(ALL.map(origin => [`${NAMES.get(origin)}-token`, origin]))
  return Object.fromEntries(ALL.map(origin => [origin, `${NAMES.get(origin)}-token`]))
}

test('split: logging out of an app goes on to legan.app, ends both of those sign-ins and stops at its sign-in page', async () => {
  for (const own of ALL) {
    const jar = signedInEverywhere()
    const end = await follow(own + '/logout', { jar, env: settings('split'), headers: { referer: own + '/', 'sec-fetch-site': 'same-origin', 'sec-fetch-dest': 'document' } })
    assert.deepEqual(end.seen, [own + '/logout', ...(own === SITE ? [] : [SITE + '/logout?last']), SITE + '/login?here'])
    assert.equal(kindOf(end.body), 'login')
    const left = ALL.filter(origin => origin !== own && origin !== SITE)
    assert.deepEqual([Object.keys(jar), [...live.values()]], [left, left], own)
  }
})

test('split: with linked sessions, logging out of one app leaves no session alive anywhere', async () => {
  const answer = globalThis.fetch
  globalThis.fetch = async (target, init) => {
    const res = await answer(target, init)
    if (new URL(target).pathname === '/api/auth/sign-out' && res.status === 204) live.clear()
    return res
  }
  for (const own of [TASK, FACTORY]) {
    const jar = signedInEverywhere()
    const end = await follow(own + '/logout', { jar, env: settings('split'), headers: { referer: own + '/' } })
    assert.equal(end.at, SITE + '/login?here')
    assert.equal(live.size, 0)
    const [third] = Object.keys(jar)
    assert.equal(kindOf((await follow(third + '/login', { jar, env: settings('split') })).body), 'login', 'an old cookie at the third address signs nobody in')
  }
  for (const own of ALL) {
    const jar = signedInEverywhere()
    const before = { ...jar }
    const out = () => follow(own + '/logout', { jar, env: settings('split'), headers: { referer: own + '/' } })
    for (const broken of ['refused', 503, 'garbage']) {
      down = broken
      assert.match((await out()).body, STILL_IN)
      assert.deepEqual([jar, live.size], [before, 3], `${own}, ${broken}`)
    }
    down = null
    assert.equal((await out()).at, SITE + '/login?here')
    assert.equal(live.size, 0, `the next try at ${own} ends all three`)
  }
})

test('split: the login page hears one fixed word after a logout that ended, and nothing else of the address', async () => {
  for (const own of ALL) {
    for (const [asked, end] of [
      ['?ended&left', '/login?here&left#'],
      ['?ended&left&next=https%3A%2F%2Fevil.example&name=Ada', '/login?here&left#'],
      ['?ended', '/login?here#'],
      ['?ended&left=Ada', '/login?here#'],
      ['?ended&Left', '/login?here#'],
      ['?ended&next=left', '/login?here#'],
    ]) {
      const jar = signedInEverywhere()
      const res = await ask(own + '/logout' + asked, { cookie: jar[own], headers: { referer: own + '/' }, env: settings('split') })
      assert.deepEqual([res.headers.get('location'), res.headers.get('set-cookie'), live.size], [SITE + end, null, 3], own + asked)
    }
    const plain = await ask(own + '/logout?left', { cookie: signedInEverywhere()[own], headers: { referer: own + '/' }, env: settings('split') })
    assert.equal(plain.headers.get('location'), own === SITE ? SITE + '/login?here#' : SITE + '/logout?last')
  }
})

test('split: a page of another site logs nobody out, at any address', async () => {
  for (const own of ALL) {
    for (const headers of [{}, { referer: 'https://evil.example/' }, { referer: own + '/', 'sec-fetch-site': 'cross-site' }, { referer: own + '/', 'sec-fetch-dest': 'image' }]) {
      const jar = signedInEverywhere()
      const res = await ask(own + '/logout', { cookie: jar[own], headers, env: settings('split') })
      assert.equal(res.headers.get('location'), SITE + '/login?here#')
      assert.equal(res.headers.get('set-cookie'), null)
      assert.equal(live.size, 3)
    }
  }
})

test('on and back: the Factory’s address, which serves nothing yet, may not log anyone out', async () => {
  for (const [state, own, end] of [['on', TASK, TASK], ['back', SITE, SITE]]) {
    const jar = signedInEverywhere()
    const res = await ask(own + '/logout', { cookie: jar[own], headers: { referer: FACTORY + '/' }, env: settings(state) })
    assert.deepEqual([res.headers.get('location'), res.headers.get('set-cookie'), live.size], [end + '/login?here#', null, 3])
  }
})

test('split: /kept answers our other addresses alone, and says where each app lives', async () => {
  for (const own of ALL) {
    const others = ALL.filter(origin => origin !== own).join(' ')
    const res = await ask(own + '/kept', { env: settings('split') })
    assert.match(res.headers.get('content-security-policy'), new RegExp(`frame-ancestors ${others}$`))
    assert.ok((await res.text()).includes(`<meta name="legan-other-address" content="${others}">\n<meta name="legan-places" content="task=${TASK} factory=${FACTORY}">\n<script`))
  }
})

const nameIn = html => /<meta name="legan-kept" content="([^"]*)">/.exec(html)?.[1]
const nameAt = async (page, env) => nameIn(await (await ask(page, { cookie: 'site-token', env })).text())
const keptFrom = (answer, change = {}) => ({ async fetch(input) {
  return new URL(input instanceof Request ? input.url : input).pathname === '/assets/app/kept' ? answer() : ASSETS.fetch(input)
}, ...change })
const htmlOf = (text, headers = {}) => () => new Response(text, { headers: { 'content-type': 'text/html', ...headers } })
const addressesIn = env => PRODUCTS.flatMap(product => [product.address, product.nextAddress, ...product.oldAddresses]).filter((origin, i, all) => origin && all.indexOf(origin) === i && addressOf(new URL(origin), env).linked)

test('the copy of /kept is kept for an hour by its own name alone: every page that opens frames says the name, and it is the same at every address', async () => {
  for (const list of [() => {}, officeOpens, readyList]) await withList(list, async () => {
    for (const next of [undefined, 'on', 'back']) {
      const env = settings('split', next && { NEXT_ADDRESS: next })
      const name = await nameAt(SITE + '/acme?choose', env)
      assert.match(name, /^[0-9a-f]{16}$/)
      const main = addressOf(new URL(SITE), env).places.task
      for (const page of [main + '/acme/issues', FACTORY + '/acme/factory']) assert.equal(await nameAt(page, env), name, page)
      for (const origin of [SITE, ...addressesIn(env)]) {
        const [plain, named] = [await ask(origin + '/kept', { env }), await ask(`${origin}/kept?v=${name}`, { env })]
        assert.deepEqual([named.status, named.headers.get('cache-control'), plain.headers.get('cache-control')], [200, 'private, max-age=3600', 'no-store'], origin)
        assert.equal(await named.text(), await plain.text())
        const rest = res => [...res.headers].filter(([header]) => header !== 'cache-control')
        assert.deepEqual(rest(named), rest(plain))
        for (const wrong of ['', 'x', name.toUpperCase(), name.slice(1), name + '0', '0'.repeat(16)]) {
          if (wrong !== name) assert.equal((await ask(`${origin}/kept?v=${wrong}`, { env })).headers.get('cache-control'), 'no-store', wrong)
        }
      }
    }
  })
  for (const move of ['on', 'back']) {
    const name = await nameAt((move === 'on' ? TASK : SITE) + '/acme/issues', settings(move))
    for (const origin of [SITE, TASK]) assert.equal((await ask(`${origin}/kept?v=${name}`, { env: settings(move) })).headers.get('cache-control'), 'private, max-age=3600', move)
  }
  assert.equal(await nameAt(TASK + '/acme/issues', settings('off')), undefined)
})

test('the name of the copy is new whenever its page, a header or any address changes, and an old name gets the current page, never kept', async () => {
  const page = SITE + '/acme?choose'
  const split = settings('split')
  const withFile = answer => ({ ...split, ASSETS: keptFrom(answer) })
  const [first, router] = [await nameAt(page, split), products => (readyList(products), Object.assign(products.find(product => product.key === 'router'), { open: true, ready: undefined, icon: 'project' }))]
  assert.equal(await nameAt(page, withFile(htmlOf(KEPT))), first)
  assert.equal(await nameAt(page, withFile(htmlOf(KEPT, { 'cf-cache-status': 'HIT', etag: '"a"' }))), first, 'what the platform adds is no change')
  const others = {
    'the page': withFile(htmlOf(KEPT + '\n')),
    'the script': withFile(htmlOf(KEPT.replace('kept.js', 'kept-page-2.js'))),
    'a header': withFile(htmlOf(KEPT, { 'permissions-policy': 'camera=()' })),
    'the state of the move': settings('on'),
    'the next address': settings('split', { NEXT_ADDRESS: 'on' }),
  }
  const names = [first]
  const changed = async (what, env) => {
    const at = env.TASK_MOVE === 'on' ? TASK + '/acme/issues' : page
    const name = await nameAt(at, env)
    assert.ok(!names.includes(name), what)
    names.push(name)
    for (const origin of [SITE, FACTORY]) for (const old of names.slice(0, -1)) {
      const [res, plain] = [await ask(`${origin}/kept?v=${old}`, { env }), await ask(origin + '/kept', { env })]
      assert.deepEqual([res.headers.get('cache-control'), await res.text()], ['no-store', await plain.text()], what)
    }
  }
  for (const [what, env] of Object.entries(others)) await changed(what, env)
  for (const [what, list] of Object.entries({ 'two addresses are ready': readyList, 'one of them opens': router })) await withList(list, () => changed(what, split))
  assert.equal(await nameAt(page, split), first, 'the same list again has the same name')
  await withList(officeOpens, async () => assert.equal(await nameAt(page, split), names[5], 'the switch and the list that says the same give the same answers'))
})

test('a copy of /kept that is missing or broken is never kept, whatever is asked, and the page opens without a name', async () => {
  const name = await nameAt(SITE + '/acme?choose', settings('split'))
  const broken = { missing: () => new Response(NOT_FOUND, { status: 404, headers: { 'cache-control': 'public, max-age=3600' } }), 'a server error': () => new Response(KEPT, { status: 500 }), 'a part': () => new Response(KEPT, { status: 206 }), 'no answer': () => { throw new TypeError('assets') } }
  for (const [what, answer] of Object.entries(broken)) {
    const env = { ...settings('split'), ASSETS: keptFrom(answer) }
    for (const page of [SITE + '/acme?choose', TASK + '/acme/issues', FACTORY + '/acme/factory']) {
      const res = await ask(page, { cookie: 'site-token', env })
      assert.deepEqual([res.status, nameIn(await res.text())], [200, undefined], `${page}, ${what}`)
    }
    if (what === 'no answer') continue
    for (const path of ['/kept', `/kept?v=${name}`]) {
      const res = await ask(SITE + path, { env })
      assert.deepEqual([res.status, res.headers.get('cache-control')], [404, 'no-store'], what)
    }
  }
  const off = await ask(`${SITE}/kept?v=${name}`, { env: settings('off') })
  assert.deepEqual([off.status, off.headers.get('cache-control')], [404, 'no-store'])
})

test('no answer of /kept can be renewed without its text, because the list in it changes while its file stays', async () => {
  const env = { ...settings('split'), ASSETS: keptFrom(htmlOf(KEPT, { etag: '"a"', 'last-modified': 'Thu, 01 Jan 2026 00:00:00 GMT' })) }
  for (const path of ['/kept', `/kept?v=${await nameAt(SITE + '/acme?choose', env)}`]) {
    const res = await ask(SITE + path, { env })
    assert.deepEqual([res.status, res.headers.get('etag'), res.headers.get('last-modified')], [200, null, null])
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

test('without SITE_ORIGIN nothing changes, whatever TASK_MOVE says', async () => {
  for (const SITE_ORIGIN of [undefined, '', 'not an address']) {
    for (const TASK_MOVE of ['on', undefined]) {
      const env = { ASSETS, BACKEND_ORIGIN: API, SITE_ORIGIN, TASK_MOVE }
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
  const env = { ASSETS, BACKEND_ORIGIN: API, SITE_ORIGIN: 'http://legan.localhost:4100' }
  const old = 'http://legan.localhost:4100/acme?a=b'
  assert.equal((await ask(old, { env })).status, 200)
  env.TASK_MOVE = 'on'
  assert.equal((await ask(old, { env })).headers.get('location'), 'http://task.legan.localhost:4100/acme?a=b')
  assert.equal((await ask('http://task.legan.localhost:4200/acme', { env })).headers.get('location'), 'http://task.legan.localhost:4100/acme')
  assert.match(await (await ask('http://task.legan.localhost:4100/acme', { env })).text(), /<meta name="legan-other-address" content="http:\/\/legan\.localhost:4100 http:\/\/factory\.legan\.localhost:4100">/)
  env.TASK_MOVE = 'off'
  assert.equal((await ask(old, { env })).status, 200)
})

test('the app page names the other address and may frame it only where unsent text can still be there', async () => {
  for (const [own, move, other] of [[TASK, 'on', `${SITE} ${FACTORY}`], [SITE, 'back', `${TASK} ${FACTORY}`], [TASK, 'back', null], [SITE, 'off', null], [TASK, 'off', null], [SITE, undefined, null], [TASK, undefined, null]]) {
    for (const path of ['/acme/inbox', '/app']) {
      const res = await ask(own + path, { env: settings(move) })
      const label = `${own}${path}, move ${move}`
      const text = await res.text()
      assert.equal(NAME_TAG.test(text), other !== null, label)
      assert.equal(text.replace(NAME_TAG, ''), other ? SHELL.replace('</head>', `<meta name="legan-other-address" content="${other}">\n</head>`) : SHELL, label)
      assert.equal(res.headers.get('content-security-policy'), other ? `${APP_CSP}; frame-src 'self' ${other}` : APP_CSP, label)
      assert.match(res.headers.get('link'), /modulepreload/, label)
    }
  }
  STAYS_ON_SITE.add('blueprint')
  assert.equal(await (await ask(SITE + '/acme/blueprint')).text(), SHELL)
})

test('/kept can be framed by our other addresses alone, names them, runs its one script and nothing else, and is gone when there was no move', async () => {
  for (const own of [SITE, TASK]) {
    const others = ALL.filter(origin => origin !== own).join(' ')
    for (const move of ['on', 'back']) {
      const res = await ask(own + '/kept', { cookie: 'site-token', env: settings(move) })
      assert.equal(res.status, 200)
      assert.equal(await res.text(), KEPT.replace('<script', `<meta name="legan-other-address" content="${others}">\n<script`))
      assert.equal(res.headers.get('content-security-policy'), `default-src 'none'; script-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors ${others}`)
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

test('/home shows the home page to everybody, signed in too, before and after each app has its own address', async () => {
  for (const env of [settings(undefined), settings('on'), settings('split')]) {
    for (const cookie of [undefined, 'site-token', 'dead']) {
      const res = await ask(SITE + '/home', { cookie, env })
      assert.equal(res.status, 200)
      assert.equal(await res.text(), 'the home page')
    }
  }
})

test('www still leads to legan.app, and an old link on it reaches the new address', async () => {
  const res = await ask('https://www.legan.app/acme/inbox?a=b')
  assert.equal(res.status, 301)
  assert.equal(res.headers.get('location'), SITE + '/acme/inbox?a=b')
})

test('logging out from the app ends every session there is and stops at a login page', async () => {
  let people = 0
  await Promise.all([SITE, TASK].flatMap(own => ['on', 'back', 'off', undefined].flatMap(move => [{}, { 'sec-fetch-site': 'same-origin', 'sec-fetch-dest': 'document' }, { 'sec-fetch-site': 'same-site' }].flatMap(sent => [[], [SITE], [TASK], [SITE, TASK]].map(async places => {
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
      assert.equal(live.has(mine[origin]), !ended, label)
    }
  })))))
  assert.ok(!lines.some(line => line.includes('logout.session_not_ended')))
})

for (const [answer, set] of [['no answer', 'refused'], ['an answer too late', 'slow'], ['a 500', 500], ['a 503', 503], ['a refusal', 403], ['a redirect', 302], ['a page', 'page'], ['nothing it can read', 'garbage']]) {
  test(`a logout the server does not confirm changes nothing and says so, with ${answer}, at every address in every state; the next try ends it`, { timeout: 60_000 }, async () => {
    const signedIn = () => new Map([['site-token', SITE], ['task-token', TASK], ['factory-token', FACTORY]])
    live = signedIn()
    down = set
    const tries = await Promise.all(STATES.flatMap(state => (state === 'split' ? ALL : [SITE, TASK]).map(async own => {
      const jar = Object.fromEntries([...live].map(([token, origin]) => [origin, token]))
      const before = { ...jar }
      const label = `${state}, ${own}`
      const asked = path => follow(own + path, { jar, env: settings(state), headers: { referer: own + '/', 'sec-fetch-site': 'same-origin', 'sec-fetch-dest': 'document' } })
      const page = await asked('/logout')
      assert.deepEqual(page.seen, [own + '/logout'], label)
      assert.equal(page.status, 200, label)
      assert.match(page.body, STILL_IN, label)
      assert.deepEqual(page.res.headers.getSetCookie(), [], label)
      assert.equal(page.res.headers.get('cache-control'), 'private, no-store', label)
      assert.equal(page.res.headers.get('referrer-policy'), 'no-referrer', label)
      assert.deepEqual([jar, live.size], [before, 3], label)
      return { own, jar, before, label, asked }
    })))
    down = null
    for (const { own, jar, before, label, asked } of tries) {
      live = signedIn()
      const end = await asked('/logout')
      assert.equal(kindOf(end.body), 'login', label)
      assert.doesNotMatch(end.body, STILL_IN, label)
      assert.equal(own in jar, false, label)
      assert.equal(live.has(before[own]), false, label)
    }
    assert.ok(lines.some(line => line.includes('logout.session_not_ended')))
  })
}

test('while the server does not answer, no way of pressing Try again leads to the sign-in page, whichever cookies are gone', async () => {
  const subsets = ALL.reduce((sets, origin) => [...sets, ...sets.map(set => [...set, origin])], [[]])
  for (const state of STATES) {
    for (const own of state === 'split' ? ALL : [SITE, TASK]) {
      for (const lost of subsets) {
        for (const when of [0, 1, 2]) {
          const jar = signedInEverywhere()
          down = 'refused'
          let at = own + '/logout'
          for (let press = 0; press < 5; press++) {
            if (press === when) for (const origin of lost) delete jar[origin]
            const before = { ...jar }
            const label = `${state}, from ${own}, press ${press}, ${lost.join(' and ') || 'nothing'} lost at ${when}`
            const { origin } = new URL(at)
            const page = await follow(at, { jar, env: settings(state), headers: { referer: origin + '/', 'sec-fetch-site': 'same-origin', 'sec-fetch-dest': 'document' } })
            assert.match(page.body, STILL_IN, label)
            assert.deepEqual(page.res.headers.getSetCookie(), [], label)
            assert.deepEqual([jar, live.size], [before, 3], label)
            at = new URL('/logout', page.at).href
          }
        }
      }
    }
  }
})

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
      'x-legan-client-ip': '203.0.113.7', 'x-legan-edge': 's3cret', 'x-legan-origin': own, 'x-legan-sign-in': 'anywhere',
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

test('split: the sign-in address of an app holds no form: it asks legan.app, and in no other state', async () => {
  for (const [own, page] of [[FACTORY, '/acme/factory/p1?a=b#c'], [TASK, '/acme/inbox?a=b#c']]) {
    const asked = (path, more = {}) => ask(own + path, { env: settings('split'), ...more })
    const first = await asked(loginFor(page))
    assert.equal(first.status, 302)
    assert.equal(first.headers.get('location'), `${own}${BEGIN}?next=${encodeURIComponent(page)}#`)
    assert.equal(first.headers.get('cache-control'), 'private, no-store')
    for (const path of ['/login', loginFor('https://evil.example/acme'), loginFor('//evil.example'), loginFor('/login')]) assert.equal((await asked(path)).headers.get('location'), own + BEGIN + '#', path)
    assert.equal((await asked('/login', { cookie: 'ended-token' })).headers.get('location'), own + BEGIN + '#')
    for (const state of STATES.filter(state => state !== 'split')) assert.ok(!((await asked('/login', { env: settings(state) })).headers.get('location') ?? '').includes(BEGIN), String(state))
    for (const path of ['/login?here', '/login?here&next=' + encodeURIComponent(page)]) {
      const res = await asked(path)
      assert.equal(res.status, 200)
      assert.match(await res.text(), /<meta name="legan-sign-in" content="again">\n<\/head>/)
    }
  }
})

test('split: the sign-in page of legan.app is the one with the form, and with a session it leads on to the app that asked', async () => {
  const at = (path, cookie, method = 'GET') => ask(SITE + path, { cookie, method, env: settings('split') })
  for (const [app, origin, page] of [['factory', FACTORY, '/acme/factory/p1'], ['task', TASK, '/acme/inbox?a=b']]) {
    const asked = `/login?app=${app}&next=${encodeURIComponent(page)}`
    for (const path of [asked, '/login', '/login?mail', '/login?here', '/login?app=' + app]) {
      const res = await at(path)
      assert.equal(res.status, 200, path)
      assert.ok(!(await res.text()).includes('legan-sign-in'), path)
    }
    assert.equal((await at(asked, 'site-token')).headers.get('location'), origin + loginFor(page) + '#')
    down = 'refused'
    assert.equal((await at(asked.replace('?', '?open&'), 'site-token')).headers.get('location'), origin + loginFor(page) + '#')
    down = null
    for (const next of ['https://evil.example/acme', '//evil.example', '/login']) for (const open of ['', 'open&']) assert.equal((await at(`/login?${open}app=${app}&next=${encodeURIComponent(next)}`, 'site-token')).headers.get('location'), origin + '/login#', next)
  }
  for (const app of ['evil', 'constructor', '__proto__', encodeURIComponent('https://evil.example')]) for (const open of ['', 'open&']) assert.equal((await at(`/login?${open}app=${app}`, 'site-token')).headers.get('location'), SITE + '/acme#', app)
})

test('a sign-in link opens the page that asks, also for someone who is signed in, and the page asks no backend first', async () => {
  for (const [origin, cookie, move] of [[TASK, 'task-token', 'on'], [SITE, 'site-token', 'back'], [SITE, 'site-token', undefined]]) {
    calls.length = 0
    const res = await ask(origin + '/login?mail', { cookie, env: settings(move) })
    assert.equal(res.status, 200, String(move))
    assert.match(await res.text(), /data-login/)
    assert.equal(calls.length, 0)
  }
})

test('split: a sign-in link opens the page that asks whatever else its address names, and keeps its token on the way there', async () => {
  const env = settings('split')
  live.set('factory-token', FACTORY)
  for (const more of ['&app=task', '&app=factory', '&open&app=task', '&next=%2Facme%2Finbox', '&next=%2Facme%2Ffactory%2Fp1', '&app=factory&next=%2Facme%2Ffactory%2Fp1']) {
    for (const cookie of [undefined, 'site-token']) {
      const res = await ask(`${SITE}/login?mail${more}`, { cookie, env })
      assert.equal(res.status, 200, more)
      assert.match(await res.text(), /data-login/)
    }
    for (const [origin, cookie] of [[TASK, 'task-token'], [FACTORY, 'factory-token'], [TASK], [FACTORY]]) {
      assert.equal((await ask(`${origin}/login?mail${more}`, { cookie, env })).headers.get('location'), SITE + '/login?mail', origin + more)
    }
  }
  assert.equal(calls.length, 0)
})

test('split: every other way on from the sign-in page of an app leaves behind what stood after #', async () => {
  const at = async (path, cookie) => (await ask(TASK + path, { cookie, env: settings('split') })).headers.get('location')
  assert.equal(await at('/login', 'task-token'), TASK + '/acme#')
  assert.equal(await at(loginFor('/acme/inbox'), 'task-token'), TASK + '/acme/inbox#')
  assert.equal(await at(loginFor('/acme/inbox#c'), 'task-token'), TASK + '/acme/inbox#c')
  assert.equal(await at(loginFor('/acme/factory/p1'), 'task-token'), FACTORY + loginFor('/acme/factory/p1') + '#')
})

test('split: a page of an app without a session cookie never draws the empty app', async () => {
  for (const [own, page] of [[FACTORY, '/acme/factory/p1?a=b'], [TASK, '/acme/issue/LEG-1?a=b'], [TASK, '/acme'], [TASK, '/app/issue/LEG-1']]) {
    const res = await ask(own + page, { env: settings('split') })
    assert.equal(res.status, 302)
    assert.equal(res.headers.get('location'), own + loginFor(page))
  }
  for (const state of ['on', 'back', undefined]) assert.equal((await ask(TASK + '/acme/issue/LEG-1', { env: settings(state) })).status, 200)
})

test('a confirmed logout passes on what the server says about whose browser it is, and nothing else it did not ask for', async () => {
  down = 'split'
  for (const own of ALL) {
    const res = await ask(own + '/logout', { cookie: 'site-token', headers: FROM_APP, env: settings('split') })
    assert.equal(res.status, 302)
    assert.deepEqual(res.headers.getSetCookie(), [NOBODY, markAt(SERVER_TIME), CLEARED])
  }
})

test('a confirmed logout leaves the time the server gave it at each address, and the time of the Worker only when the server confirms without one', async () => {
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
          down = 'old'
          const before = Date.now()
          const [mark, cleared] = await out()
          const time = Number(/=(\d+);/.exec(mark)?.[1])
          assert.ok(time >= before && time <= Date.now(), mark)
          assert.deepEqual([mark, cleared], [markAt(time), CLEARED])
        }
      }
    }
  }
})

test('split: a logout ends at a sign-in page that asks nobody, also when it is loaded again', async () => {
  const env = settings('split')
  for (const [own, token] of [[SITE, 'site-token'], [TASK, 'task-token']]) {
    for (const broken of [null, 'old']) {
      down = broken
      const end = await follow(own + '/logout', { jar: { [own]: token }, env, headers: { referer: own + '/' } })
      down = null
      assert.equal(end.at, SITE + '/login?here')
      const again = await ask(end.at, { env })
      assert.equal(again.status, 200)
      assert.equal(kindOf(await again.text()), 'login')
    }
  }
})

test('the backend hears where signing in happens, and never a copy the visitor sent', async () => {
  for (const state of STATES) {
    for (const own of [SITE, TASK]) {
      for (const [path, method] of [['/api/me', 'GET'], ['/api/auth/%68andover/issue', 'GET'], ['/api/auth/sign-out', 'POST'], ['/login', 'GET'], ['/logout', 'GET']]) {
        for (const said of ['site', 'anywhere', 'site;since=1']) {
          calls = []
          await ask(own + path, { cookie: 'site-token', method, headers: { ...FROM_APP, 'x-legan-sign-in': said, 'X-Legan-Sign-In': said }, env: settings(state) })
          for (const call of calls) assert.equal(call.headers.get('x-legan-sign-in'), state === 'split' ? 'site;since=' + SINCE : 'anywhere', `${own}${path}, ${state}, ${said}`)
          if (path !== '/login') assert.equal(calls.length, 1)
        }
      }
    }
  }
})

test('before the split, a sign-in that names an app stays at legan.app: only the split has one sign-in for all', async () => {
  for (const state of STATES.filter(state => !['split', 'on'].includes(state))) for (const cookie of [undefined, 'site-token']) {
    const plain = await ask(SITE + '/login', { cookie, env: settings(state) })
    const named = await ask(SITE + '/login?app=factory', { cookie, env: settings(state) })
    assert.deepEqual([named.status, named.headers.get('location')], [plain.status, plain.headers.get('location')], `${state}, ${cookie}`)
  }
})

test('a split without its time is said as it is, so the server can refuse', async () => {
  calls = []
  await ask(TASK + '/api/me', { env: settings('split', { SPLIT_SINCE: undefined }) })
  assert.equal(calls[0].headers.get('x-legan-sign-in'), 'site;since=')
})

test('outside the split no hand-over step reaches the backend: each one leads to the sign-in page', async () => {
  for (const state of STATES.filter(state => state !== 'split')) {
    for (const [own, page] of [[SITE, '/acme/factory'], [TASK, '/acme/inbox']]) {
      for (const step of ['begin', 'issue', 'finish']) {
        for (const cookie of [undefined, 'site-token']) {
          const res = await ask(`${own}/api/auth/handover/${step}?token=x&next=${encodeURIComponent(page)}`, { cookie, env: settings(state) })
          assert.equal(res.status, 302)
          assert.equal(res.headers.get('location'), `${own}/login?here&next=${encodeURIComponent(page)}`, `${state}, ${step}`)
          assert.deepEqual(res.headers.getSetCookie(), [])
        }
      }
    }
  }
  assert.equal((await ask(SITE + BEGIN, { env: { ASSETS, BACKEND_ORIGIN: API, TASK_MOVE: 'split' } })).headers.get('location'), SITE + '/login?here')
  assert.equal(calls.length, 0)
})

test('split: a hand-over step without an answer from the backend shows the sign-in page, and any other answer passes unchanged', async () => {
  const places = [[SITE, '/acme/factory'], [TASK, '/acme/inbox']]
  const steps = ['begin', 'issue', 'finish']
  for (const broken of ['refused', 'slow', 503, 404]) {
    down = broken
    await Promise.all(places.flatMap(([own, page]) => steps.map(async step => {
      const res = await ask(`${own}/api/auth/handover/${step}?next=${encodeURIComponent(page)}&token=x`, { env: settings('split') })
      assert.equal(res.status, 302)
      assert.equal(res.headers.get('location'), `${own}/login?here&next=${encodeURIComponent(page)}`)
    })))
  }
  for (const [own] of places) {
    for (const step of steps) {
      down = null
      assert.equal(await (await ask(`${own}/api/auth/handover/${step}`, { env: settings('split') })).text(), 'api')
    }
    down = 503
    assert.equal((await ask(own + BEGIN + '?next=%2F%2Fevil.example', { env: settings('split') })).headers.get('location'), own + '/login?here')
    assert.equal((await ask(own + BEGIN, { env: settings('split', { BACKEND_ORIGIN: '' }) })).headers.get('location'), own + '/login?here')
  }
})

test('split: a hand-over step has five seconds, and only the step that makes a new one-time value is asked a second time', async () => {
  const page = '/acme/inbox'
  const login = `${TASK}/login?here&next=${encodeURIComponent(page)}`
  for (const [step, own, first, second, asked, goesOn] of [
    ['begin', TASK, 4900, 0, 1, true], ['issue', SITE, 4900, 0, 1, true], ['finish', TASK, 4900, 0, 1, true],
    ['begin', TASK, 5100, 0, 1, false], ['issue', SITE, 5100, 0, 2, true], ['issue', SITE, 5100, 5100, 2, false], ['finish', TASK, 5100, 0, 1, false],
  ]) {
    const path = '/api/auth/handover/' + step
    const label = `${step}, ${first} ms, then ${second} ms`
    calls = []
    late = { [path]: [first, second] }
    const res = await ask(`${own}${path}?app=task&challenge=x&token=x&next=${encodeURIComponent(page)}`, { cookie: 'site-token', env: settings('split') })
    assert.deepEqual(calls.map(call => call.path), Array(asked).fill(path), label)
    if (goesOn) assert.equal(await res.text(), 'api', label)
    else assert.deepEqual([res.status, res.headers.get('location')], [302, own === TASK ? login : `${SITE}/login?here&next=${encodeURIComponent(page)}`], label)
  }
  calls = []
  late = { '/api/auth/handover/issue': [5100, 0] }
  await ask(SITE + '/api/auth/handover/issue', { method: 'HEAD', env: settings('split') })
  assert.equal(calls.length, 1)
})

test('split: who is signed in is asked for one and a half seconds, not longer', async () => {
  for (const [ms, path] of [[1400, '/acme/inbox'], [1600, `${BEGIN}?next=${encodeURIComponent('/acme/inbox')}`]]) {
    late = { '/api/auth/session': [ms] }
    const res = await ask(TASK + loginFor('/acme/inbox'), { cookie: 'task-token', env: settings('split') })
    assert.equal(res.headers.get('location'), `${TASK}${path}#`, `${ms} ms`)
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
  assert.equal(config.vars.SITE_ORIGIN, SITE)
  assert.equal(config.vars.TASK_ORIGIN, TASK)
  for (const name of ['TASK_MOVE', 'NEXT_ADDRESS']) assert.equal(name in config.vars, false)
  assert.equal(config.vars.FACTORY_ORIGIN, FACTORY)
  const answers = LISTED.flatMap(product => [...(product.open || product.ready ? [product.address, product.nextAddress].filter(Boolean) : []), ...product.oldAddresses]).map(address => new URL(address).host)
  assert.deepEqual(config.routes.map(route => route.pattern).toSorted(), ['legan.app', 'www.legan.app', ...answers].toSorted())
  assert.ok(config.routes.every(route => route.custom_domain === true))
})

test('the page of text left behind opens at every address that ever kept text, in every state and for anyone, and is never led away', async () => {
  for (const state of STATES) for (const origin of ALL) for (const cookie of [undefined, 'dead', 'site-token', 'task-token']) for (const path of [UNSENT_PAGE, UNSENT_PAGE + '/', UNSENT_PAGE + '?a=b']) {
    if (origin === FACTORY && state === undefined) continue
    const res = await ask(origin + path, { cookie, env: settings(state) })
    const page = await res.text()
    assert.deepEqual([res.status, res.headers.get('location'), kindOf(page)], [200, null, 'unsent'], `${origin}${path}, ${state}, ${cookie}`)
    assert.deepEqual([res.headers.get('cache-control'), res.headers.get('x-robots-tag'), res.headers.get('content-security-policy')], ['private, no-store', 'noindex', APP_CSP])
    assert.equal(signInFrom(page), state === 'split' && origin !== SITE ? '/api/auth/handover/begin?next=%2Fapp%2Funsent' : '/login?next=%2Fapp%2Funsent')
  }
  assert.equal(calls.length, 0, 'the page itself asks who is signed in')
})

test('its sign-in ends at the same page of the same address, also for someone who is signed in there already', async () => {
  for (const state of STATES) for (const origin of ALL) {
    if (origin === FACTORY && state !== 'split') continue
    if (origin === SITE && state === 'on') continue
    const env = settings(state)
    live.set('factory-token', FACTORY)
    const link = signInFrom(await (await ask(origin + UNSENT_PAGE, { env })).text())
    const jar = { [SITE]: 'site-token', [origin]: `${NAMES.get(origin)}-token` }
    const start = link.startsWith(BEGIN) ? handedOver(origin + link, jar) : origin + link
    const end = await follow(start, { jar, env })
    assert.deepEqual([end.at, kindOf(end.body)], [origin + UNSENT_PAGE, 'unsent'], `${origin}, ${state}`)
  }
})

test('the page follows the product list: it opens at an old address and at a new product’s, while every other page of the old address leads on', async () => {
  await withList(products => (officeOpens(products), crmOpens(products)), async () => {
    const env = settings('split')
    for (const origin of [SITE, OFFICE, TASK, FACTORY, CRM]) for (const cookie of [undefined, 'site-token']) {
      const res = await ask(origin + UNSENT_PAGE, { cookie, env })
      assert.deepEqual([res.status, res.headers.get('location'), kindOf(await res.text())], [200, null, 'unsent'], origin)
    }
    assert.equal((await ask(TASK + '/acme/issues', { env })).headers.get('location'), OFFICE + '/acme/issues')
    for (const path of NEVER_REDIRECTED) assert.ok(!REDIRECTS.includes((await ask(TASK + path, { env })).status), path)
  })
})

test('a sign-in from text left at an old address that fails anywhere ends at that page again, which says so and asks for nothing by itself', async () => {
  for (const change of [officeOpens, () => {}]) await withList(change, async () => {
    const left = change === officeOpens ? TASK : OFFICE
    const env = settings('split')
    const page = `next=${encodeURIComponent(UNSENT_PAGE)}`
    for (const jar of [{}, { [SITE]: 'site-token' }, { [SITE]: 'site-token', [left]: 'task-token' }]) {
      for (const broken of ['refused', 'slow', 503, 429]) {
        for (const start of [`${left}${BEGIN}?${page}`, `${SITE}/api/auth/handover/issue?app=${nameOf(left)}&challenge=x&${page}`, `${left}/api/auth/handover/finish?token=x&${page}`]) {
          down = broken
          const end = await follow(start, { jar: { ...jar }, env })
          assert.deepEqual([end.at, kindOf(end.body)], [`${left}${UNSENT_PAGE}?again`, 'unsent'], `${start}, ${broken}`)
          assert.equal(signInFrom(end.body), `${BEGIN}?${page}`)
          assert.ok(end.seen.length <= 3, end.seen.join(' -> '))
        }
        down = null
      }
      assert.equal((await ask(`${left}/login?here&${page}`, { cookie: jar[left], env })).headers.get('location'), `${left}${UNSENT_PAGE}?again`)
    }
    for (const query of [`?${page}`, '?here', '?here&next=%2Facme%2Finbox', '?here&next=%2F%2Fevil.example']) {
      const to = (await ask(`${left}/login${query}`, { env })).headers.get('location')
      assert.notEqual(new URL(to, left).origin, left, `${query} went to ${to}`)
    }
  })
})

test('other pages under /app lead where they did', async () => {
  for (const [path, to] of [['/app/unsentx', '/acme/unsentx'], ['/app/unsent/more', '/acme/unsent/more']]) {
    const { at } = await follow(TASK + path, { jar: { [TASK]: 'task-token' }, env: settings('split') })
    assert.equal(at, TASK + to)
  }
})

const AUTHORIZE = '/oauth/authorize'
const ASKED = `${AUTHORIZE}?ask=${'Ab0_-'.padEnd(43, 'x')}`
const LONG_QUERY = '?client_id=a%20b&redirect_uri=https%3A%2F%2Fagent.example%2Fback%3Fx%3D1%26y%3D2&scope=read+act&state=' + 'a%2Fb+c%27%22~%E2%9C%93-'.repeat(200)

test('the page that connects an agent answers at legan.app in every state and for anyone, may not be framed, kept, listed or named to another site, and is served without asking the server', async () => {
  for (const state of STATES) for (const cookie of [undefined, 'dead', 'site-token']) for (const query of ['', LONG_QUERY]) for (const method of ['GET', 'HEAD']) {
    const res = await ask(SITE + AUTHORIZE + query, { cookie, method, env: settings(state) })
    assert.deepEqual([res.status, res.headers.get('location'), kindOf(await res.text())], [200, null, 'consent'], `${state}, ${cookie}, ${method}`)
    const headers = Object.fromEntries(['content-security-policy', 'x-frame-options', 'cache-control', 'referrer-policy', 'x-robots-tag'].map(name => [name, res.headers.get(name)]))
    assert.deepEqual(headers, { 'content-security-policy': APP_CSP, 'x-frame-options': 'DENY', 'cache-control': 'private, no-store', 'referrer-policy': 'no-referrer', 'x-robots-tag': 'noindex' })
  }
  assert.match(APP_CSP, /frame-ancestors 'none'/)
  assert.deepEqual([calls, lines], [[], []])
  assert.equal((await ask(SITE + AUTHORIZE, { method: 'POST' })).status, 405)
})

test('at every other address the page that connects an agent leads to legan.app in one step with its question unchanged, and the line it leaves holds none of it', async () => {
  assert.ok(LONG_QUERY.length > 4096)
  for (const list of [readyList, officeOpens]) await withList(list, async () => {
    for (const state of STATES) for (const origin of [TASK, OFFICE, FACTORY, ...CLOSED]) for (const cookie of [undefined, 'dead', 'task-token']) for (const query of ['', LONG_QUERY]) {
      lines = []
      const res = await ask(origin + AUTHORIZE + query, { cookie, env: settings(state) })
      assert.deepEqual([res.status, res.headers.get('location'), res.headers.get('cache-control')], [302, SITE + AUTHORIZE + query, 'private, no-store'], `${origin}, ${state}`)
      assert.deepEqual(lines, [JSON.stringify({ event: 'address.moved', page: 'consent' })])
    }
  })
  assert.deepEqual(calls, [])
})

test('a login on the way to the page that connects an agent asks where people log in and ends at that page, in every state and for anyone', async () => {
  live.set('factory-token', FACTORY)
  for (const [origin, name] of NAMES) live.set(`new-${name}`, origin)
  for (const state of STATES) for (const start of ALL) for (const person of PEOPLE) {
    const jar = jarOf(person)
    const isIn = origin => person[ALL.indexOf(origin)] === 'live'
    const asks = state === 'on' || (state !== 'split' && start !== SITE) ? TASK : SITE
    const end = await follow(start + loginFor(ASKED), { jar, env: settings(state) })
    const label = `${state}, ${person}: ${end.seen.join(' -> ')}`
    if (isIn(asks) || (state === 'split' && isIn(start))) {
      assert.deepEqual([end.at, kindOf(end.body)], [SITE + ASKED, 'consent'], label)
      continue
    }
    const { origin, pathname, searchParams } = new URL(end.at)
    assert.deepEqual([origin + pathname, searchParams.get('next'), kindOf(end.body)], [asks + '/login', ASKED, 'login'], label)
  }
})

test('nothing else under /oauth is a page', async () => {
  for (const path of ['/oauth', '/oauth/', '/oauth/other', '/oauth/authorize/', '/oauth/authorize/more', '/oauth/authorizer', '/oauth/Authorize', '/oauth?client_id=a']) {
    for (const state of STATES) assert.deepEqual([(await ask(SITE + path, { env: settings(state) })).status, path], [404, path])
    for (const origin of [TASK, FACTORY]) assert.deepEqual([(await ask(origin + path, { env: settings('split') })).status, path], [404, path])
  }
})

test('a person in more than one workspace opens Router and every other app at / without a redirect loop', async () => {
  const opens = products => (officeOpens(products), Object.assign(products.find(product => product.key === 'router'), { open: true, ready: undefined }))
  await withList(opens, async () => {
    const baseFetch = globalThis.fetch
    live.set('multi-router', ROUTER)
    live.set('multi-site', SITE)
    globalThis.fetch = async (target, init) => {
      const url = new URL(target)
      const headers = new Headers(init.headers)
      const token = /__Host-legan_session=([\w-]+)/.exec(headers.get('cookie') ?? '')?.[1]
      if (token?.startsWith('multi-')) {
        if (url.pathname === '/api/auth/session') return Response.json({ error: { code: 'workspace_needed', message: 'Choose a workspace.' } }, { status: 409 })
        if (url.pathname === '/api/auth/workspaces') {
          return Response.json({
            person: 'acct_multi',
            workspaces: [
              { id: 'acct_studio', slug: 'studio', name: 'Studio', role: 'Member' },
              { id: 'acct_multi', slug: 'mine', name: 'Mine', role: 'Owner', own: true, oldSlugs: ['old-mine'] },
            ],
          })
        }
      }
      return baseFetch(target, init)
    }
    const env = settings('split')
    const jar = { [ROUTER]: 'multi-router', [SITE]: 'multi-site' }
    assert.equal((await follow(ROUTER + '/', { jar: { ...jar }, env })).at, ROUTER + '/mine/router')
    assert.equal((await follow(ROUTER + '/login', { jar: { ...jar }, env })).at, ROUTER + '/mine/router')
    assert.equal((await follow(ROUTER + loginFor('/studio/router'), { jar: { ...jar }, env })).at, ROUTER + '/studio/router')
    assert.equal((await follow(ROUTER + loginFor('/old-mine/router'), { jar: { ...jar }, env })).at, ROUTER + '/old-mine/router')
    assert.equal((await follow(SITE + '/', { jar: { ...jar }, env })).at, SITE + '/mine')
    assert.equal((await follow(SITE + '/login?app=router', { jar: { ...jar }, env })).at, ROUTER + '/mine/router')
  })
})

test('a signed-in account with no workspace yet on an app goes to legan.app/login instead of looping through handover', async () => {
  const opens = products => (officeOpens(products), Object.assign(products.find(product => product.key === 'router'), { open: true, ready: undefined }))
  await withList(opens, async () => {
    live.set('new-router', ROUTER)
    live.set('new-site', SITE)
    const env = settings('split')
    for (const path of ['/', '/login']) {
      const end = await follow(ROUTER + path, { jar: { [ROUTER]: 'new-router', [SITE]: 'new-site' }, env })
      assert.deepEqual([end.at, kindOf(end.body)], [SITE + '/login?app=router', 'login'], path)
    }
  })
})
