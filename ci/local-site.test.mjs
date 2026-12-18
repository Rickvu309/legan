import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { gzipSync } from 'node:zlib'
import { startSite } from './local-site.mjs'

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
