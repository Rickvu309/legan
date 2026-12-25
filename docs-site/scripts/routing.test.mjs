import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { DOCS_HEADERS, FREE_FILES as free, HEADER_RULES, IMMUTABLE, REVALIDATE, SHORT } from '../worker/headers.js'
import worker, { cacheFor } from '../worker/index.js'
import { checkRouting, otherHeaders, spellings, startLocal } from './ask-wrangler.mjs'
import { applyHeaders, headersFile, readConfig, serveLikeCloudflare, startsWorker } from './routing.mjs'

const docs = join(import.meta.dirname, '..')
const made = []
after(() => made.forEach(dir => rmSync(dir, { recursive: true, force: true })))

const FILES = {
  '/_headers': headersFile(HEADER_RULES),
  '/404.html': '<title>Page not found</title>',
  '/index.html': '<title>Introduction</title>',
  '/index.md': '# Introduction',
  '/learn/index.html': '<title>Learn</title>',
  '/learn.md': '# Learn',
  '/version.json': '{}',
  '/assets/docs.1UPvGbps.js': 'export {}',
  '/assets/docs-a0000000.css': 'body{}',
  '/fonts/Inter-a2222222.woff2': 'font',
  '/pagefind/pagefind.js': 'export {}',
  '/pagefind/pagefind.en_3b2a326d68.pf_meta': 'meta',
  '/pagefind/index/en_abfe73d.pf_index': 'index',
  '/pagefind/fragment/en_1f0c2b9a.pf_fragment': 'fragment',
  '/pagefind/filter/en_1782d3a.pf_filter': 'filter',
  '/shots/pages-work--list-light.webp': 'img',
}

function folder(files) {
  const dist = mkdtempSync(join(tmpdir(), 'legan-docs-routing-'))
  made.push(dist)
  for (const [path, body] of Object.entries(files)) {
    mkdirSync(dirname(join(dist, path)), { recursive: true })
    writeFileSync(join(dist, path), body)
  }
  return dist
}

test('wrangler serves the free files as the Worker does, and names what is on no list', async () => {
  const [good, planted] = await Promise.all([
    checkRouting({ folder: docs, dist: folder(FILES), free }),
    checkRouting({ folder: docs, dist: folder({ ...FILES, '/pricing/index.html': '<title>Pricing</title>', '/assets/plain.js': 'export {}' }), free }),
  ])
  assert.deepEqual(good.problems, [])
  assert.equal(good.files, Object.keys(FILES).length - 1)
  for (const path of ['/pricing (', '/pricing/ (', '/pricing/index.html ']) assert.ok(planted.problems.some(line => line.startsWith(path) && line.includes('is not one of the free files')), path)
  assert.ok(planted.problems.some(line => line.startsWith('/assets/plain.js has other headers') && line.includes(SHORT)))
  assert.ok(planted.problems.every(line => line.startsWith('/pricing') || line.startsWith('/assets/plain.js')), planted.problems.join('\n'))
})

test('what the local cache says of a file is not a difference, and its cache-control is', () => {
  const answer = { 'cache-control': SHORT, 'content-type': 'image/webp', 'cf-cache-status': 'HIT' }
  assert.deepEqual(otherHeaders(answer, { ...answer, 'cf-cache-status': 'MISS' }), [])
  assert.deepEqual(otherHeaders(answer, { ...answer, 'cf-cache-status': 'MISS', 'cache-control': IMMUTABLE }), [`+ cache-control: ${SHORT}`, `- cache-control: ${IMMUTABLE}`])
  const { 'cache-control': gone, ...uncached } = answer
  assert.deepEqual(otherHeaders(answer, uncached), [`+ cache-control: ${gone}`])
})

test('a missing file is answered by the Worker and never kept', async () => {
  const { get, close } = await startLocal(docs, { dist: folder(FILES) })
  try {
    for (const path of ['/assets/docs.DEADBEE1.js', '/fonts/gone-DEADBEE1.woff2', '/pagefind/index/en_deadbee.pf_index', '/pagefind/gone.pf_meta', '/shots/gone.webp', '/no/such/page']) {
      const { status, started, headers, body } = await get(path)
      assert.deepEqual([path, status, started, headers['cache-control'], String(body)], [path, 404, true, 'no-store', FILES['/404.html']])
    }
    const markdown = await get('/learn', { headers: { accept: 'text/markdown' } })
    assert.deepEqual([markdown.started, markdown.headers['content-type'], String(markdown.body)], [true, 'text/markdown; charset=utf-8', '# Learn'])
    const head = await get('/no/such/page', { method: 'HEAD' })
    assert.deepEqual([head.status, head.headers['cache-control'], head.body.length], [404, 'no-store', 0])
  } finally {
    await close()
  }
})

test('the check never passes without an answer', async t => {
  await assert.rejects(checkRouting({ folder: docs, dist: folder({}), free }), /has no files, so nothing was checked/)
  await assert.rejects(checkRouting({ folder: docs, dist: join(tmpdir(), 'legan-no-such-dist'), free }), /has no files/)
  const path = process.env.PATH
  t.after(() => (process.env.PATH = path))
  const npx = folder({ npx: '#!/bin/sh\necho "npm error network getaddrinfo ENOTFOUND registry.npmjs.org" >&2\nexit 1\n' })
  chmodSync(join(npx, 'npx'), 0o755)
  process.env.PATH = `${npx}:${path}`
  const fresh = name => import(`./ask-wrangler.mjs?${name}`)
  const offline = await fresh('offline')
  await assert.rejects(offline.checkRouting({ folder: docs, dist: folder(FILES), free }), /npm could not fetch wrangler, so no file was asked for/)
  writeFileSync(join(npx, 'npx'), '#!/bin/sh\ncase "$*" in *--version*) exit 0;; esac\necho "no workerd here"\nexit 1\n')
  const broken = await fresh('broken')
  await assert.rejects(broken.checkRouting({ folder: docs, dist: folder(FILES), free }), /wrangler did not start, so no file was asked for/)
})

test('_headers says what the Worker says, once', () => {
  const text = headersFile(HEADER_RULES)
  for (const path of [...Object.keys(FILES).filter(path => free.some(pattern => path.startsWith(pattern.split('*')[0])))]) {
    const headers = applyHeaders(text, path, new Headers({ 'cache-control': REVALIDATE }))
    assert.deepEqual(Object.fromEntries(headers), Object.fromEntries(new Headers({ ...DOCS_HEADERS, 'cache-control': cacheFor(path) })), path)
  }
  assert.equal(applyHeaders(text, '/pagefind/index/en_abfe73d.pf_index', new Headers()).get('cache-control'), IMMUTABLE)
  const page = applyHeaders(text, '/pricing', new Headers())
  assert.equal(page.get('content-security-policy'), DOCS_HEADERS['content-security-policy'])
  assert.equal(page.get('cache-control'), null)
})

test('the local server follows wrangler.jsonc', async () => {
  const rules = readConfig(docs).assets.run_worker_first
  assert.equal(startsWorker(true, '/assets/a.js'), true)
  assert.equal(startsWorker(['/*', '!/assets/*.js'], '/assets/a.js'), false)
  assert.equal(startsWorker(['/*', '!/assets/*.js'], '/assets/a.html'), true)
  assert.deepEqual(spellings('/index.html'), ['/', '/index', '/index.html'])
  const calls = []
  const assets = { fetch: async request => new Response(FILES[new URL(request.url).pathname] ?? null, { status: FILES[new URL(request.url).pathname] ? 200 : 404 }) }
  const counted = { fetch: (request, env) => { calls.push(new URL(request.url).pathname); return worker.fetch(request, env) } }
  const serve = serveLikeCloudflare({ rules, free, headers: FILES['/_headers'], assets, worker: counted })
  const at = path => serve(new Request('https://docs.legan.app' + path))
  assert.equal((await at('/assets/docs.1UPvGbps.js')).headers.get('cache-control'), IMMUTABLE)
  assert.deepEqual(calls, [])
  assert.equal((await at('/assets/docs.DEADBEE1.js')).headers.get('cache-control'), 'no-store')
  await at('/learn')
  assert.deepEqual(calls, ['/assets/docs.DEADBEE1.js', '/learn'])
})
