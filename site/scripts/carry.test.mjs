import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, extname, join, normalize } from 'node:path'
import worker from '../worker/index.js'
import { KEEP_MS, carry, hashedFiles, keepBuild, lastKept } from './carry.mjs'

const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json' }
const NOW = Date.parse('2026-12-18T06:00:00Z')

const throughWorker = dist => {
  const ASSETS = {
    async fetch(input) {
      const path = decodeURIComponent(new URL(input instanceof Request ? input.url : input).pathname)
      for (const candidate of path.endsWith('/') ? [path + 'index.html'] : [path, path + '.html']) {
        const file = join(dist, normalize(candidate))
        if (file.startsWith(dist) && existsSync(file) && extname(file)) return new Response(readFileSync(file), { headers: { 'content-type': types[extname(file)] || 'application/octet-stream' } })
      }
      return new Response(readFileSync(join(dist, '404.html')), { status: 404, headers: { 'content-type': types['.html'] } })
    },
  }
  return input => worker.fetch(new Request(input), { ASSETS, BACKEND_ORIGIN: '' })
}

const folder = files => {
  const dist = mkdtempSync(join(tmpdir(), 'legan-carry-'))
  for (const [path, body] of Object.entries(files)) {
    const file = join(dist, ...path.split('/').filter(Boolean))
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, body)
  }
  return dist
}

const release = (tag, extra = {}) => ({
  '/index.html': `<!doctype html><link rel="stylesheet" href="/landing-${tag}0000000.css"><script type="module" src="/landing.${tag}1111111.js"></script>`,
  [`/landing-${tag}0000000.css`]: `body{background:url(/canopy.${tag}222222222.webp)}`,
  [`/landing.${tag}1111111.js`]: `import("./documentWord.${tag}3333333.js")`,
  [`/documentWord.${tag}3333333.js`]: 'export {}',
  [`/canopy.${tag}222222222.webp`]: 'img',
  '/404.html': '<!doctype html><title>Not found</title>',
  '/assets/app/index.html': `<!doctype html><script src="/assets/app/recover.js"></script><script type="module" src="/assets/app/index-${tag}4444444.js"></script>`,
  '/assets/app/login.html': `<!doctype html><script src="/assets/app/recover.js"></script><script type="module" src="/assets/app/login-${tag}5555555.js"></script>`,
  '/assets/app/recover.js': 'recover',
  [`/assets/app/index-${tag}4444444.js`]: `import"./live-${tag}6666666.js";import("./Styleguide-${tag}7777777.js")`,
  [`/assets/app/login-${tag}5555555.js`]: `import"./live-${tag}6666666.js"`,
  [`/assets/app/live-${tag}6666666.js`]: 'export const live = 1',
  [`/assets/app/Styleguide-${tag}7777777.js`]: 'export {}',
  '/version.json': JSON.stringify({ commit: tag.repeat(40), dirty: false }),
  ...extra,
})

const LIVE = 'https://legan.app'
const newStore = () => mkdtempSync(join(tmpdir(), 'legan-carry-store-'))
const versionIn = dist => JSON.parse(readFileSync(join(dist, 'version.json'), 'utf8'))
const fromA = path => /[.-]a\d{7,}\.\w+$/.test(path)

function serving(dist, answers = {}) {
  const serve = throughWorker(dist)
  const asked = []
  return { asked, fetch: (input, init) => {
    const { pathname } = new URL(input)
    asked.push(pathname)
    return answers[pathname]?.() ?? answers['*']?.(pathname) ?? serve(input, init)
  } }
}

async function publish({ tag, store, live = folder({ '/404.html': '' }), now = NOW, extra }) {
  const dist = folder(release(tag, extra))
  const site = serving(live)
  const result = await carry({ from: LIVE, dist, store, now, fetch: site.fetch })
  return { ...result, dist, asked: site.asked }
}

test('a release carries every hashed file of the live one from this computer, and asks the site only for its version', async () => {
  const store = newStore()
  const first = await publish({ tag: 'a', store })
  const next = await publish({ tag: 'b', store, live: first.dist, extra: { '/assets/app/live-a6666666.js': 'built here' } })
  assert.deepEqual(next.asked, ['/version.json'])
  assert.deepEqual(hashedFiles(next.dist).filter(fromA), hashedFiles(first.dist))
  assert.equal(next.files, 7)
  assert.equal(readFileSync(join(next.dist, 'assets/app/live-a6666666.js'), 'utf8'), 'built here')
  assert.equal(readFileSync(join(next.dist, 'assets/app/index.html'), 'utf8'), release('b')['/assets/app/index.html'])
  const { files, commit } = versionIn(next.dist)
  assert.equal(commit, 'b'.repeat(40))
  assert.deepEqual(Object.keys(files).sort(), hashedFiles(next.dist))
})

test('a computer without a copy fetches each file once, says so, and the next release needs none of that', async () => {
  const first = await publish({ tag: 'a', store: newStore() })
  const store = newStore()
  const site = serving(first.dist)
  const said = []
  const dist = folder(release('b'))
  await carry({ from: LIVE, dist, store, now: NOW, fetch: site.fetch, say: line => said.push(line) })
  assert.deepEqual([...site.asked].sort(), ['/version.json', ...hashedFiles(first.dist)].sort())
  assert.match(said[0], /^Carried 8 files \(\d+ KB\) from aaaaaaa, 8 fetched from https:\/\/legan\.app because this computer had no copy; 16 hashed files in this release$/)
  assert.deepEqual((await publish({ tag: 'c', store, live: dist })).asked, ['/version.json'])
})

test('a build still in the checkout is kept, so its files are not fetched', async () => {
  const first = await publish({ tag: 'a', store: newStore() })
  const store = newStore()
  keepBuild({ dist: first.dist, store })
  keepBuild({ dist: join(store, 'nothing-here'), store })
  assert.deepEqual((await publish({ tag: 'b', store, live: first.dist })).asked, ['/version.json'])
})

test('an answer 429 or 5xx, or none, stops the carry at that request and leaves the build without a version record', async () => {
  const first = await publish({ tag: 'a', store: newStore() })
  const [file] = hashedFiles(first.dist)
  const limit = () => new Response('error code: 1027', { status: 429 })
  for (const [answers, why, asked] of [
    [{ '/version.json': limit }, /\/version\.json answered 429, Cloudflare's Error 1027: the daily limit is used up$/, 1],
    [{ [file]: limit }, /answered 429, Cloudflare's Error 1027/, 2],
    [{ [file]: () => new Response('slow down', { status: 429 }) }, /answered 429$/, 2],
    [{ [file]: () => new Response('', { status: 503 }) }, /answered 503$/, 2],
    [{ [file]: () => { throw new TypeError('fetch failed') } }, /did not answer \(fetch failed\)$/, 2],
    [{ '/version.json': () => new Response('<html>') }, /\/version\.json is not JSON$/, 1],
  ]) {
    const dist = folder(release('b'))
    const site = serving(first.dist, answers)
    await assert.rejects(carry({ from: LIVE, dist, store: newStore(), now: NOW, fetch: site.fetch }), error => why.test(error.message) && error.asked === asked)
    assert.equal(site.asked.length, asked)
    assert.equal(versionIn(dist).files, undefined)
  }
})

test('a missing version stops the carry once this computer has published a release, and is a first release before that', async () => {
  const store = newStore()
  await publish({ tag: 'a', store })
  await assert.rejects(publish({ tag: 'b', store }), /\/version\.json answered 404, although a release from this computer is live$/)
})

test('a live version that names no files stops the carry once this computer has published a release, and carries nothing before that', async () => {
  const store = newStore()
  const live = folder(release('a'))
  assert.equal((await publish({ tag: 'b', store, live })).files, 0)
  const dist = folder(release('c'))
  const site = serving(live)
  await assert.rejects(carry({ from: LIVE, dist, store, now: NOW, fetch: site.fetch }), /\/version\.json names no files, although a release from this computer is live$/)
  assert.deepEqual(site.asked, ['/version.json'])
  assert.equal(versionIn(dist).files, undefined)
})

test('files the live release only carried stay for a day, its own stay whatever their age, and the copies follow', async () => {
  const store = newStore()
  const a = await publish({ tag: 'a', store })
  const b = await publish({ tag: 'b', store, live: a.dist, now: NOW + KEEP_MS - 60_000 })
  assert.equal(hashedFiles(b.dist).filter(fromA).length, 8)
  const c = await publish({ tag: 'c', store, live: b.dist, now: NOW + KEEP_MS + 60_000 })
  assert.equal(hashedFiles(c.dist).filter(fromA).length, 0)
  assert.ok(existsSync(join(c.dist, 'assets/app/live-b6666666.js')))
  assert.equal(versionIn(c.dist).files['/assets/app/live-b6666666.js'], new Date(NOW + KEEP_MS - 60_000).toISOString())
  assert.ok(!existsSync(join(store, 'files/assets/app/live-a6666666.js')), 'a copy no release serves is forgotten')
  const d = await publish({ tag: 'd', store, live: c.dist, now: NOW + 9 * KEEP_MS })
  assert.ok(existsSync(join(d.dist, 'assets/app/live-c6666666.js')), 'the files of the live release stay after a quiet week')
  assert.equal(d.asked.length, 1)
})

test('a file the live release lists and no longer has is left out and said', async () => {
  const first = await publish({ tag: 'a', store: newStore() })
  const site = serving(first.dist, { '/assets/app/live-a6666666.js': () => new Response('gone', { status: 404 }) })
  const said = []
  const dist = folder(release('b'))
  await carry({ from: LIVE, dist, store: newStore(), now: NOW, fetch: site.fetch, say: line => said.push(line) })
  assert.match(said[0], /1 the live release no longer has/)
  assert.equal(versionIn(dist).files['/assets/app/live-a6666666.js'], undefined)
})

test('a rollback can take the newest copy when the live release cannot be read, without asking the site', async () => {
  const store = newStore()
  assert.equal(lastKept(store), null)
  const a = await publish({ tag: 'a', store })
  const dist = folder(release('b'))
  const site = serving(a.dist)
  const { files, history } = await carry({ from: LIVE, dist, store, now: NOW, live: lastKept(store), fetch: site.fetch })
  assert.deepEqual(site.asked, [])
  assert.equal(files, 8)
  assert.equal(history[0].commit, 'a'.repeat(40))
})

test('each release records the commits that served before it, newest first, so a rollback can name the previous one', async () => {
  const earlier = { commit: 'c'.repeat(40), replaced: '2026-12-17T09:00:00.000Z' }
  const live = folder(release('a', { '/version.json': JSON.stringify({ commit: 'a'.repeat(40), history: [earlier, { bogus: 1 }] }) }))
  const next = folder(release('b'))
  const { history } = await carry({ from: LIVE, store: newStore(), dist: next, now: NOW, fetch: throughWorker(live) })
  const written = JSON.parse(readFileSync(join(next, 'version.json'), 'utf8')).history
  assert.deepEqual(written, [{ commit: 'a'.repeat(40), replaced: new Date(NOW).toISOString() }, earlier])
  assert.deepEqual(history, written)
  const same = folder({ ...release('b'), '/version.json': JSON.stringify({ commit: 'a'.repeat(40), dirty: false }) })
  assert.deepEqual((await carry({ from: LIVE, store: newStore(), dist: same, now: NOW, fetch: throughWorker(live) })).history, [earlier])
  const long = folder(release('a', { '/version.json': JSON.stringify({ commit: 'a'.repeat(40), history: Array.from({ length: 30 }, () => earlier) }) }))
  assert.equal((await carry({ from: LIVE, store: newStore(), dist: folder(release('b')), now: NOW, fetch: throughWorker(long) })).history.length, 20)
})

