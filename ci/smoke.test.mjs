import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { join } from 'node:path'
import test from 'node:test'
import { promisify } from 'node:util'
import { startSite } from './local-site.mjs'
import { smoke } from './smoke.mjs'

const SECRET = 'a'.repeat(64)
const VERSION = '0123456789abcdef0123456789abcdef01234567'

async function startBackend({ edgeSecret = SECRET, version = VERSION, accepts = origin => origin?.startsWith('http://127.0.0.1:') } = {}) {
  const server = createServer((req, res) => {
    const send = (status, body) => {
      res.writeHead(status, { 'content-type': 'application/json' })
      res.end(JSON.stringify(body))
    }
    const path = new URL(req.url, 'http://backend').pathname
    if (path === '/api/health') return send(200, { ok: true, version, db: 'ok' })
    if (edgeSecret && req.headers['x-legan-edge'] !== edgeSecret) return send(404, { error: { code: 'not_found', message: 'Nothing is here.' } })
    if (req.method === 'POST' && !accepts(req.headers.origin)) return send(403, { error: { code: 'origin_refused', message: 'No.' } })
    return send(404, { error: { code: 'not_found', message: 'Nothing is here.' } })
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return { origin: `http://127.0.0.1:${server.address().port}`, close: () => new Promise(resolve => server.close(resolve)) }
}

async function setup(t, { backend: backendOptions, site: siteOptions } = {}) {
  const backend = await startBackend(backendOptions)
  const site = await startSite({ backendOrigin: backend.origin, edgeSecret: SECRET, ...siteOptions })
  t.after(() => Promise.all([site.close(), backend.close()]))
  return { site: site.origin, backend: backend.origin }
}

const failures = results => Object.fromEntries(results.filter(r => !r.ok).map(r => [r.name, r.detail]))

test('a healthy deploy passes every check through the real Worker', async t => {
  const { site, backend } = await setup(t)
  const results = await smoke({ site, backend, version: VERSION })
  assert.deepEqual(results.map(r => [r.name, r.ok]), [
    ['landing', true], ['site health', true], ['site edge secret', true], ['site saves', true], ['site redirects', true], ['backend health', true], ['backend refuses', true],
  ])
})

test('each broken setup fails its own check with the reason', async t => {
  await t.test('another version answered', async t => {
    const { site } = await setup(t)
    assert.match(failures(await smoke({ site, version: 'f'.repeat(40) }))['site health'], /expected version f{40}, got 0123/)
  })
  await t.test('the Worker sends a different secret', async t => {
    const { site } = await setup(t, { site: { edgeSecret: 'b'.repeat(64) } })
    assert.deepEqual(Object.keys(failures(await smoke({ site }))), ['site edge secret', 'site saves'])
  })
  await t.test('the backend has no secret', async t => {
    const { site, backend } = await setup(t, { backend: { edgeSecret: '' } })
    assert.match(failures(await smoke({ site, backend }))['backend refuses'], /EDGE_SECRET is not set on the backend/)
  })
  await t.test('the Worker has no backend', async t => {
    const { site } = await setup(t, { site: { backendOrigin: '' } })
    assert.match(failures(await smoke({ site }))['site health'], /no BACKEND_ORIGIN/)
  })
  await t.test('nothing answers', async () => {
    const gone = await startBackend()
    await gone.close()
    const all = failures(await smoke({ site: gone.origin, timeout: 2000 }))
    assert.match(all['landing'], /did not answer: ECONNREFUSED/)
  })
})

test('--site-version checks the commit the Worker was built from', async t => {
  await t.test('the stamped commit passes', async t => {
    const { site } = await setup(t, { site: { stamp: { commit: VERSION, dirty: false } } })
    const results = await smoke({ site, siteVersion: VERSION })
    assert.deepEqual(results.map(r => [r.name, r.ok]), [['landing', true], ['site version', true], ['site health', true], ['site edge secret', true], ['site saves', true], ['site redirects', true]])
  })
  await t.test('another commit, a dirty build or no stamp fails with the reason', async t => {
    const other = await setup(t, { site: { stamp: { commit: 'f'.repeat(40), dirty: false } } })
    assert.match(failures(await smoke({ site: other.site, siteVersion: VERSION }))['site version'], /expected site commit 0123.*, got f{40}/)
    const dirty = await setup(t, { site: { stamp: { commit: VERSION, dirty: true } } })
    assert.match(failures(await smoke({ site: dirty.site, siteVersion: VERSION }))['site version'], /uncommitted changes/)
    const none = await setup(t)
    assert.match(failures(await smoke({ site: none.site, siteVersion: VERSION }))['site version'], /expected 200 with a commit .* got 404/)
  })
  await t.test('without the flag the stamp is not read', async t => {
    const { site } = await setup(t)
    assert.equal((await smoke({ site })).some(r => r.name === 'site version'), false)
  })
})

test('the command prints one line per check and exits 1 on a failure, 2 on bad arguments', async t => {
  const { site, backend } = await setup(t)
  const run = args => promisify(execFile)(process.execPath, [join(import.meta.dirname, 'smoke.mjs'), ...args]).then(r => ({ code: 0, ...r }), e => e)
  const ok = await run([site, '--backend', backend, '--version', VERSION])
  assert.equal(ok.code, 0)
  assert.match(ok.stdout, /All 7 checks passed\./)
  const stamped = await run([site, '--site-version', VERSION])
  assert.equal(stamped.code, 1)
  assert.match(stamped.stdout, /^fail {2}site version {6}expected 200 with a commit/m)
  const bad = await run([site, '--version', 'nope'])
  assert.equal(bad.code, 1)
  assert.match(bad.stdout, /^fail {2}site health {7}expected version nope/m)
  assert.match(bad.stdout, /1 of 5 checks failed\./)
  for (const args of [[], ['not a url'], [site, '--bogus'], [site, site]]) assert.equal((await run(args)).code, 2, args.join(' '))
})

test('a backend that refuses every change from the real site fails, although it also refuses a foreign one', async t => {
  const { site } = await setup(t, { backend: { accepts: () => false } })
  assert.deepEqual(Object.keys(failures(await smoke({ site }))), ['site saves'])
})

test('the daily limit ends the smoke check in one line, without asking again', async t => {
  let asked = 0
  const server = createServer((req, res) => {
    asked++
    res.writeHead(429, { 'content-type': 'text/plain' })
    res.end('error code: 1027')
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => new Promise(resolve => server.close(resolve)))
  const site = `http://127.0.0.1:${server.address().port}`
  const ended = await promisify(execFile)(process.execPath, [join(import.meta.dirname, 'smoke.mjs'), site]).then(r => ({ code: 0, ...r }), e => e)
  assert.equal(ended.code, 1)
  assert.match(ended.stdout, /^stopped 127\.0\.0\.1:\d+ answered 429 with Cloudflare's Error 1027: .*\nsent {4}1 request to public addresses: 127\.0\.0\.1:\d+ 1\n$/)
  assert.equal(asked, 1)
})
