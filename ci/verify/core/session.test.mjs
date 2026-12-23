import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { client, cookieHeader, FAMILY_COOKIE, familyTag, SESSION_COOKIE } from './session.mjs'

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
