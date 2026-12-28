import './made-up-homes.mjs'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { grokState } from '../grok-account.mjs'
import { eventually } from './harness.mjs'

const REAL = process.env.LEGAN_REAL_GROK
const NEEDS = { skip: (!REAL || process.platform === 'win32') && 'It needs a real Grok Build, named in LEGAN_REAL_GROK', concurrency: 4 }
const MODELS = { object: 'list', data: [{ id: 'one', object: 'model' }] }
const part = value => Buffer.from(JSON.stringify(value)).toString('base64url')

async function signInService(t) {
  const has = { renewals: 0, asked: 0, waitMs: 0, down: false, used: new Set() }
  const server = createServer((req, res) => {
    let body = ''
    req.on('data', chunk => { body += chunk }).on('end', async () => {
      const me = `http://127.0.0.1:${server.address().port}`
      const say = (value, status = 200) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(value))
      if (req.url.includes('.well-known')) return say({ issuer: me, authorization_endpoint: `${me}/authorize`, token_endpoint: `${me}/token`, jwks_uri: `${me}/jwks`, response_types_supported: ['code'], subject_types_supported: ['public'], id_token_signing_alg_values_supported: ['RS256'] })
      if (req.url.includes('/device')) return say({ device_code: 'made-up', user_code: 'AAAA-BBBB', verification_uri: `${me}/go`, expires_in: 60, interval: 1 })
      if (req.url.endsWith('/models')) return say(MODELS)
      if (!req.url.includes('/token')) return say({}, 404)
      const given = new URLSearchParams(body)
      const renews = given.get('grant_type') === 'refresh_token'
      if (renews) {
        has.asked++
        if (has.down) return say({ error: 'server_error' }, 500)
        if (has.used.has(given.get('refresh_token'))) return say({ error: 'invalid_grant' }, 400)
        has.used.add(given.get('refresh_token'))
        await sleep(has.waitMs)
        await has.held
        has.renewals++
      }
      const [now, life] = [Math.floor(Date.now() / 1000), renews ? 3600 : 1]
      const token = `${part({ alg: 'RS256', kid: 'k' })}.${part({ iss: me, sub: 'made-up', aud: 'made-up', email: 'a@b.example', iat: now, exp: now + life })}.c2ln`
      say({ access_token: token, id_token: token, refresh_token: `made-up-${has.renewals}`, token_type: 'Bearer', expires_in: life })
    })
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => { server.closeAllConnections(); server.close() })
  return Object.assign(has, { address: `http://127.0.0.1:${server.address().port}` })
}

async function ended(t) {
  const dir = mkdtempSync(join(tmpdir(), 'legan-renewal-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const service = await signInService(t)
  const signIn = join(dir, 'sign-in', 'auth.json')
  mkdirSync(join(dir, 'sign-in'))
  mkdirSync(join(dir, 'home'))
  const closed = 'http://127.0.0.1:9'
  const own = { GROK_OAUTH2_ISSUER: service.address, GROK_OAUTH2_CLIENT_ID: 'made-up', GROK_CLI_CHAT_PROXY_BASE_URL: `${service.address}/v1`, GROK_XAI_API_BASE_URL: `${service.address}/v1`, GROK_DISABLE_AUTOUPDATER: '1', GROK_AUTH_PATH: signIn, HTTPS_PROXY: closed, HTTP_PROXY: closed, ALL_PROXY: closed, NO_PROXY: '127.0.0.1' }
  const command = join(dir, 'grok')
  writeFileSync(command, `#!/bin/sh\n${Object.entries(own).map(([name, value]) => `export ${name}='${value}'`).join('\n')}\nexec '${REAL}' "$@"\n`, { mode: 0o755 })
  const start = args => spawn(command, args, { cwd: dir, env: { PATH: process.env.PATH, HOME: join(dir, 'home'), GROK_HOME: join(dir, 'own') }, stdio: 'ignore' })
  const [code] = await once(start(['login', '--device-auth']), 'close')
  assert.equal(code, 0)
  await sleep(1200)
  const file = () => Object.values(JSON.parse(readFileSync(signIn, 'utf8')))[0]
  return { service, start, command, scratch: join(dir, 'one'), signIn, file, state: (scratch, more) => grokState({ command, scratch: join(dir, scratch), ...more }) }
}

test('a sign-in with a real Grok Build', NEEDS, async t => {
  await Promise.all([
    t.test('that is past its end is renewed by the check, and then counts as signed in', async t => {
      const g = await ended(t)
      assert.deepEqual(await g.state('one'), { state: 'signed_in', models: ['one'] })
      assert.deepEqual([g.service.renewals, g.file().refresh_token], [1, 'made-up-1'])
    }),
    t.test('is renewed once by two checks at the same time, and its file stays whole', async t => {
      const g = await ended(t)
      g.service.waitMs = 700
      const found = await Promise.all(['one', 'two'].map(place => g.state(place)))
      assert.deepEqual([found.map(({ state }) => state), g.service.renewals, g.file().refresh_token], [['signed_in', 'signed_in'], 1, 'made-up-1'])
    }),
    t.test('is still renewed to its end when the work it was for is stopped', async t => {
      const g = await ended(t)
      g.service.waitMs = 1500
      const stop = new AbortController()
      const asked = g.state('one', { signal: stop.signal })
      await eventually(() => g.service.asked === 1, 'the renewal to begin')
      stop.abort()
      assert.equal((await asked).state, 'unknown')
      await eventually(() => g.file().refresh_token === 'made-up-1', 'the renewed sign-in')
    }),
    t.test('is still renewed to its end when the command that asked has ended', async t => {
      const g = await ended(t)
      let release
      g.service.held = new Promise(ok => { release = ok })
      t.after(release)
      const code = `import { grokState } from ${JSON.stringify(new URL('../grok-account.mjs', import.meta.url).href)}
const stop = new AbortController()
process.stdin.once('data', () => stop.abort())
await grokState({ command: ${JSON.stringify(g.command)}, scratch: ${JSON.stringify(g.scratch)}, signal: stop.signal })
process.stdin.destroy()`
      const child = spawn(process.execPath, ['--input-type=module', '-e', code], { stdio: ['pipe', 'ignore', 'inherit'] })
      const over = once(child, 'close')
      await eventually(() => g.service.asked === 1, 'the renewal to begin')
      child.stdin.write('stop')
      assert.equal((await Promise.race([over, sleep(25_000, [])]))[0], 0)
      assert.equal(g.service.renewals, 0, 'the command ended before the renewal')
      release()
      await eventually(() => g.file().refresh_token === 'made-up-1', 'the renewed sign-in')
    }),
    t.test('leaves a whole file when a run is ended in the middle of a renewal', async t => {
      const g = await ended(t)
      g.service.waitMs = 3000
      const before = readFileSync(g.signIn, 'utf8')
      const child = g.start(['-p', 'Hello', '--no-memory'])
      await eventually(() => g.service.asked === 1, 'the renewal to begin')
      child.kill('SIGKILL')
      await once(child, 'close')
      assert.equal(readFileSync(g.signIn, 'utf8'), before)
    }),
    t.test('is not known, and never signed out, while the service that renews it is down', async t => {
      const g = await ended(t)
      g.service.down = true
      assert.equal((await g.state('one', { answerMs: 40_000 })).state, 'unknown')
      assert.equal(g.file().refresh_token, 'made-up-0')
    }),
    t.test('that isn’t there is signed out', async t => {
      const g = await ended(t)
      rmSync(g.signIn)
      assert.equal((await g.state('one', { answerMs: 40_000 })).state, 'signed_out')
    }),
  ])
})
