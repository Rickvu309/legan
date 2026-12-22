import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import worker, { MAX_BYTES, ROUTE, bearer, roleOf, sameBytes } from './worker.mjs'

const TOKENS = { MAIN_RW_TOKEN: 'main-secret-token', PR_RW_TOKEN: 'pr-secret-token', LOCAL_RO_TOKEN: 'ro-secret-token' }
const HASH = '12345678901234567890'

function bucket() {
  const objects = new Map()
  const calls = []
  return {
    objects,
    calls,
    async get(key) {
      calls.push(['get', key])
      const bytes = objects.get(key)?.bytes
      return bytes ? { size: bytes.length, body: new Response(bytes).body } : null
    },
    async head(key) {
      calls.push(['head', key])
      return objects.has(key) ? { size: objects.get(key).bytes.length } : null
    },
    async put(key, body, options) {
      calls.push(['put', key])
      objects.set(key, { bytes: new Uint8Array(await new Response(body).arrayBuffer()), options })
    },
  }
}

const setup = (env = TOKENS) => {
  const cache = bucket()
  return { cache, env: { ...env, CACHE: cache } }
}

const call = (env, { method = 'GET', path = `/v1/cache/${HASH}`, token, body, headers = {} } = {}) => {
  const auth = token === undefined ? {} : { authorization: `Bearer ${token}` }
  const sized = body === undefined ? {} : { 'content-length': String(body.length) }
  return worker.fetch(new Request(`https://nx-cache.legan.app${path}`, { method, body, headers: { ...auth, ...sized, ...headers } }), env)
}

const bytes = text => new TextEncoder().encode(text)
const seed = (cache, key, text) => cache.objects.set(key, { bytes: bytes(text) })

test('a request without a known token is refused with 401, whatever its form', async () => {
  const { env, cache } = setup()
  assert.equal((await call(env)).status, 401)
  for (const authorization of ['', 'Bearer', 'Bearer ', 'bearer main-secret-token', 'Basic main-secret-token', 'Bearer main-secret-token extra', 'Bearer wrong', `Bearer ${TOKENS.MAIN_RW_TOKEN}x`, TOKENS.MAIN_RW_TOKEN]) {
    const res = await call(env, { headers: { authorization } })
    assert.equal(res.status, 401, authorization)
    assert.equal(res.headers.get('content-type'), 'text/plain')
    assert.equal(res.headers.get('www-authenticate'), 'Bearer')
  }
  assert.equal((await call(env, { method: 'PUT', token: 'wrong', body: bytes('x') })).status, 401)
  assert.deepEqual(cache.calls, [], 'a refused request never touches the bucket')
})

test('a token that is not configured matches nothing, so an empty secret never opens the cache', async () => {
  const { env } = setup({ MAIN_RW_TOKEN: '', PR_RW_TOKEN: undefined, LOCAL_RO_TOKEN: 'ro-secret-token' })
  assert.equal((await call(env, { headers: { authorization: 'Bearer ' } })).status, 401)
  assert.equal((await call(env, { token: 'undefined' })).status, 401)
  assert.equal((await call(env, { token: 'ro-secret-token' })).status, 404)
  assert.equal(await roleOf('Bearer x', {}), null)
})

test('two roles sharing one token grant neither, so a misconfigured secret fails closed', async () => {
  const { env } = setup({ MAIN_RW_TOKEN: 'same', PR_RW_TOKEN: 'same', LOCAL_RO_TOKEN: 'ro' })
  assert.equal((await call(env, { token: 'same' })).status, 401)
  assert.equal(await roleOf('Bearer ro', env), 'ro')
})

test('tokens compare as equal-length SHA-256 digests, byte by byte', () => {
  assert.equal(sameBytes(new Uint8Array([1, 2, 3]), new Uint8Array([1, 2, 3])), true)
  assert.equal(sameBytes(new Uint8Array([1, 2, 3]), new Uint8Array([1, 2, 4])), false)
  assert.equal(sameBytes(new Uint8Array([1, 2]), new Uint8Array([1, 2, 3])), false)
  assert.equal(bearer('Bearer abc'), 'abc')
  assert.equal(bearer('Bearer a b'), null)
  assert.equal(bearer(null), null)
})

test('any other path is 404, before the token is even read', async () => {
  const { env, cache } = setup()
  for (const path of ['/', '/v1/cache', '/v1/cache/', '/v2/cache/1', `/v1/cache/${HASH}/x`, `/v1/cache/${'a'.repeat(129)}`, '/v1/cache/a%2fb', '/v1/cache/a%2Fb', '/v1/cache/..', '/v1/cache/%2e%2e', '/v1/cache/.hidden', '/v1/cache/a b', '/v1/cache/main%2F1']) {
    const res = await call(env, { path, token: TOKENS.MAIN_RW_TOKEN })
    assert.equal(res.status, 404, path)
  }
  assert.equal((await call(env, { path: '/v1/cache/a' })).status, 401)
  assert.equal((await call(env, { path: `/v1/cache/${'a'.repeat(128)}`, token: TOKENS.MAIN_RW_TOKEN })).status, 404)
  assert.ok(ROUTE.test(`/v1/cache/${'a'.repeat(128)}`))
  assert.ok(!ROUTE.test(`/v1/cache/${'a'.repeat(129)}`))
  assert.deepEqual(cache.calls.filter(([, key]) => key !== 'main/' + 'a'.repeat(128)), [])
})

test('only GET and PUT are served: any other method is 405 and names the two', async () => {
  const { env, cache } = setup()
  for (const method of ['DELETE', 'POST', 'PATCH', 'HEAD', 'OPTIONS']) {
    const res = await call(env, { method, token: TOKENS.MAIN_RW_TOKEN })
    assert.equal(res.status, 405, method)
    assert.equal(res.headers.get('allow'), 'GET, PUT')
  }
  assert.deepEqual(cache.calls, [])
})

test('the main token reads and writes main/ only: a miss, a store with exactly 200, a 409 on the same hash, a byte-exact hit', async () => {
  const { env, cache } = setup()
  const token = TOKENS.MAIN_RW_TOKEN
  assert.equal((await call(env, { token })).status, 404)
  const stored = await call(env, { method: 'PUT', token, body: bytes('tar bytes') })
  assert.equal(stored.status, 200)
  assert.deepEqual([...cache.objects.keys()], [`main/${HASH}`])
  assert.equal(cache.objects.get(`main/${HASH}`).options.httpMetadata.contentType, 'application/octet-stream')
  const again = await call(env, { method: 'PUT', token, body: bytes('other bytes') })
  assert.equal(again.status, 409)
  assert.equal(new TextDecoder().decode(cache.objects.get(`main/${HASH}`).bytes), 'tar bytes', 'an entry never changes once stored')
  const hit = await call(env, { token })
  assert.equal(hit.status, 200)
  assert.equal(hit.headers.get('content-type'), 'application/octet-stream')
  assert.equal(hit.headers.get('content-length'), '9')
  assert.equal(await hit.text(), 'tar bytes')
})

test('the main token never reads or is blocked by pr/, so a PR can never poison main', async () => {
  const { env, cache } = setup()
  const token = TOKENS.MAIN_RW_TOKEN
  seed(cache, `pr/${HASH}`, 'from a pr')
  assert.equal((await call(env, { token })).status, 404)
  assert.equal((await call(env, { method: 'PUT', token, body: bytes('from main') })).status, 200)
  assert.equal(await (await call(env, { token })).text(), 'from main')
  assert.ok(!cache.calls.some(([op, key]) => op === 'get' && key.startsWith('pr/')), 'main never reads pr/')
})

test('the pr token reads main/ first, then pr/, and writes pr/ only', async () => {
  const { env, cache } = setup()
  const token = TOKENS.PR_RW_TOKEN
  assert.equal((await call(env, { token })).status, 404)
  assert.equal((await call(env, { method: 'PUT', token, body: bytes('from a pr') })).status, 200)
  assert.deepEqual([...cache.objects.keys()], [`pr/${HASH}`])
  const fromPr = await call(env, { token })
  assert.equal(fromPr.status, 200)
  assert.equal(fromPr.headers.get('content-type'), 'application/octet-stream')
  assert.equal(await fromPr.text(), 'from a pr')
  seed(cache, `main/${HASH}`, 'from main')
  assert.equal(await (await call(env, { token })).text(), 'from main', 'main/ wins when both hold the hash')
  assert.equal((await call(env, { token: TOKENS.MAIN_RW_TOKEN })).status, 200)
})

test('the pr token gets 409 when the hash is in pr/ or already in main/', async () => {
  const { env, cache } = setup()
  const token = TOKENS.PR_RW_TOKEN
  assert.equal((await call(env, { method: 'PUT', token, body: bytes('one') })).status, 200)
  assert.equal((await call(env, { method: 'PUT', token, body: bytes('two') })).status, 409)
  seed(cache, 'main/other', 'from main')
  assert.equal((await call(env, { method: 'PUT', path: '/v1/cache/other', token, body: bytes('pr') })).status, 409)
  assert.equal(cache.objects.has('pr/other'), false)
})

test('the read-only token reads main/, never pr/, and every upload is 403, which Nx skips without failing the task', async () => {
  const { env, cache } = setup()
  const token = TOKENS.LOCAL_RO_TOKEN
  seed(cache, `pr/${HASH}`, 'from a pr')
  assert.equal((await call(env, { token })).status, 404)
  seed(cache, `main/${HASH}`, 'from main')
  const hit = await call(env, { token })
  assert.equal(hit.status, 200)
  assert.equal(await hit.text(), 'from main')
  assert.equal((await call(env, { method: 'PUT', path: '/v1/cache/new', token, body: bytes('x') })).status, 403)
  assert.equal(cache.objects.has('main/new'), false)
  assert.equal(cache.objects.has('pr/new'), false)
})

test('an upload needs a body and a stated length, and one over 100 MiB is 403 so Nx skips it instead of failing the task', async () => {
  const { env, cache } = setup()
  const token = TOKENS.MAIN_RW_TOKEN
  assert.equal((await call(env, { method: 'PUT', token })).status, 400)
  assert.equal((await call(env, { method: 'PUT', token, body: new Uint8Array(0) })).status, 400)
  assert.equal((await call(env, { method: 'PUT', token, body: bytes('x'), headers: { 'content-length': String(MAX_BYTES + 1) } })).status, 403)
  assert.equal((await call(env, { method: 'PUT', token, body: bytes('abc'), headers: { 'content-length': '10' } })).status, 400)
  assert.equal(MAX_BYTES, 104_857_600)
  assert.deepEqual([...cache.objects.keys()], [])
  assert.ok(!cache.calls.some(([op]) => op === 'put'))
})

test('no response echoes the token, and the worker never logs', async () => {
  const { env } = setup()
  const logged = []
  const saved = { log: console.log, error: console.error, warn: console.warn, info: console.info }
  for (const name of Object.keys(saved)) console[name] = (...args) => logged.push(args)
  try {
    for (const token of [TOKENS.MAIN_RW_TOKEN, 'wrong-token']) {
      for (const method of ['GET', 'PUT', 'DELETE']) {
        const res = await call(env, { method, token, body: method === 'PUT' ? bytes('x') : undefined, path: `/v1/cache/${method}${token.length}` })
        const headers = JSON.stringify([...res.headers])
        const body = await res.text()
        assert.ok(!body.includes(token) && !headers.includes(token), `${method} ${res.status}`)
      }
    }
  } finally {
    Object.assign(console, saved)
  }
  assert.deepEqual(logged, [])
  const source = readFileSync(join(import.meta.dirname, 'worker.mjs'), 'utf8')
  assert.doesNotMatch(source, /console\.|import\s|require\(/, 'the worker logs nothing and imports nothing, so it runs in Workers and in Node alike')
})

test('the deploy config binds the bucket at nx-cache.legan.app with no workers.dev or preview URL', () => {
  const config = JSON.parse(readFileSync(join(import.meta.dirname, '../wrangler.jsonc'), 'utf8'))
  assert.equal(config.main, 'src/worker.mjs')
  assert.equal(config.workers_dev, false)
  assert.equal(config.preview_urls, false)
  assert.deepEqual(config.routes, [{ pattern: 'nx-cache.legan.app', custom_domain: true }])
  assert.deepEqual(config.r2_buckets, [{ binding: 'CACHE', bucket_name: 'legan-nx-cache' }])
  assert.equal(config.vars, undefined, 'tokens are secrets, never vars')
})
