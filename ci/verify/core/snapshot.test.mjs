import { test } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { serverSnapshot } from './snapshot.mjs'
import { cookieHeader } from './session.mjs'

const SECRET = `fake-session-${process.pid}-snapshot`

const listen = async handler => {
  const seen = []
  const server = createServer((req, res) => {
    seen.push({ path: req.url, cookie: req.headers.cookie ?? null })
    handler(req, res)
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return { origin: `http://127.0.0.1:${server.address().port}`, seen, close: () => new Promise(done => server.close(done)) }
}

test('the snapshot is read from the site origin with the session, its tag and live records only', async t => {
  const site = await listen((req, res) => res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ records: [
    { collection: 'issues', id: 'a', rev: 2, deleted: false, data: { title: 'Kept' }, extra: 1 },
    { collection: 'issues', id: 'b', rev: 3, deleted: true, data: { title: 'Gone' } },
  ] })))
  t.after(site.close)
  const rows = await serverSnapshot(`${site.origin}/s/workbench?x=1`, SECRET)
  assert.deepEqual(rows, [{ collection: 'issues', id: 'a', rev: 2, data: { title: 'Kept' } }])
  assert.deepEqual(site.seen, [{ path: '/api/sync/snapshot', cookie: cookieHeader(SECRET) }])
})

test('a redirect to another origin is not followed and the cookie never reaches it', async t => {
  const elsewhere = await listen((req, res) => res.writeHead(200, { 'content-type': 'application/json' }).end('{"records":[]}'))
  const site = await listen((req, res) => res.writeHead(302, { location: `${elsewhere.origin}/api/sync/snapshot` }).end())
  t.after(site.close)
  t.after(elsewhere.close)
  assert.deepEqual(await serverSnapshot(site.origin, SECRET), { status: 302 })
  assert.equal(site.seen.length, 1)
  assert.deepEqual(elsewhere.seen, [])
})

test('with no session it sends no cookie and returns the refusal status', async t => {
  const site = await listen((req, res) => res.writeHead(401, { 'content-type': 'application/json' }).end('{"error":{"code":"unauthenticated"}}'))
  t.after(site.close)
  assert.deepEqual(await serverSnapshot(site.origin, null), { status: 401 })
  assert.deepEqual(site.seen, [{ path: '/api/sync/snapshot', cookie: null }])
})
