import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { client, cookieHeader, FAMILY_COOKIE, familyTag, pairingAddress, SESSION_COOKIE, signInLocal } from './session.mjs'

const TOKEN = 'a1B2'.repeat(10) + 'xyz'
const NEWER = 'c3D4'.repeat(10) + 'xyz'

test('the tag is computed as the server computes it, from the session alone', () => {
  const server = readFileSync(new URL('../../../server/src/modules/identity/familyTag.ts', import.meta.url), 'utf8')
  assert.match(server, /createHmac\('sha256', rootToken\)\.update\('legan family tag'\)\.digest\('base64url'\)/)
  assert.ok(server.includes(`'${FAMILY_COOKIE.replace('__Secure-', '')}'`))
  assert.match(familyTag(TOKEN), /^[A-Za-z0-9_-]{43}$/)
  assert.notEqual(familyTag(TOKEN), familyTag(NEWER))
})

test('a stored session goes out with its own tag, and one read from a browser with the tag the browser held', () => {
  assert.equal(cookieHeader(TOKEN), `${SESSION_COOKIE}=${TOKEN}; ${FAMILY_COOKIE}=${familyTag(TOKEN)}`)
  assert.equal(cookieHeader(`${TOKEN}; ${FAMILY_COOKIE}=held`), `${SESSION_COOKIE}=${TOKEN}; ${FAMILY_COOKIE}=held`)
})

test('the client sends the tag of the session it holds now: none signed out, the new one after a sign-in, none after a logout', async t => {
  const seen = []
  const server = createServer((req, res) => {
    seen.push(req.headers.cookie ?? null)
    const cookie = { '/api/auth/verify': `${SESSION_COOKIE}=${NEWER}; Path=/`, '/api/auth/sign-out': `${SESSION_COOKIE}=; Max-Age=0; Path=/` }[req.url]
    res.writeHead(200, { 'content-type': 'application/json', ...(cookie ? { 'set-cookie': [`${FAMILY_COOKIE}=given; Path=/`, cookie] } : {}) }).end('{}')
  }).listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  const api = client(`http://127.0.0.1:${server.address().port}`)
  for (const path of ['/auth/start', '/auth/verify', '/auth/session', '/auth/sign-out', '/auth/session']) await api.json('POST', path, {})
  assert.deepEqual(seen, [null, null, cookieHeader(NEWER), cookieHeader(NEWER), null])
  assert.equal(api.session(), '')
})

test('a request that changes something goes out as JSON even with nothing to send, and a read carries no body', async t => {
  const seen = []
  const server = createServer(async (req, res) => {
    let body = ''
    for await (const chunk of req) body += chunk
    seen.push([req.method, req.headers['content-type'] ?? null, body])
    res.writeHead(204).end()
  }).listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  const api = client(`http://127.0.0.1:${server.address().port}`, TOKEN)
  await api.json('POST', '/auth/sign-out')
  await api.json('DELETE', '/machines/mach_1')
  await api.json('POST', '/runs', { title: 'Hello' })
  await api.json('GET', '/auth/session')
  assert.deepEqual(seen, [['POST', 'application/json', '{}'], ['DELETE', 'application/json', '{}'], ['POST', 'application/json', '{"title":"Hello"}'], ['GET', null, '']])
})

test('a workspace the server refuses says why, and a made-up name is long enough not to be taken', async t => {
  const names = []
  const server = createServer(async (req, res) => {
    let raw = ''
    for await (const chunk of req) raw += chunk
    if (req.url === '/api/auth/workspace') names.push(JSON.parse(raw).name)
    const [status, body] = {
      '/api/auth/start': [204],
      '/mail/code': [200, { code: '123456' }],
      '/api/auth/verify': [200, { account: { id: 'acct_1' }, workspace: null }],
      '/api/auth/workspace': [409, { error: { code: 'slug_taken' } }],
    }[req.url]
    res.writeHead(status, { 'content-type': 'application/json' }).end(body && JSON.stringify(body))
  }).listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  const site = `http://127.0.0.1:${server.address().port}`
  await assert.rejects(signInLocal({ site, control: site }), { message: '/auth/workspace answered 409 slug_taken' })
  assert.match(names[0], /^Verify [0-9a-f]{8}$/)
})

test('a runner pairs through localhost with a stack of many addresses, and with every other site at its own address', () => {
  assert.equal(pairingAddress('http://office.legan.localhost:4321'), 'http://localhost:4321')
  for (const site of ['http://localhost:4321', 'https://office.example', 'https://office.localhost.example']) assert.equal(pairingAddress(site), site)
})
