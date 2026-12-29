import './made-up-homes.mjs'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { grokState, grokUse, holdsSignIn } from '../grok-account.mjs'
import { grokNamed, watchGrok } from '../grok-mark.mjs'
import { eventually, withEnv } from './harness.mjs'

const REAL = process.env.LEGAN_REAL_GROK
const NEEDS = { skip: (!REAL || process.platform === 'win32') && 'It needs a real Grok Build, named in LEGAN_REAL_GROK', concurrency: 1 }
const MODELS = { object: 'list', data: [{ id: 'one', object: 'model' }] }
const ofTeam = sub => ({ sub, team_id: 'made-up-team', principal_id: sub, principal_type: 'User' })
const part = value => Buffer.from(JSON.stringify(value)).toString('base64url')

async function signInService(t) {
  const has = { renewals: 0, refused: 0, asked: 0, askedBy: [], calls: [], waitMs: 0, down: false, used: new Set(), who: ofTeam('made-up'), life: 1 }
  const server = createServer((req, res) => {
    let body = ''
    req.on('data', chunk => { body += chunk }).on('end', async () => {
      has.calls.push(`${has.starts ? readFileSync(has.starts, 'utf8').trim().split('\n').at(-1) : ''} ${req.url}`)
      const me = `http://127.0.0.1:${server.address().port}`
      const say = (value, status = 200) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(value))
      if (req.url.includes('.well-known')) return say({ issuer: me, authorization_endpoint: `${me}/authorize`, token_endpoint: `${me}/token`, jwks_uri: `${me}/jwks`, response_types_supported: ['code'], subject_types_supported: ['public'], id_token_signing_alg_values_supported: ['RS256'] })
      if (req.url.includes('/device')) return say({ device_code: 'made-up', user_code: 'AAAA-BBBB', verification_uri: `${me}/go`, expires_in: 60, interval: 1 })
      if (req.url.endsWith('/models')) return say(MODELS)
      if (req.url.endsWith('/settings') && has.settings) return say(has.settings)
      if (req.url.endsWith('/tools/list')) return say({ tools: [] })
      if (!req.url.includes('/token')) return say({}, 404)
      const given = new URLSearchParams(body)
      const renews = given.get('grant_type') === 'refresh_token'
      if (renews) {
        has.asked++
        has.askedBy.push(readFileSync(has.starts, 'utf8').trim().split('\n').at(-1))
        if (has.down) return say({ error: 'server_error' }, 500)
        if (has.used.has(given.get('refresh_token'))) return has.refused++, say({ error: 'invalid_grant' }, 400)
        has.used.add(given.get('refresh_token'))
        await sleep(has.waitMs)
        await has.held
        has.renewals++
      }
      const [now, life] = [Math.floor(Date.now() / 1000), renews ? has.renewed ?? 3600 : has.life]
      const token = `${part({ alg: 'RS256', kid: 'k' })}.${part({ iss: me, ...has.who, aud: 'made-up', email: 'a@b.example', iat: now, exp: now + life, jti: `${has.renewals}` })}.c2ln`
      say({ access_token: token, id_token: token, refresh_token: `made-up-${has.renewals}`, token_type: 'Bearer', expires_in: life })
    })
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => { server.closeAllConnections(); server.close() })
  return Object.assign(has, { address: `http://127.0.0.1:${server.address().port}` })
}

const MAKER = 'https://auth.x.ai'
const CLIENT = 'b1a00492-073a-47ea-816f-4c329264a828'

function makersSignIn(file) {
  const now = Math.floor(Date.now() / 1000)
  const [who, end] = [ofTeam('made-up'), now + 86_400]
  const key = `${part({ alg: 'RS256', kid: 'k' })}.${part({ iss: MAKER, ...who, aud: CLIENT, email: 'a@b.example', iat: now, exp: end })}.c2ln`
  writeFileSync(file, JSON.stringify({ [`${MAKER}::${CLIENT}`]: { key, auth_mode: 'oidc', create_time: new Date(now * 1000).toISOString(), user_id: 'made-up', email: 'a@b.example', team_id: who.team_id, principal_id: 'made-up', principal_type: 'User', refresh_token: 'made-up', expires_at: new Date(end * 1000).toISOString(), oidc_issuer: MAKER, oidc_client_id: CLIENT } }))
}

async function ended(t, { who, life, maker } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'legan-renewal-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const service = await signInService(t)
  Object.assign(service, { starts: join(dir, 'starts') }, who && { who }, life && { life })
  const signIn = join(dir, 'sign-in', 'auth.json')
  mkdirSync(join(dir, 'sign-in'))
  mkdirSync(join(dir, 'home'))
  const closed = 'http://127.0.0.1:9'
  const own = { ...(!maker && { GROK_OAUTH2_ISSUER: service.address, GROK_OAUTH2_CLIENT_ID: 'made-up' }), GROK_CLI_CHAT_PROXY_BASE_URL: `${service.address}/v1`, GROK_XAI_API_BASE_URL: `${service.address}/v1`, GROK_DISABLE_AUTOUPDATER: '1', GROK_AUTH_PATH: signIn, HTTPS_PROXY: closed, HTTP_PROXY: closed, ALL_PROXY: closed, NO_PROXY: '127.0.0.1' }
  const command = join(dir, 'grok')
  writeFileSync(command, `#!/bin/sh\n${Object.entries(own).map(([name, value]) => `export ${name}='${value}'`).join('\n')}\necho "$1" >> '${service.starts}'\nexec '${REAL}' "$@"\n`, { mode: 0o755 })
  const start = (args, more) => spawn(command, args, { cwd: dir, env: { ...more, PATH: process.env.PATH, HOME: join(dir, 'home'), GROK_HOME: join(dir, 'own') }, stdio: 'ignore' })
  const login = async () => assert.equal((await once(start(['login', '--device-auth']), 'close'))[0], 0)
  if (maker) makersSignIn(signIn)
  else await login()
  if (!life && !maker) await sleep(1200)
  const file = () => Object.values(JSON.parse(readFileSync(signIn, 'utf8')))[0]
  const mark = (more = {}) => { process.env.GROK_AUTH_PATH = signIn; return grokNamed({ command, scratch: join(dir, 'mark'), seal: String, ...more }) }
  return { mark, login, service, start, command, scratch: join(dir, 'one'), signIn, file, state: (scratch, more) => grokState({ command, scratch: join(dir, scratch), ...more }) }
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

test('the question for the account asks the service for no settings, models or tools, also where it turns tools on', NEEDS, async t => {
  const g = await ended(t, { maker: true })
  withEnv(t, { GROK_AUTH_PATH: g.signIn })
  g.service.settings = { managed_mcps_enabled: true, managed_mcp_gateway_tools_enabled: true }
  assert.equal((await g.mark()).state, 'in')
  const asked = who => g.service.calls.filter(call => call.startsWith(`${who} `)).map(call => call.split('/').at(-1))
  assert.ok(asked('models').includes('models'))
  assert.deepEqual(asked('agent'), [])
})

test('the greeting tells whether the program holds a sign-in, and asks the service for no settings, models or bundles', NEEDS, async t => {
  const says = async (g, command = g.command) => (await holdsSignIn(command, g.scratch, { lastMs: 60_000, use: grokUse('check', 1000) })).holds
  await Promise.all([['gone', { life: 3600 }, false], ['ended', {}, true], ['lasting', { life: 3600 }, true]].map(async ([name, more, holds]) => {
    const g = await ended(t, more)
    if (name === 'gone') rmSync(g.signIn)
    g.service.down = true
    const from = g.service.calls.length
    assert.equal(await says(g), holds, name)
    assert.deepEqual(g.service.calls.slice(from).filter(call => call.includes('/v1/')), [], name)
  }))
  const g = await ended(t, { life: 3600 })
  const silent = join(g.scratch, '..', 'silent')
  writeFileSync(silent, '#!/bin/sh\nexit 0\n', { mode: 0o755 })
  assert.equal(await says(g, silent), null)
})

test('a real Grok Build names its account', NEEDS, async t => {
  const before = process.env.GROK_AUTH_PATH
  t.after(() => { if (before === undefined) delete process.env.GROK_AUTH_PATH; else process.env.GROK_AUTH_PATH = before })
  await t.test('the same before and after a renewal, and a check renews nothing that still counts', async t => {
    const g = await ended(t)
    const first = await g.mark()
    assert.deepEqual([first.mark, g.service.renewals], [JSON.stringify(['grok', 'made-up', 'made-up-team']), 1])
    assert.equal((await g.mark()).mark, first.mark)
    assert.deepEqual([g.service.renewals, (await g.mark()).look], [1, first.look])
  })
  await t.test('and the check renews a sign-in no earlier than the program does by itself', async t => {
    await Promise.all([[200, 1], [1800, 0]].map(async ([life, renewals]) => {
      const beside = await ended(t, { life })
      assert.deepEqual([(await beside.mark({ working: true })).state, beside.service.renewals], ['in', renewals], `${life} s left, beside other work`)
      const g = await ended(t, { life })
      assert.deepEqual([(await g.mark()).state, g.service.renewals], ['in', renewals], `${life} s left`)
    }))
  })
  await t.test('and a sign-in that always lasts less than ten minutes stays whole, and can be renewed afterwards', async t => {
    const g = await ended(t, { life: 400 })
    Object.assign(g.service, { renewed: 400, waitMs: 300 })
    for (const more of [{}, { working: true }, {}]) assert.equal((await g.mark(more)).state, 'in')
    g.service.renewed = 3600
    await once(g.start(['models'], { GROK_AUTH_EARLY_INVALIDATION_SECS: '600' }), 'close')
    assert.deepEqual([g.service.refused, g.service.renewals, g.file().refresh_token], [0, 1, 'made-up-1'])
  })
  await t.test('and the question for the account doesn’t renew a sign-in that still counts, also one that lasts only minutes', async t => {
    await Promise.all([false, true].map(async working => {
      const g = await ended(t, { life: 200 })
      g.service.down = true
      assert.equal((await g.mark({ working })).state, 'in')
      assert.deepEqual([[...new Set(g.service.askedBy)], g.file().refresh_token], [['models'], 'made-up-0'])
      assert.equal(readFileSync(g.service.starts, 'utf8').trim().split('\n').at(-1), 'agent')
    }))
  })
  await t.test('and two checks beside a run renew once', async t => {
    const g = await ended(t)
    g.service.waitMs = 700
    const found = await Promise.all(['one', 'two'].map(place => g.mark({ working: true, scratch: join(g.scratch, '..', place) })))
    assert.deepEqual([found.map(({ state }) => state), g.service.renewals, g.service.refused, g.file().refresh_token], [['in', 'in'], 1, 0, 'made-up-1'])
  })
  await t.test('and a renewal beside a run is no change for the run', async t => {
    const g = await ended(t, { life: 400 })
    const kept = await g.mark()
    assert.equal(g.service.renewals, 0)
    const found = []
    const watch = watchGrok({ kept, named: signal => g.mark({ signal, working: true }), onChanged: now => found.push(now), giveUpMs: 20_000 })
    t.after(watch.stop)
    await once(g.start(['models'], { GROK_AUTH_EARLY_INVALIDATION_SECS: '600' }), 'close')
    assert.deepEqual([g.service.renewals, watch.doubts()], [1, true])
    await eventually(() => !watch.doubts(), 'the same account')
    await sleep(1500)
    assert.deepEqual([found, g.service.renewals], [[], 1])
  })
  await t.test('and beside other work the check renews a sign-in that has ended', async t => {
    const g = await ended(t)
    const { mark } = await g.mark({ working: true })
    assert.deepEqual([mark, g.service.renewals, g.file().refresh_token], [JSON.stringify(['grok', 'made-up', 'made-up-team']), 1, 'made-up-1'])
    const later = await ended(t)
    later.service.down = true
    const found = await later.mark({ working: true, limitMs: 6000 })
    t.diagnostic(`while the service is down it is: ${found.state}`)
  })
  await t.test('and no file of the check names it afterwards', async t => {
    const g = await ended(t, { life: 3600 })
    assert.ok((await g.mark()).mark)
    const own = join(g.scratch, '..', 'mark')
    const files = readdirSync(own, { recursive: true, withFileTypes: true }).filter(entry => entry.isFile()).map(entry => join(entry.parentPath, entry.name))
    assert.ok(files.length)
    const { key, refresh_token: next } = g.file()
    const raw = ['made-up-team', 'a@b.example', next, ...(key ? [key] : [])]
    assert.deepEqual(files.filter(file => { const text = readFileSync(file, 'latin1'); return raw.some(one => text.includes(one)) || /"user_id"|"key_prefix"|"rt_prefix"/.test(text) }).map(file => file.slice(own.length)), [])
  })
  await t.test('also when it has no team', async t => {
    const g = await ended(t, { who: { sub: 'made-up' }, life: 3600 })
    assert.deepEqual([(await g.mark()).mark, g.service.asked], [JSON.stringify(['grok', 'made-up', null]), 0])
  })
  await t.test('and work ends soon after another account signed in, not when the same one did', async t => {
    const g = await ended(t, { life: 3600 })
    const kept = await g.mark()
    const found = []
    const { stop } = watchGrok({ kept, named: signal => g.mark({ signal, working: true }), onChanged: now => found.push([now.mark, performance.now()]) })
    t.after(stop)
    await g.login()
    await sleep(4000)
    assert.deepEqual(found, [])
    g.service.who = ofTeam('another')
    await g.login()
    const began = performance.now()
    await eventually(() => found.length, 'the end')
    t.diagnostic(`it took ${Math.round(found[0][1] - began)} ms`)
    assert.deepEqual([found.length, found[0][0]], [1, JSON.stringify(['grok', 'another', 'made-up-team'])])
  })
})
