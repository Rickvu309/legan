import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, extname, join, normalize } from 'node:path'
import worker from '../worker/index.js'
import { KEEP_MS, PAGES, carry } from './carry.mjs'

const NOW = Date.parse('2026-12-22T06:00:00Z')
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.json': 'application/json' }

const folder = files => {
  const dist = mkdtempSync(join(tmpdir(), 'legan-docs-carry-'))
  for (const [path, body] of Object.entries(files)) {
    const file = join(dist, ...path.split('/').filter(Boolean))
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, body)
  }
  return dist
}

const live = dist => {
  const ASSETS = {
    async fetch(input) {
      const path = decodeURIComponent(new URL(input instanceof Request ? input.url : input).pathname)
      for (const candidate of path === '/' ? ['/index.html'] : [path, path + '.html']) {
        const file = join(dist, normalize(candidate))
        if (file.startsWith(dist) && existsSync(file) && extname(file)) return new Response(readFileSync(file), { headers: { 'content-type': types[extname(file)] || 'application/octet-stream' } })
      }
      return new Response(readFileSync(join(dist, '404.html')), { status: 404, headers: { 'content-type': types['.html'] } })
    },
  }
  return (input, init) => worker.fetch(new Request(input, init), { ASSETS })
}

const release = tag => ({
  '/index.html': `<!doctype html><link rel="stylesheet" href="/assets/docs-${tag}0000000.css"><script type="module" src="/assets/docs-${tag}1111111.js"></script>`,
  '/get-started/quickstart.html': `<!doctype html><script type="module" src="/assets/docs-${tag}1111111.js"></script>`,
  [`/assets/docs-${tag}0000000.css`]: `@font-face{src:url(/fonts/Inter-${tag}2222222.woff2)}`,
  [`/assets/docs-${tag}1111111.js`]: `import("./search-${tag}3333333.js")`,
  [`/assets/search-${tag}3333333.js`]: 'export {}',
  [`/fonts/Inter-${tag}2222222.woff2`]: 'font',
  '/404.html': '<!doctype html><title>Page not found</title>',
  '/_headers': `/*\n  x-release: ${tag}\n`,
  '/version.json': JSON.stringify({ commit: tag.repeat(40) }),
})

test('the docs carry reads the docs pages', () => {
  assert.ok(PAGES.includes('/'))
  assert.ok(PAGES.every(page => page === '/' || (page.startsWith('/') && !page.endsWith('/'))))
})

test('a deploy keeps the hashed files the live release still uses', async t => {
  const old = folder(release('a'))
  const next = folder(release('b'))
  t.after(() => [old, next].forEach(dir => rmSync(dir, { recursive: true, force: true })))
  const result = await carry({ from: 'https://docs.legan.app', dist: next, now: NOW, fetch: live(old) })
  for (const path of ['/assets/docs-a0000000.css', '/assets/docs-a1111111.js', '/assets/search-a3333333.js', '/fonts/Inter-a2222222.woff2']) {
    assert.ok(existsSync(join(next, path)), path)
    assert.ok(result.record[path], path)
  }
  assert.equal(result.files, 4)
  assert.equal(readFileSync(join(next, '_headers'), 'utf8'), '/*\n  x-release: b\n')
  assert.ok(!Object.keys(result.record).includes('/_headers'))
  const version = JSON.parse(readFileSync(join(next, 'version.json'), 'utf8'))
  assert.equal(version.commit, 'b'.repeat(40))
  assert.deepEqual(version.history, [{ commit: 'a'.repeat(40), replaced: new Date(NOW).toISOString() }])
})

const search = tag => ({
  '/pagefind/pagefind-entry.json': JSON.stringify({ version: '1.6.0', languages: { en: { hash: `en_${tag}a00000`, page_count: 2 } } }),
  '/pagefind/pagefind.js': `export const release = '${tag}'`,
  [`/pagefind/pagefind.en_${tag}a00000.pf_meta`]: `meta ${tag}`,
  [`/pagefind/index/en_${tag}b00000.pf_index`]: `index ${tag}`,
  [`/pagefind/fragment/en_${tag}c00000.pf_fragment`]: `fragment ${tag}`,
  [`/pagefind/filter/en_${tag}d00000.pf_filter`]: `filter ${tag}`,
  '/pagefind/fragment/en_0000000.pf_fragment': 'unchanged page',
})

const searchFiles = tag => Object.keys(search(tag)).filter(path => path.includes(`_${tag}`))

test('a deploy keeps the previous search index for a day, then lets it go', async t => {
  const dists = ['a', 'b', 'c'].map(tag => folder({ ...release(tag), ...search(tag) }))
  t.after(() => dists.forEach(dir => rmSync(dir, { recursive: true, force: true })))
  const [a, b, c] = dists
  await carry({ from: 'https://docs.legan.app', dist: a, now: NOW, fetch: async () => new Response('', { status: 404 }) })

  const kept = await carry({ from: 'https://docs.legan.app', dist: b, now: NOW + 60 * 60 * 1000, fetch: live(a) })
  for (const path of searchFiles('a')) {
    assert.equal(readFileSync(join(b, path), 'utf8'), search('a')[path], path)
    assert.equal(kept.record[path], new Date(NOW).toISOString(), path)
  }
  for (const path of searchFiles('b')) assert.ok(kept.record[path], path)
  assert.equal(readFileSync(join(b, '/pagefind/pagefind-entry.json'), 'utf8'), search('b')['/pagefind/pagefind-entry.json'])
  assert.equal(readFileSync(join(b, '/pagefind/pagefind.js'), 'utf8'), search('b')['/pagefind/pagefind.js'])
  assert.equal(kept.files, 4 + searchFiles('a').length)

  const later = await carry({ from: 'https://docs.legan.app', dist: c, now: NOW + KEEP_MS + 1000, fetch: live(b) })
  for (const path of searchFiles('a')) {
    assert.ok(!existsSync(join(c, path)), path)
    assert.equal(later.record[path], undefined, path)
  }
  for (const path of searchFiles('b')) assert.equal(readFileSync(join(c, path), 'utf8'), search('b')[path], path)
})
