import { test, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { createHash, createHmac } from 'node:crypto'
import { readFileSync } from 'node:fs'
import worker from './index.js'
import { MAX_EMAIL_BYTES, TOO_LARGE_REPLY } from './email.js'

const SECRET = 'email-secret-0123456789-abcdefghijklmnop'
const RAW = readFileSync(new URL('./fixtures/new-request.eml', import.meta.url))
const env = { BACKEND_ORIGIN: 'https://api.example.test', CHANNELS_EMAIL_SECRET: SECRET, EDGE_SECRET: 'edge-0123456789-0123456789-abcdefgh' }

function message(raw, overrides = {}) {
  const rejected = []
  let reads = 0
  const bytes = new Uint8Array(raw)
  return {
    from: 'an@khachhang.vn',
    to: 'task+w-7kq2xz9mpabcdefg@in.legan.app',
    headers: new Headers({ subject: 'x' }),
    rawSize: bytes.byteLength,
    get raw() {
      reads++
      if (reads > 1) throw new Error('raw is single use')
      return new ReadableStream({
        start(controller) {
          for (let i = 0; i < bytes.length; i += 65536) controller.enqueue(bytes.slice(i, i + 65536))
          controller.close()
        },
      })
    },
    setReject: reason => rejected.push(reason),
    rejected,
    ...overrides,
  }
}

const realFetch = globalThis.fetch
let recorded
let answer
beforeEach(() => {
  recorded = []
  answer = () => new Response('{"ok":true}', { status: 202 })
  globalThis.fetch = async (target, init) => {
    recorded.push({ url: String(target), method: init.method, headers: Object.fromEntries(new Headers(init.headers)), body: Buffer.from(init.body) })
    return answer()
  }
})
afterEach(() => { globalThis.fetch = realFetch })

function backendAccepts(call) {
  const h = call.headers
  const bodyHash = createHash('sha256').update(call.body).digest('hex')
  const want = createHmac('sha256', SECRET)
    .update(`v1\n${h['x-legan-timestamp']}\n${h['x-legan-envelope-from']}\n${h['x-legan-envelope-to']}\n${h['x-legan-raw-size']}\n${bodyHash}`)
    .digest('hex')
  return h['x-legan-signature'] === `v1=${want}` && Math.abs(Date.now() / 1000 - Number(h['x-legan-timestamp'])) <= 300
}

test('a message is posted raw and signed to the backend with the edge secret', async () => {
  const m = message(RAW)
  await worker.email(m, env)
  assert.equal(recorded.length, 1)
  const [call] = recorded
  assert.equal(call.url, 'https://api.example.test/api/channels/email/inbound')
  assert.equal(call.method, 'POST')
  assert.deepEqual(Object.keys(call.headers).toSorted(), [
    'content-type', 'x-legan-edge', 'x-legan-envelope-from', 'x-legan-envelope-to', 'x-legan-raw-size', 'x-legan-signature', 'x-legan-timestamp',
  ])
  assert.equal(call.headers['content-type'], 'message/rfc822')
  assert.equal(call.headers['x-legan-edge'], env.EDGE_SECRET)
  assert.equal(call.headers['x-legan-envelope-from'], 'an@khachhang.vn')
  assert.equal(call.headers['x-legan-envelope-to'], 'task+w-7kq2xz9mpabcdefg@in.legan.app')
  assert.equal(call.headers['x-legan-raw-size'], String(RAW.byteLength))
  assert.deepEqual(call.body, RAW)
  assert.ok(backendAccepts(call))
  assert.deepEqual(m.rejected, [])
})

test('a repeat the backend already has (200) is accepted too', async () => {
  answer = () => new Response('{"ok":true,"duplicate":true}', { status: 200 })
  const m = message(RAW)
  await worker.email(m, env)
  assert.deepEqual(m.rejected, [])
})

test('a backend failure throws, so Cloudflare answers 4xx and the sender retries', async () => {
  for (const status of [401, 404, 500, 502, 503]) {
    answer = () => new Response('', { status })
    const m = message(RAW)
    await assert.rejects(worker.email(m, env), new RegExp(`backend answered ${status}`))
    assert.deepEqual(m.rejected, [])
  }
  answer = () => { throw new TypeError('fetch failed') }
  await assert.rejects(worker.email(message(RAW), env), /fetch failed/)
})

test('without BACKEND_ORIGIN or the secret it throws instead of dropping the message', async () => {
  await assert.rejects(worker.email(message(RAW), { ...env, BACKEND_ORIGIN: ' ' }), /not connected/)
  await assert.rejects(worker.email(message(RAW), { ...env, CHANNELS_EMAIL_SECRET: undefined }), /not connected/)
  assert.equal(recorded.length, 0)
})

test('a message over 20 MB sends only its header block, then is rejected with a reason the sender sees', async () => {
  const big = Buffer.concat([RAW, Buffer.alloc(MAX_EMAIL_BYTES, 65)])
  const m = message(big)
  await worker.email(m, env)
  const [call] = recorded
  const headerBlock = RAW.subarray(0, RAW.indexOf('\r\n\r\n') + 4)
  assert.deepEqual(call.body, headerBlock)
  assert.equal(call.headers['x-legan-raw-size'], String(big.byteLength))
  assert.ok(backendAccepts(call))
  assert.deepEqual(m.rejected, [TOO_LARGE_REPLY])
})

test('a stream longer than its declared size is still capped', async () => {
  const big = Buffer.concat([RAW, Buffer.alloc(MAX_EMAIL_BYTES, 65)])
  const m = message(big, { rawSize: 1000 })
  await worker.email(m, env)
  assert.ok(Number(recorded[0].headers['x-legan-raw-size']) > MAX_EMAIL_BYTES)
  assert.ok(recorded[0].body.byteLength < 4096)
  assert.deepEqual(m.rejected, [TOO_LARGE_REPLY])
})

test('a too-large message is not rejected when the backend could not record it', async () => {
  answer = () => new Response('', { status: 503 })
  const m = message(Buffer.concat([RAW, Buffer.alloc(MAX_EMAIL_BYTES, 65)]))
  await assert.rejects(worker.email(m, env), /503/)
  assert.deepEqual(m.rejected, [])
})

test('task email names the address its links use, once there is one', async () => {
  await worker.email(message(RAW), { ...env, TASK_ORIGIN: 'https://task.legan.app' })
  assert.equal(recorded[0].headers['x-legan-origin'], 'https://task.legan.app')
  assert.ok(backendAccepts(recorded[0]))
})
