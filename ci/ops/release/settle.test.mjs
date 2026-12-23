import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import test from 'node:test'
import { newestFiles, settleSite } from './settle.mjs'

const OLD = 'c6178af'.padEnd(40, '0')
const NEW = 'a55f410'.padEnd(40, '1')
const GROUP = '/assets/app/GroupHead-C8y1krQl.js'
const FILES = {
  '/assets/app/Kept-aaaaaaaa.js': '2026-12-17T08:00:00.000Z',
  [GROUP]: '2026-12-18T10:00:00.000Z',
  '/assets/app/Board-bbbbbbbb.js': '2026-12-18T10:00:00.000Z',
  '/assets/app/Shell-cccccccc.css': '2026-12-18T10:00:00.000Z',
}

async function fakeSite(t, { commitAt, fileAt = () => true }) {
  const state = { round: 0, files: [], sockets: new Set() }
  const server = createServer((req, res) => {
    state.sockets.add(req.socket)
    const path = new URL(req.url, 'http://site').pathname
    if (path === '/version.json') {
      state.round++
      const commit = commitAt(state.round)
      res.writeHead(200, { 'content-type': 'application/json' })
      return res.end(JSON.stringify(commit === NEW ? { commit, dirty: false, files: FILES } : { commit, dirty: false, files: { '/assets/app/Kept-aaaaaaaa.js': '2026-12-17T08:00:00.000Z' } }))
    }
    if (path === '/') {
      res.writeHead(200, { 'content-type': 'text/html' })
      return res.end('<!doctype html>')
    }
    state.files.push(path)
    if (FILES[path] && fileAt(state.round, path)) {
      res.writeHead(200, { 'content-type': 'text/javascript' })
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
  const pattern = ['old', 'old', 'old', 'new', 'old', 'new', 'new', 'old']
  const site = await fakeSite(t, {
    commitAt: round => (pattern[round - 1] ?? 'new') === 'new' ? NEW : OLD,
    fileAt: (round, path) => path !== GROUP || round >= 11,
  })
  const { now, pause } = clock()
  const out = collect()
  const result = await settleSite({ io: out.io, siteUrl: site.url, sha: NEW, waitMs: 600_000, answers: 12, gapMs: 5000, files: 6, now, pause })
  assert.equal(result.ok, true, out.lines.join('\n'))
  assert.equal(result.rounds, 22)
  assert.equal(result.firstNewMs, 15_000)
  assert.equal(result.elapsedMs, 105_000)
  assert.equal(result.oldAfterNew, 2)
  assert.deepEqual([...result.old], [['c6178af', 5]])
  assert.deepEqual([...result.missing], [[`${GROUP} 404`, 5]])
  assert.deepEqual(out.lines, [
    'ok      the site settled on a55f410 after 105s: 12 answers in a row over 55s, 3 new hashed files answered 200 each time; first new answer after 15s; saw 5 old answers (c6178af x5), 2 after the first new one, 5 missing file answers',
  ])
  assert.ok(site.state.files.includes(GROUP))
  assert.ok(!site.state.files.includes('/assets/app/Kept-aaaaaaaa.js'), 'files carried from older releases are not the sample')
})

test('every check opens a new connection, so one warm connection cannot stand for the whole edge', async t => {
  const site = await fakeSite(t, { commitAt: () => NEW })
  const { now, pause } = clock()
  const result = await settleSite({ io: collect().io, siteUrl: site.url, sha: NEW, waitMs: 60_000, answers: 3, gapMs: 1000, files: 1, now, pause })
  assert.equal(result.ok, true)
  assert.equal(result.rounds, 3)
  assert.equal(site.state.sockets.size, 9)
})

test('a site that keeps flapping never settles and the failure shows the mixed answers', async t => {
  const site = await fakeSite(t, {
    commitAt: round => (round % 4 === 0 ? OLD : NEW),
    fileAt: (round, path) => path !== GROUP || round % 3 !== 0,
  })
  const { now, pause } = clock()
  const out = collect()
  const result = await settleSite({ io: out.io, siteUrl: site.url, sha: NEW, waitMs: 60_000, answers: 5, gapMs: 5000, files: 6, now, pause })
  assert.equal(result.ok, false)
  assert.deepEqual(out.lines, [
    'failed  the site did not settle on a55f410 within 60s: longest run 2 of 5 answers',
    '  old answers     c6178af x3, 3 after the first new one at 0s',
    `  missing files   ${GROUP} 404 x3`,
  ])
})

test('a site that never answers the new commit says so', async t => {
  const site = await fakeSite(t, { commitAt: () => OLD })
  const { now, pause } = clock()
  const out = collect()
  const result = await settleSite({ io: out.io, siteUrl: site.url, sha: NEW, waitMs: 20_000, answers: 3, gapMs: 5000, files: 6, now, pause })
  assert.equal(result.ok, false)
  assert.deepEqual(out.lines.slice(1), ['  old answers     c6178af x4, never the new commit'])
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
    res.writeHead(req.url.startsWith('/landing') ? 404 : 200, { 'content-type': 'text/html' })
    res.end()
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => new Promise(resolve => server.close(resolve)))
  let at = 0
  const out = collect()
  const result = await settleSite({ io: out.io, siteUrl: `http://127.0.0.1:${server.address().port}`, name: 'the new address', task: true, sha: NEW, waitMs: 60_000, answers: 3, gapMs: 1000, files: 6, now: () => at, pause: async ms => { at += ms; ready = at >= 4000 } })
  assert.equal(result.ok, true, out.lines.join('\n'))
  assert.equal(result.rounds, 7)
  assert.ok(!asked.some(path => path.startsWith('/landing')))
})
