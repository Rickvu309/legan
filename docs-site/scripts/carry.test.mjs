import { execFileSync } from 'node:child_process'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, extname, join, normalize } from 'node:path'
import worker from '../worker/index.js'
import { writeVersion } from './build.mjs'
import { KEEP_MS, carry, hashedFiles } from './carry.mjs'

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

const DOCS = 'https://docs.legan.app'
const newStore = () => mkdtempSync(join(tmpdir(), 'legan-docs-store-'))
const missing = async () => new Response('', { status: 404 })

function counting(fetch, answers = {}) {
  const asked = []
  return { asked, fetch: (input, init) => {
    const { pathname } = new URL(input)
    asked.push(pathname)
    return answers[pathname]?.() ?? fetch(input, init)
  } }
}

test('a deploy keeps the hashed files the live release still uses', async t => {
  const old = folder(release('a'))
  const next = folder(release('b'))
  const store = newStore()
  await carry({ from: DOCS, dist: old, store, now: NOW, fetch: missing })
  t.after(() => [old, next, store].forEach(dir => rmSync(dir, { recursive: true, force: true })))
  const site = counting(live(old))
  const result = await carry({ from: DOCS, dist: next, store, now: NOW, fetch: site.fetch })
  assert.deepEqual(site.asked, ['/version.json'], 'every file comes from this computer')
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

test('the build names its commit, and a deploy keeps it and moves the one before into the history', async t => {
  const old = folder(release('a'))
  const repo = folder({ '/page.txt': 'one' })
  const next = folder({})
  const store = newStore()
  t.after(() => [old, repo, next, store].forEach(dir => rmSync(dir, { recursive: true, force: true })))
  const git = (...args) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd: repo, encoding: 'utf8' }).trim()
  const written = () => JSON.parse(readFileSync(join(next, 'version.json'), 'utf8'))
  git('init', '--quiet')
  git('add', '.')
  git('commit', '--quiet', '--message', 'one')
  const commit = git('rev-parse', 'HEAD')

  writeFileSync(join(repo, 'new.txt'), 'not in git')
  writeVersion(next, repo)
  assert.deepEqual(written(), { commit, dirty: false })

  await carry({ from: DOCS, dist: old, store, now: NOW, fetch: missing })
  await carry({ from: DOCS, dist: next, store, now: NOW, fetch: live(old) })
  const { files, ...rest } = written()
  assert.ok(files['/assets/docs-a1111111.js'])
  assert.deepEqual(rest, { commit, dirty: false, history: [{ commit: 'a'.repeat(40), replaced: new Date(NOW).toISOString() }] })

  writeFileSync(join(repo, 'page.txt'), 'two')
  writeVersion(next, repo)
  assert.deepEqual(written(), { commit, dirty: true })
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
  const store = newStore()
  t.after(() => rmSync(store, { recursive: true, force: true }))
  await carry({ from: DOCS, store, dist: a, now: NOW, fetch: missing })

  const kept = await carry({ from: DOCS, store, dist: b, now: NOW + 60 * 60 * 1000, fetch: live(a) })
  for (const path of searchFiles('a')) {
    assert.equal(readFileSync(join(b, path), 'utf8'), search('a')[path], path)
    assert.equal(kept.record[path], new Date(NOW).toISOString(), path)
  }
  for (const path of searchFiles('b')) assert.ok(kept.record[path], path)
  assert.equal(readFileSync(join(b, '/pagefind/pagefind-entry.json'), 'utf8'), search('b')['/pagefind/pagefind-entry.json'])
  assert.equal(readFileSync(join(b, '/pagefind/pagefind.js'), 'utf8'), search('b')['/pagefind/pagefind.js'])
  assert.equal(kept.files, 4 + searchFiles('a').length)

  const later = await carry({ from: DOCS, store, dist: c, now: NOW + KEEP_MS + 1000, fetch: live(b) })
  for (const path of searchFiles('a')) {
    assert.ok(!existsSync(join(c, path)), path)
    assert.equal(later.record[path], undefined, path)
  }
  for (const path of searchFiles('b')) assert.equal(readFileSync(join(c, path), 'utf8'), search('b')[path], path)
})

test('a computer without a copy fetches each file once and says so', async t => {
  const [old, next] = ['a', 'b'].map(tag => folder({ ...release(tag), ...search(tag) }))
  const stores = [newStore(), newStore()]
  t.after(() => [old, next, ...stores].forEach(dir => rmSync(dir, { recursive: true, force: true })))
  await carry({ from: DOCS, dist: old, store: stores[0], now: NOW, fetch: missing })
  const site = counting(live(old))
  const said = []
  const own = hashedFiles(next)
  const { asked } = await carry({ from: DOCS, dist: next, store: stores[1], now: NOW, fetch: site.fetch, say: line => said.push(line) })
  assert.deepEqual([...site.asked].sort(), ['/version.json', ...hashedFiles(old).filter(path => !own.includes(path))].sort())
  assert.equal(asked, site.asked.length)
  assert.match(said[0], /8 fetched from https:\/\/docs\.legan\.app because this computer had no copy/)
})

test('an answer 429 or 5xx, or none, stops the carry at that request, so the upload after it never runs', async t => {
  const old = folder(release('a'))
  const store = newStore()
  t.after(() => [old, store].forEach(dir => rmSync(dir, { recursive: true, force: true })))
  await carry({ from: DOCS, dist: old, store, now: NOW, fetch: missing })
  const file = '/assets/docs-a0000000.css'
  for (const [answers, why, asked, from = newStore()] of [
    [{ '/version.json': () => new Response('error code: 1027', { status: 429 }) }, /\/version\.json answered 429, Cloudflare's Error 1027: the daily limit is used up$/, 1],
    [{ [file]: () => new Response('', { status: 503 }) }, /answered 503$/, 2],
    [{ [file]: () => { throw new TypeError('fetch failed') } }, /did not answer \(fetch failed\)$/, 2],
    [{ '/version.json': missing }, /\/version\.json answered 404, although a release from this computer is live$/, 1, store],
    [{ '/version.json': () => Response.json({ commit: 'a'.repeat(40) }) }, /\/version\.json names no files, although a release from this computer is live$/, 1, store],
    [{ '/version.json': () => Response.json(null) }, /\/version\.json names no files, although a release from this computer is live$/, 1, store],
  ]) {
    const next = folder(release('b'))
    const site = counting(live(old), answers)
    await assert.rejects(carry({ from: DOCS, dist: next, store: from, now: NOW, fetch: site.fetch }), error => why.test(error.message) && error.asked === asked)
    assert.equal(site.asked.length, asked)
    assert.equal(JSON.parse(readFileSync(join(next, 'version.json'), 'utf8')).files, undefined)
    rmSync(next, { recursive: true, force: true })
  }
})
