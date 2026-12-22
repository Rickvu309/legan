import { test } from 'node:test'
import assert from 'node:assert/strict'
import worker, { canonicalPath, isPage, markdownPaths, wantsMarkdown } from './index.js'
import redirects from './redirects.js'
import { DOCS_CSP, IMMUTABLE, REVALIDATE } from './headers.js'

const TYPES = { html: 'text/html; charset=utf-8', md: 'text/markdown', js: 'text/javascript', css: 'text/css', woff2: 'font/woff2', json: 'application/json', webp: 'image/webp' }

const site = files => {
  const seen = []
  const ASSETS = {
    async fetch(input, init) {
      const request = new Request(input, init)
      const path = new URL(request.url).pathname
      seen.push({ path, method: request.method })
      const name = path === '/' ? '/index.html' : files[path] !== undefined ? path : path + '.html'
      if (files[name] === undefined) return new Response(files['/404.html'] ?? 'Not found', { status: 404, headers: { 'content-type': TYPES.html } })
      return new Response(request.method === 'HEAD' ? null : files[name], { headers: { 'content-type': TYPES[name.split('.').at(-1)] ?? 'application/octet-stream', etag: '"v1"' } })
    },
  }
  return { seen, get: (path, headers = {}, method = 'GET') => worker.fetch(new Request('https://docs.legan.app' + path, { headers, method }), { ASSETS }) }
}

const docs = () => site({
  '/index.html': '<!doctype html><title>Introduction</title>',
  '/index.md': '# Introduction',
  '/get-started/quickstart.html': '<!doctype html><title>Quickstart</title>',
  '/get-started/quickstart.md': '# Quickstart',
  '/learn.html': '<!doctype html><title>Learn</title>',
  '/learn/index.md': '# Learn',
  '/404.html': '<!doctype html><title>Page not found</title>',
  '/assets/docs-B1x9QwErT.js': 'export {}',
  '/assets/docs-C2y8RwFsU.css': 'body{}',
  '/fonts/InterVariable-DiVDrmQJ.woff2': 'font',
  '/shots/pages-work--list-light.webp': 'img',
  '/version.json': '{"commit":"abc"}',
})

const securityHeaders = res => {
  assert.equal(res.headers.get('content-security-policy'), DOCS_CSP)
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff')
  assert.equal(res.headers.get('x-frame-options'), 'DENY')
  assert.equal(res.headers.get('referrer-policy'), 'strict-origin-when-cross-origin')
}

test('the CSP allows only the docs own scripts, styles, fonts and images', () => {
  const rules = Object.fromEntries(DOCS_CSP.split('; ').map(rule => [rule.split(' ')[0], rule.split(' ').slice(1).join(' ')]))
  assert.equal(rules['default-src'], "'self'")
  assert.equal(rules['script-src'], "'self' 'wasm-unsafe-eval'")
  assert.equal(rules['style-src'], "'self'")
  assert.equal(rules['font-src'], "'self'")
  assert.equal(rules['img-src'], "'self' data:")
  assert.equal(rules['connect-src'], "'self'")
  assert.equal(rules['frame-ancestors'], "'none'")
  assert.doesNotMatch(DOCS_CSP, /https?:|\*|'unsafe-eval'/)
})

test('/ serves the home page with security headers, a short revalidate and Vary: Accept', async () => {
  const res = await docs().get('/')
  assert.equal(res.status, 200)
  assert.match(await res.text(), /Introduction/)
  securityHeaders(res)
  assert.equal(res.headers.get('cache-control'), REVALIDATE)
  assert.equal(res.headers.get('vary'), 'Accept')
})

test('an unknown path returns the 404 page with status 404 and is not cached', async () => {
  const res = await docs().get('/no/such/page')
  assert.equal(res.status, 404)
  assert.match(await res.text(), /Page not found/)
  securityHeaders(res)
  assert.equal(res.headers.get('cache-control'), 'no-store')
})

test('hashed files under /assets/ and /fonts/ are cached for a year', async () => {
  const { get } = docs()
  for (const path of ['/assets/docs-B1x9QwErT.js', '/assets/docs-C2y8RwFsU.css', '/fonts/InterVariable-DiVDrmQJ.woff2']) {
    const res = await get(path)
    assert.equal(res.status, 200, path)
    assert.equal(res.headers.get('cache-control'), IMMUTABLE, path)
    securityHeaders(res)
  }
})

test('the search index files are cached for a year and the files that name them are revalidated', async () => {
  const { get } = site({
    '/404.html': '<!doctype html><title>Page not found</title>',
    '/pagefind/pagefind-entry.json': '{}',
    '/pagefind/pagefind.js': 'export {}',
    '/pagefind/pagefind-worker.js': 'export {}',
    '/pagefind/wasm.en.pagefind': 'wasm',
    '/pagefind/wasm.unknown.pagefind': 'wasm',
    '/pagefind/pagefind.en_88a9ca94d3.pf_meta': 'meta',
    '/pagefind/index/en_abfe73d.pf_index': 'index',
    '/pagefind/fragment/en_1f0c2b9a.pf_fragment': 'fragment',
    '/pagefind/filter/en_1782d3a.pf_filter': 'filter',
    '/pagefind/fragment/en_1f0c2b9a.pf_index': 'misnamed',
  })
  const expected = {
    '/pagefind/pagefind-entry.json': REVALIDATE,
    '/pagefind/pagefind.js': REVALIDATE,
    '/pagefind/pagefind-worker.js': REVALIDATE,
    '/pagefind/wasm.en.pagefind': REVALIDATE,
    '/pagefind/wasm.unknown.pagefind': REVALIDATE,
    '/pagefind/pagefind.en_88a9ca94d3.pf_meta': IMMUTABLE,
    '/pagefind/index/en_abfe73d.pf_index': IMMUTABLE,
    '/pagefind/fragment/en_1f0c2b9a.pf_fragment': IMMUTABLE,
    '/pagefind/filter/en_1782d3a.pf_filter': IMMUTABLE,
    '/pagefind/fragment/en_1f0c2b9a.pf_index': REVALIDATE,
  }
  for (const [path, cache] of Object.entries(expected)) {
    const res = await get(path)
    assert.equal(res.status, 200, path)
    assert.equal(res.headers.get('cache-control'), cache, path)
    securityHeaders(res)
  }
  const missing = await get('/pagefind/fragment/en_deadbee.pf_fragment')
  assert.equal(missing.status, 404)
  assert.equal(missing.headers.get('cache-control'), 'no-store')
})

test('files without a hash or outside the hashed folders are not cached as immutable', async () => {
  const { get } = docs()
  assert.equal((await get('/shots/pages-work--list-light.webp')).headers.get('cache-control'), 'public, max-age=3600')
  assert.notEqual((await get('/assets/missing-B1x9QwErT.js')).headers.get('cache-control'), IMMUTABLE)
})

test('Accept: text/markdown serves the page as Markdown', async () => {
  const { get, seen } = docs()
  const home = await get('/', { accept: 'text/markdown' })
  assert.equal(home.status, 200)
  assert.equal(await home.text(), '# Introduction')
  assert.equal(home.headers.get('content-type'), 'text/markdown; charset=utf-8')
  assert.equal(home.headers.get('vary'), 'Accept')
  securityHeaders(home)
  assert.equal(seen.at(-1).path, '/index.md')

  const quickstart = await get('/get-started/quickstart', { accept: 'text/markdown, text/html;q=0.9' })
  assert.equal(await quickstart.text(), '# Quickstart')
  assert.equal(quickstart.headers.get('content-type'), 'text/markdown; charset=utf-8')
})

test('a folder page falls back to its index.md', async () => {
  const res = await docs().get('/learn', { accept: 'text/markdown' })
  assert.equal(await res.text(), '# Learn')
})

test('browsers that list text/html first still get HTML', async () => {
  const { get } = docs()
  for (const accept of ['text/html,application/xhtml+xml,*/*;q=0.8', 'text/html, text/markdown', 'text/markdown;q=0.5, text/html', '*/*', '']) {
    const res = await get('/get-started/quickstart', accept ? { accept } : {})
    assert.match(await res.text(), /<title>Quickstart/, accept)
    assert.equal(res.headers.get('vary'), 'Accept', accept)
  }
})

test('a Markdown request for a page without a .md file gets the HTML 404', async () => {
  const res = await docs().get('/no/such/page', { accept: 'text/markdown' })
  assert.equal(res.status, 404)
  assert.match(await res.text(), /Page not found/)
})

test('HEAD with Accept: text/markdown answers without a body', async () => {
  const { get, seen } = docs()
  const res = await get('/', { accept: 'text/markdown' }, 'HEAD')
  assert.equal(res.status, 200)
  assert.equal(res.headers.get('content-type'), 'text/markdown; charset=utf-8')
  assert.equal(seen.at(-1).method, 'HEAD')
})

test('a direct .md URL is served as Markdown', async () => {
  const res = await docs().get('/get-started/quickstart.md')
  assert.equal(await res.text(), '# Quickstart')
  assert.equal(res.headers.get('content-type'), 'text/markdown; charset=utf-8')
  assert.equal(res.headers.get('cache-control'), REVALIDATE)
})

test('wantsMarkdown reads the Accept order and q values', () => {
  assert.equal(wantsMarkdown('text/markdown'), true)
  assert.equal(wantsMarkdown('text/markdown, text/html'), true)
  assert.equal(wantsMarkdown('text/html;q=0.5, text/markdown'), true)
  assert.equal(wantsMarkdown('text/plain, text/markdown'), true)
  assert.equal(wantsMarkdown('text/html, text/markdown'), false)
  assert.equal(wantsMarkdown('text/markdown;q=0'), false)
  assert.equal(wantsMarkdown('*/*'), false)
  assert.equal(wantsMarkdown(null), false)
})

test('markdownPaths maps a page URL to its .md file', () => {
  assert.deepEqual(markdownPaths('/'), ['/index.md'])
  assert.deepEqual(markdownPaths('/quickstart'), ['/quickstart.md', '/quickstart/index.md'])
  assert.equal(isPage('/'), true)
  assert.equal(isPage('/get-started/quickstart'), true)
  assert.equal(isPage('/assets/docs-B1x9QwErT.js'), false)
  assert.equal(isPage('/llms.txt'), false)
})

test('a trailing slash redirects with 301 to the URL without it, keeping the query', async () => {
  const res = await docs().get('/get-started/quickstart/?ref=app')
  assert.equal(res.status, 301)
  assert.equal(res.headers.get('location'), 'https://docs.legan.app/get-started/quickstart?ref=app')
  assert.equal(canonicalPath('/'), '/')
  assert.equal(canonicalPath('/learn//tutorials///'), '/learn/tutorials')
  assert.equal(canonicalPath('//'), '/')
  assert.equal(canonicalPath('/learn'), '/learn')
})

test('/ is never redirected', async () => {
  assert.equal((await docs().get('/')).status, 200)
})

test('the redirects map sends renamed pages to their new URL with 301', async () => {
  assert.deepEqual(redirects, {})
  redirects['/old-page'] = '/get-started/quickstart'
  try {
    const res = await docs().get('/old-page/?from=mail')
    assert.equal(res.status, 301)
    assert.equal(res.headers.get('location'), 'https://docs.legan.app/old-page?from=mail')
    const next = await docs().get('/old-page?from=mail')
    assert.equal(next.status, 301)
    assert.equal(next.headers.get('location'), 'https://docs.legan.app/get-started/quickstart?from=mail')
    assert.equal((await docs().get('/toString')).status, 404)
  } finally {
    delete redirects['/old-page']
  }
})

test('/version.json is never cached', async () => {
  const res = await docs().get('/version.json')
  assert.deepEqual(await res.json(), { commit: 'abc' })
  assert.equal(res.headers.get('cache-control'), 'no-store')
})
