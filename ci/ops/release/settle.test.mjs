import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import test from 'node:test'
import { settleDocs } from './docs.mjs'
import { SETTLE, newestFiles, settleSite } from './settle.mjs'

const OLD = 'c6178af'.padEnd(40, '0')
const NEW = 'a55f410'.padEnd(40, '1')
const GROUP = '/assets/app/GroupHead-C8y1krQl.js'
const FILES = {
  '/assets/app/Kept-aaaaaaaa.js': '2026-12-17T08:00:00.000Z',
  [GROUP]: '2026-12-18T10:00:00.000Z',
  '/assets/app/Board-bbbbbbbb.js': '2026-12-18T10:00:00.000Z',
  '/assets/app/Shell-cccccccc.css': '2026-12-18T10:00:00.000Z',
}

async function fakeSite(t, { commitAt, fileAt = () => true, pageForFiles = false, dirtyAt = 0, wrongPageAt = () => false }) {
  const state = { round: 0, pages: [], files: [], sockets: new Set() }
  const server = createServer((req, res) => {
    state.sockets.add(req.socket)
    state.asked = (state.asked ?? 0) + 1
    const path = new URL(req.url, 'http://site').pathname
    if (path === '/version.json') {
      state.round++
      const commit = commitAt(state.round)
      res.writeHead(200, { 'content-type': 'application/json' })
      return res.end(JSON.stringify(commit === NEW ? { commit, dirty: state.round === dirtyAt, files: FILES } : { commit, dirty: false, files: { '/assets/app/Kept-aaaaaaaa.js': '2026-12-17T08:00:00.000Z' } }))
    }
    if (path === '/') {
      const type = req.headers.accept === 'text/markdown' ? 'text/markdown' : 'text/html'
      state.pages.push([state.round, type])
      res.writeHead(200, { 'content-type': wrongPageAt(state.round, type) ? 'text/plain' : type })
      return res.end(type === 'text/html' ? '<!doctype html>' : '# Guide')
    }
    state.files.push(path)
    if (FILES[path] && fileAt(state.files.length, path)) {
      res.writeHead(200, { 'content-type': pageForFiles ? 'text/html' : 'text/javascript' })
      return res.end('export {}')
    }
    res.writeHead(404)
    res.end()
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => new Promise(resolve => server.close(resolve)))
  return { url: `http://127.0.0.1:${server.address().port}`, state }
}

function clock() {
  let t = 0
  return { now: () => t, pause: async ms => { t += ms } }
}

function collect() {
  const lines = []
  return { lines, io: { out: line => lines.push(line) } }
}

test('the newest stamp in the files map names the new release, spread across it', () => {
  assert.deepEqual(newestFiles(FILES, 6), ['/assets/app/Board-bbbbbbbb.js', GROUP, '/assets/app/Shell-cccccccc.css'])
  assert.deepEqual(newestFiles(FILES, 2), ['/assets/app/Board-bbbbbbbb.js', GROUP])
  assert.deepEqual(newestFiles(undefined, 6), [])
  assert.deepEqual(newestFiles(FILES, 0), [])
})

test('one new answer is not enough: old, mixed, then new settles only after a full run, and counts what it saw', async t => {
  const pattern = ['old', 'old', 'new', 'old', 'new', 'new']
  const site = await fakeSite(t, {
    commitAt: round => (pattern[round - 1] ?? 'new') === 'new' ? NEW : OLD,
    fileAt: asked => asked !== 3,
  })
  const { now, pause } = clock()
  const out = collect()
  const result = await settleSite({ io: out.io, siteUrl: site.url, sha: NEW, waitMs: 600_000, answers: 6, gapMs: 5000, files: 6, now, pause })
  assert.equal(result.ok, true, out.lines.join('\n'))
  assert.equal(result.rounds, 15)
  assert.equal(result.firstNewMs, 15_000)
  assert.equal(result.oldAfterNew, 1)
  assert.deepEqual([...result.old], [['c6178af', 3]])
  assert.equal([...result.missing.values()].reduce((a, b) => a + b, 0), 1)
  assert.deepEqual(out.lines, [
    'ok      the site settled on a55f410 after 410s: 6 answers in a row over 200s, 3 of them from 3 new hashed files; first new answer after 15s; saw 3 old answers (c6178af x3), 1 after the first new one, 1 missing file answer',
  ])
  assert.ok(!site.state.files.includes('/assets/app/Kept-aaaaaaaa.js'), 'files carried from older releases are not the sample')
})

test('a healthy site settles in seven requests: one a round, the version and a new file in turn, and the page once', async t => {
  const site = await fakeSite(t, { commitAt: () => NEW })
  const { now, pause } = clock()
  const result = await settleSite({ io: collect().io, siteUrl: site.url, sha: NEW, waitMs: 600_000, now, pause })
  assert.equal(result.ok, true)
  assert.equal(site.state.asked, 7)
  assert.equal(site.state.round, 3)
  assert.equal(new Set(site.state.files).size, 3)
  assert.equal(result.elapsedMs, 115_000, 'the answers span about two minutes')
  assert.equal(site.state.sockets.size, 7, 'every request opens a new connection, so one warm connection cannot stand for the whole edge')
})

test('each address asks for other files, so together they see more of the release', async t => {
  const site = await fakeSite(t, { commitAt: () => NEW })
  for (const turn of [0, 1]) {
    const { now, pause } = clock()
    await settleSite({ io: collect().io, siteUrl: site.url, sha: NEW, waitMs: 600_000, answers: 2, turn, now, pause })
  }
  assert.equal(new Set(site.state.files).size, 2)
})

test('a file that answers with a page is missing, whatever its status', async t => {
  const site = await fakeSite(t, { commitAt: () => NEW, pageForFiles: true })
  const { now, pause } = clock()
  const out = collect()
  const result = await settleSite({ io: out.io, siteUrl: site.url, sha: NEW, waitMs: 20_000, answers: 3, gapMs: 5000, now, pause })
  assert.equal(result.ok, false)
  assert.match(out.lines[1], /missing files .* answered a page x/)
})

test('a site that keeps flapping never settles and the failure shows the mixed answers', async t => {
  const site = await fakeSite(t, { commitAt: round => (round % 2 === 0 ? OLD : NEW), fileAt: asked => asked % 3 !== 0 })
  const { now, pause } = clock()
  const out = collect()
  const result = await settleSite({ io: out.io, siteUrl: site.url, sha: NEW, waitMs: 600_000, answers: 5, gapMs: 5000, files: 6, now, pause })
  assert.equal(result.ok, false)
  assert.match(out.lines[0], /^failed {2}the site did not settle on a55f410 within 600s: longest run 2 of 5 answers$/)
  assert.match(out.lines[1], /^ {2}old answers {5}c6178af x\d, \d after the first new one at 0s$/)
  assert.match(out.lines[2], /^ {2}missing files {3}\/assets\/app\/\S+ 404 x\d/)
  assert.ok(site.state.asked <= 20, `${site.state.asked} requests in ten minutes`)
})

test('a site that never answers the new commit says so', async t => {
  const site = await fakeSite(t, { commitAt: () => OLD })
  const { now, pause } = clock()
  const out = collect()
  const result = await settleSite({ io: out.io, siteUrl: site.url, sha: NEW, waitMs: 20_000, answers: 3, gapMs: 5000, files: 6, now, pause })
  assert.equal(result.ok, false)
  assert.deepEqual(out.lines.slice(1), ['  old answers     c6178af x3, never the new commit'])
  assert.deepEqual(site.state.files, [])
})

test('a second address opens at its own /login, and landing files, which it does not serve, are not its sample', async t => {
  let ready = false
  const asked = []
  const server = createServer((req, res) => {
    asked.push(req.url)
    if (!ready) return req.socket.destroy()
    if (req.url === '/version.json') {
      res.writeHead(200, { 'content-type': 'application/json' })
      return res.end(JSON.stringify({ commit: NEW, dirty: false, files: { ...FILES, '/landing.dddddddd.js': FILES[GROUP] } }))
    }
    if (req.url === '/') {
      res.writeHead(302, { location: '/login' })
      return res.end()
    }
    res.writeHead(req.url.startsWith('/landing') ? 404 : 200, { 'content-type': req.url.startsWith('/assets') ? 'text/javascript' : 'text/html' })
    res.end()
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => new Promise(resolve => server.close(resolve)))
  let at = 0
  const out = collect()
  const result = await settleSite({ io: out.io, siteUrl: `http://127.0.0.1:${server.address().port}`, name: 'the new address', app: true, sha: NEW, waitMs: 60_000, answers: 3, gapMs: 1000, files: 6, now: () => at, pause: async ms => { at += ms; ready = at >= 4000 } })
  assert.equal(result.ok, true, out.lines.join('\n'))
  assert.equal(result.rounds, 6)
  assert.ok(!asked.some(path => path.startsWith('/landing')))
})

for (const stale of ['version', 'dirty', 'text/html', 'text/markdown']) test(`docs restart the count when the second round fails (${stale})`, async t => {
  const { url, state } = await fakeSite(t, {
    commitAt: round => round === 2 && stale === 'version' ? OLD : NEW,
    dirtyAt: stale === 'dirty' ? 2 : 0,
    wrongPageAt: (round, type) => round === 2 && stale === type,
  })
  const time = clock()
  assert.ok(await settleDocs({ site: url, sha: NEW, io: collect().io, ...time }))
  assert.equal(state.round, 2 + SETTLE.answers)
  assert.equal(time.now(), (state.round - 1) * SETTLE.gapSeconds * 1000)
  for (const type of ['text/html', 'text/markdown']) {
    const rounds = state.pages.filter(([, page]) => page === type).map(([round]) => round)
    assert.deepEqual(rounds.slice(-SETTLE.answers), Array.from({ length: SETTLE.answers }, (_, i) => i + 3))
  }
})

test('docs that keep alternating between the new and old commit stop within two minutes', async t => {
  const { url } = await fakeSite(t, { commitAt: round => round % 2 ? NEW : OLD })
  const time = clock()
  assert.equal(await settleDocs({ site: url, sha: NEW, io: collect().io, ...time }), false)
  assert.ok(time.now() < 120_000 && time.now() + SETTLE.gapSeconds * 1000 >= 120_000)
})
