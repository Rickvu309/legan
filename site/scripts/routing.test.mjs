import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { checkRouting, startLocal } from '../../docs-site/scripts/ask-wrangler.mjs'
import { headersFile, readConfig } from '../../docs-site/scripts/routing.mjs'
import { PRODUCTS, SITE } from '../products.js'
import { AN_HOUR, APP_HEADER_RULES, APP_HEADERS, EVERY_FILE, FREE_FILES as free, IMMUTABLE, keptHeaders } from '../worker/headers.js'
import { isHashed } from './carry.mjs'
import { serveSite } from './serve.mjs'

const site = join(import.meta.dirname, '..')
const PAGES = ['index', 'login', 'kept', 'choose', 'unsent', 'oauth']
const hostOf = address => new URL(address).host
const appsAt = field => PRODUCTS.filter(product => product.open).map(product => hostOf(product[field] ?? product.address))
const HOSTS = [...new Set([...readConfig(site).routes.map(route => route.pattern), ...PRODUCTS.flatMap(product => [product.address, product.nextAddress, ...product.oldAddresses].filter(Boolean).map(hostOf))])]
const STATES = [
  { when: 'with the main app at its address', next: undefined, apps: appsAt('address') },
  ...(PRODUCTS.some(product => product.nextAddress) ? [{ when: 'with the main app at its next address', next: 'on', apps: appsAt('nextAddress') }] : []),
]
const APPS = STATES[0].apps

const FILES = {
  '/_headers': headersFile([EVERY_FILE, ['/fonts/InterVariable.0123456789.woff2', { 'cache-control': IMMUTABLE }], ...APP_HEADER_RULES]),
  '/404.html': '<title>Not found</title>',
  '/index.html': '<title>Legan</title>',
  '/privacy.html': '<title>Privacy</title>',
  '/terms.html': '<title>Terms</title>',
  '/version.json': '{}',
  '/install.sh': 'echo',
  '/runner/0.2.60/runner.mjs': 'export {}',
  '/landing.lllxAfIe.js': 'export {}',
  '/canopy.207dc134ff.webp': 'img',
  '/favicon.svg': '<svg/>',
  '/fonts/InterVariable.0123456789.woff2': 'font',
  ...Object.fromEntries(PAGES.map(name => [`/assets/app/${name}.html`, `<head></head><script type="module" src="/assets/app/${name}-B1igFZ6z.js"></script>`])),
  '/assets/app/index-B1igFZ6z.js': 'export {}',
  '/assets/app/login-a0000000.js': 'export {}',
  '/assets/app/oauth-a0000000.js': 'export {}',
  '/assets/app/index-BqTx5_aD.css': 'body{}',
  '/assets/app/InterVariable-DiVDrmQJ.woff2': 'font',
  '/assets/app/boot.js': 'boot',
  '/assets/app/recover.js': 'recover',
  '/assets/app/favicon.svg': '<svg/>',
  '/assets/app/licences.txt': 'MIT',
}

const made = []
function folder(files) {
  const dist = mkdtempSync(join(tmpdir(), 'legan-site-routing-'))
  made.push(dist)
  for (const [path, body] of Object.entries(files)) {
    mkdirSync(dirname(join(dist, path)), { recursive: true })
    writeFileSync(join(dist, path), body)
  }
  return dist
}

const isAppPage = path => PAGES.some(name => path === `/assets/app/${name}.html`)
const vars = { TASK_MOVE: 'split' }

let local
let moved
let pageless
before(async () => {
  [local, moved, pageless] = await Promise.all([
    startLocal(site, { dist: folder(FILES), vars }),
    STATES.length > 1 ? startLocal(site, { dist: folder(FILES), vars: { ...vars, NEXT_ADDRESS: 'on' } }) : null,
    startLocal(site, { dist: folder(Object.fromEntries(Object.entries(FILES).filter(([path]) => !isAppPage(path)))), vars: { ...vars, SITE_ORIGIN: SITE.replace('https:', 'http:') } }),
  ])
})
after(async () => {
  await Promise.all([local?.close(), moved?.close(), pageless?.close()])
  made.forEach(dir => rmSync(dir, { recursive: true, force: true }))
})

const askAt = (server, host, path, options = {}) => server.get(path, { ...options, headers: { host, ...options.headers } })
const at = (...asked) => askAt(local, ...asked)

test('wrangler serves the app files as the Worker does, and names a page or a file nobody listed', async () => {
  const [good, planted] = await Promise.all([
    checkRouting({ folder: site, dist: folder(FILES), free }),
    checkRouting({ folder: site, dist: folder({ ...FILES, '/assets/app/admin.html': '<title>New</title>', '/pricing.html': '<title>Pricing</title>', '/assets/app/plain.js': 'export {}' }), free }),
  ])
  assert.deepEqual(good.problems, [])
  for (const path of ['/assets/app/admin (', '/pricing (', '/pricing/ (', '/pricing.html ']) assert.ok(planted.problems.some(line => line.startsWith(path) && line.includes('is not one of the free files')), path)
  assert.ok(planted.problems.some(line => line.startsWith('/assets/app/plain.js has other headers') && line.includes(AN_HOUR)))
})

for (const { when, next } of STATES) test(`app files answer without the Worker on every address, and a missing one is our 404, ${when}`, async () => {
  const at = (...asked) => askAt(next ? moved : local, ...asked)
  for (const host of HOSTS) {
    for (const [path, cache] of [['/assets/app/index-B1igFZ6z.js', IMMUTABLE], ['/assets/app/login-a0000000.js', IMMUTABLE], ['/assets/app/oauth-a0000000.js', IMMUTABLE], ['/assets/app/index-BqTx5_aD.css', IMMUTABLE], ['/assets/app/InterVariable-DiVDrmQJ.woff2', IMMUTABLE], ['/assets/app/boot.js', AN_HOUR], ['/assets/app/recover.js', AN_HOUR]]) {
      const { status, started, headers } = await at(host, path)
      assert.deepEqual([host, path, status, started, headers['cache-control']], [host, path, 200, false, cache])
      for (const [name, value] of Object.entries(APP_HEADERS)) assert.equal(headers[name], value, `${path} ${name}`)
    }
    for (const path of ['/assets/app/index-DEADBEE1.js', '/assets/app/gone-DEADBEE1.css', '/assets/app/gone-DEADBEE1.woff2', '/assets/app/sub/x-DEADBEE1.js']) {
      const { status, started, headers, body } = await at(host, path)
      assert.deepEqual([host, path, status, started, headers['cache-control'], String(body)], [host, path, 404, true, 'no-store', 'Not found'])
    }
  }
})

test('the pages beside the app files answer only through the Worker', async () => {
  for (const name of PAGES) {
    for (const path of [`/assets/app/${name}`, `/assets/app/${name}/`, `/assets/app/${name}.html`, ...(name === 'index' ? ['/assets/app/'] : [])]) {
      const { status, started } = await at('legan.app', path)
      assert.deepEqual([path, status, started], [path, 404, true])
    }
  }
  for (const path of ['/login', '/signup', '/signup/']) {
    const page = await at('legan.app', path)
    assert.deepEqual([page.status, page.started, page.headers['cache-control'], page.headers.vary], [200, true, 'private, no-store', 'cookie'])
    assert.match(String(page.body), /login-B1igFZ6z/)
  }
})

for (const { when, next, apps } of STATES) test(`the page that connects an agent answers at legan.app through the Worker, and every app address leads there, ${when}`, async () => {
  const at = (...asked) => askAt(next ? moved : local, ...asked)
  const asked = `/oauth/authorize?state=${'a%2Fb+c'.repeat(600)}`
  const page = await at(hostOf(SITE), asked)
  assert.deepEqual([page.status, page.started, page.headers['x-frame-options'], page.headers['cache-control'], page.headers['referrer-policy'], page.headers['x-robots-tag']], [200, true, 'DENY', 'private, no-store', 'no-referrer', 'noindex'])
  assert.match(String(page.body), /oauth-B1igFZ6z/)
  for (const host of apps) {
    const { status, started, headers } = await at(host, asked)
    assert.deepEqual([host, status, started, headers.location], [host, 302, true, SITE + asked])
  }
  for (const path of ['/oauth', '/oauth/other']) assert.deepEqual([path, (await at(hostOf(SITE), path)).status], [path, 404])
})

for (const { when, next, apps } of STATES) test(`the address of each app keeps the 404s it gives for files of the site, ${when}`, async () => {
  const at = (...asked) => askAt(next ? moved : local, ...asked)
  for (const host of apps) {
    for (const path of ['/landing.lllxAfIe.js', '/canopy.207dc134ff.webp', '/privacy', '/no-page.txt']) {
      const { status, started, headers, body } = await at(host, path)
      assert.deepEqual([host, path, status, started, headers['x-robots-tag'], String(body)], [host, path, 404, true, 'noindex', FILES['/404.html']])
    }
    assert.equal((await at(host, '/favicon.svg')).status, 200)
  }
})

for (const { when, next, apps } of STATES) test(`a workspace whose name begins like a product page is answered like any other workspace, ${when}`, async () => {
  const at = (...asked) => askAt(next ? moved : local, ...asked)
  const seen = async (host, slug, path) => {
    const { status, started, headers } = await at(host, `/${slug}${path}`)
    return { status, started, location: headers.location?.replaceAll(slug, 'acme'), cache: headers['cache-control'] }
  }
  for (const host of [hostOf(SITE), ...apps]) {
    for (const path of ['', '/', '/issues', '/issues/ACME-1']) {
      const plain = await seen(host, 'acme', path)
      for (const slug of ['office-team', 'factory-one', 'routers', 'botany']) assert.deepEqual([host, slug, path, await seen(host, slug, path)], [host, slug, path, plain])
    }
  }
})

test('an old address starts the Worker for files of the site and sends people on, and gives the app files itself', async () => {
  for (const { address, oldAddresses } of PRODUCTS.filter(product => product.open)) {
    for (const old of oldAddresses.map(hostOf)) {
      for (const path of ['/', '/privacy', '/landing.lllxAfIe.js', '/canopy.207dc134ff.webp', '/favicon.svg', '/acme/issues', '/office']) {
        const { status, started, headers } = await at(old, path)
        assert.deepEqual([old, path, status, started, new URL(headers.location).host], [old, path, 302, true, hostOf(address)])
      }
      const { status, started } = await at(old, '/assets/app/index-B1igFZ6z.js')
      assert.deepEqual([old, status, started], [old, 200, false])
    }
  }
})

test('a prepared page that is not in the build is our 404 page, not an empty answer', async () => {
  const cookie = '__Host-legan_session=one'
  for (const [host, path] of [[hostOf(SITE), '/login'], [hostOf(SITE), '/app/unsent'], [hostOf(SITE), '/oauth/authorize'], [hostOf(SITE), '/acme'], [APPS[0], '/acme/issues']]) {
    const { status, started, headers, body } = await pageless.get(path, { headers: { host, cookie } })
    assert.deepEqual([host, path, status, started, headers['cache-control'], String(body)], [host, path, 404, true, 'no-store', FILES['/404.html']])
  }
})

for (const { when, next, apps } of STATES) test(`an address with two slashes in front starts the Worker, so each address answers it in its own way, ${when}`, async () => {
  const at = (...asked) => askAt(next ? moved : local, ...asked)
  for (const path of ['//privacy', '//favicon.svg', '//assets/app/login']) {
    for (const [host, wanted] of [[hostOf(SITE), 307], ['www.' + hostOf(SITE), 301], ...apps.map(app => [app, 404])]) {
      const { status, started } = await at(host, path)
      assert.deepEqual([host, path, status, started], [host, path, wanted, true])
    }
  }
})

test('the pages of the site have the three headers of every file, and not the content policy of the app', async () => {
  for (const path of ['/', '/privacy', '/terms']) {
    const { status, headers } = await at(hostOf(SITE), path)
    assert.deepEqual([path, status, headers['x-content-type-options'], headers['referrer-policy'], headers['permissions-policy'], headers['content-security-policy']], [path, 200, 'nosniff', 'strict-origin-when-cross-origin', 'camera=(), microphone=(), geolocation=()', undefined])
  }
})

test('a missing font or page of the site is not kept', async () => {
  for (const path of ['/no-page.txt', '/fonts/gone.woff2']) {
    const { status, started, headers, body } = await at('legan.app', path)
    assert.deepEqual([path, status, started, headers['cache-control'], String(body)], [path, 404, true, 'public, max-age=0, must-revalidate', FILES['/404.html']])
  }
})

function oddSpellings(name) {
  const letter = name.charCodeAt(0).toString(16).toUpperCase() + name.slice(1)
  return {
    sent: [`/assets/app/%${letter}`, `/assets/app/${name}%2Ehtml`, `/assets/app/${name}%2ehtml`, `/assets//app/${name}`, `/assets/app//${name}`, `//assets/app/${name}`, `/assets/%61pp/${name}`, `/%61ssets/app/${name}`, `/assets/app%2F${name}`, `/assets/%61pp/${name}.html`],
    missing: [`/assets/app/%${letter}.html`, `/assets/app/%${letter}/`, `/assets/app/%25${letter}`, `/assets/app/${name.toUpperCase()}`, `/assets/app/${name}.HTML`, `/ASSETS/APP/${name}`, `/assets/app/${name}%3F.js`, `/assets/app/${name};.js`, `/assets/app/${name}?.js`],
  }
}

const each = (hosts, paths, check) => Promise.all(hosts.map(async host => {
  for (const path of paths) await check(host, path)
}))

for (const { when, next } of STATES) test(`an odd spelling of a page beside the app files is sent to the plain one or is our 404, ${when}`, async () => {
  const at = (...asked) => askAt(next ? moved : local, ...asked)
  for (const name of PAGES) {
    const plain = name === 'index' ? '/assets/app/' : `/assets/app/${name}`
    const { sent, missing } = oddSpellings(name)
    for (const path of sent) {
      const { status, headers, body } = await at(hostOf(SITE), path)
      assert.deepEqual([path, status, headers.location, body.length], [path, 307, plain, 0])
    }
    for (const path of missing) {
      const { status, started } = await at(hostOf(SITE), path)
      assert.deepEqual([path, status, started], [path, 404, true])
    }
    await each(HOSTS, [plain, ...sent, ...missing], async (host, path) => {
      const { status, started, headers, body } = await at(host, path)
      assert.ok(!String(body).includes(`${name}-B1igFZ6z`), `${host}${path} gives the page`)
      if (!started) assert.deepEqual([host, path, status, headers.location, body.length], [host, path, 307, plain, 0])
      if (path === plain) assert.deepEqual([host, path, status, started], [host, path, 404, true])
    })
  }
})

for (const { when, next } of STATES) test(`the page that keeps unsent text may be framed by our other addresses, and never comes without its own headers, ${when}`, async () => {
  const at = (...asked) => askAt(next ? moved : local, ...asked)
  const { sent, missing } = oddSpellings('kept')
  const pages = new Set()
  await each(HOSTS, ['/kept', '/kept/', '/kept.html', '/%6Bept', '/KEPT', '//kept', '/assets/app/kept', '/assets/app/kept.html', '/assets/app/kept/', ...sent, ...missing], async (host, path) => {
    for (const method of ['GET', 'HEAD']) {
      const { status, started, headers, body } = await at(host, path, { method })
      if (status !== 200 && !String(body).includes('kept-B1igFZ6z')) continue
      const [, frame] = headers['content-security-policy'].match(/frame-ancestors (https:.*)$/)
      assert.ok(started && !frame.includes('*'), `${host}${path} may be framed by ${frame}`)
      for (const [name, value] of Object.entries(keptHeaders(frame))) assert.equal(headers[name], value, `${host}${path} ${name}`)
      for (const name of ['x-frame-options', 'cross-origin-opener-policy']) assert.equal(headers[name], undefined, name)
      pages.add(host + path)
    }
  })
  assert.deepEqual([...pages].sort(), HOSTS.filter(host => !host.startsWith('www.')).map(host => host + '/kept').sort())
})

test('the carry keeps every free file of an earlier version and never _headers', () => {
  assert.equal(isHashed('/_headers'), false)
  for (const path of ['/assets/app/login-a0000000.js', '/assets/app/oauth-a0000000.js', '/assets/app/index-BqTx5_aD.css', '/assets/app/InterVariable-DiVDrmQJ.woff2']) assert.equal(isHashed(path), true, path)
})

test('the local servers follow wrangler.jsonc', async () => {
  const calls = []
  const worker = { fetch: async request => (calls.push(new URL(request.url).pathname), new Response('worker')) }
  const answer = serveSite(worker, { fetch: async request => new Response(null, { status: FILES[new URL(request.url).pathname] ? 200 : 404 }) })
  const get = path => answer(new Request('https://legan.app' + path))
  assert.equal((await get('/assets/app/index-B1igFZ6z.js')).headers.get('cache-control'), IMMUTABLE)
  assert.equal((await get('/assets/app/boot.js')).headers.get('cache-control'), AN_HOUR)
  assert.deepEqual(calls, [])
  const started = ['/', '/acme/issues', '/assets/app/login', '/assets/app/login.html', '/assets/app/gone-DEADBEE1.js', '/api/health']
  for (const path of started) await get(path)
  assert.deepEqual(calls, started)
})
