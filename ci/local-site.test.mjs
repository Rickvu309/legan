import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { gzipSync } from 'node:zlib'
import { nodeHeaders } from '../site/scripts/node-headers.mjs'
import { serveWorker, startSite } from './local-site.mjs'

test('a gzip answer from the backend reaches the browser side readable through the local site', async () => {
  const answer = { records: Array.from({ length: 200 }, (_, i) => ({ id: i, title: `Record ${i}` })) }
  const backend = createServer((req, res) => {
    const zipped = /gzip/.test(req.headers['accept-encoding'] ?? '')
    res.writeHead(200, { 'content-type': 'application/json', ...(zipped ? { 'content-encoding': 'gzip', vary: 'accept-encoding' } : {}) })
    res.end(zipped ? gzipSync(JSON.stringify(answer)) : JSON.stringify(answer))
  })
  backend.listen(0, '127.0.0.1')
  await once(backend, 'listening')
  const site = await startSite({ backendOrigin: `http://127.0.0.1:${backend.address().port}` })
  try {
    const res = await fetch(`${site.origin}/api/sync/snapshot`, { headers: { 'accept-encoding': 'gzip, deflate, br' } })
    assert.equal(res.status, 200)
    assert.deepEqual(await res.json(), answer)
  } finally {
    await site.close()
    backend.close()
  }
})

test('every cookie of an answer arrives, as at a real edge, in both local servers', async () => {
  const cookies = ['a=1; Path=/', 'b=2; Domain=legan.localhost; Path=/', 'c=; Max-Age=0; Path=/']
  const answer = () => new Response('ok', { headers: [['x-one', '1'], ...cookies.map(cookie => ['set-cookie', cookie])] })
  const server = await serveWorker({}, { worker: { fetch: async () => answer() } })
  try {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/`)
    assert.deepEqual(res.headers.getSetCookie(), cookies)
    assert.equal(res.headers.get('x-one'), '1')
  } finally {
    server.close()
  }
  assert.deepEqual(nodeHeaders(answer())['set-cookie'], cookies)
  assert.equal('set-cookie' in nodeHeaders(new Response('ok')), false)
  assert.match(readFileSync(new URL('../site/scripts/check-browser.mjs', import.meta.url), 'utf8'), /res\.writeHead\(response\.status, nodeHeaders\(response\)\)/)
})
