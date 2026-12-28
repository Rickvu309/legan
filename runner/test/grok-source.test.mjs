import './made-up-homes.mjs'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { grokProxyProblem, grokReason } from '../grok-account.mjs'
import { forgetSources, managedGrok, openSource } from '../source.mjs'
import { withEnv } from './harness.mjs'
import { fakeGrokRun } from './fake-grok.mjs'

const UNIX = { skip: process.platform === 'win32' && 'a source with a key is for Linux and macOS' }
const REAL = process.env.LEGAN_REAL_GROK
const KEY = 'made-up-key-of-a-source'
const PERSON = 'made-up-sign-in-of-the-person'
const PROXIES = ['HTTPS_PROXY', 'HTTP_PROXY', 'ALL_PROXY', 'NO_PROXY'].flatMap(name => [name, name.toLowerCase()])

function place(t) {
  const dir = mkdtempSync(join(tmpdir(), 'legan-grok-source-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  for (const name of PROXIES) delete process.env[name]
  return dir
}

const chunk = (delta, finish = null) => `data: ${JSON.stringify({ id: 'c', object: 'chat.completion.chunk', created: 1, model: 'one', choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`

async function standIn(t, answer = () => null) {
  const asked = []
  const server = createServer((req, res) => {
    let body = ''
    req.on('data', part => { body += part }).on('end', () => {
      asked.push({ url: req.url, authorization: req.headers.authorization ?? null, body })
      const { status = 200, location } = answer(req.url) ?? {}
      if (status !== 200) return res.writeHead(status, location && { location: location + req.url }).end('{"error":{"message":"no"}}')
      if (req.url.includes('completions')) return res.writeHead(200, { 'content-type': 'text/event-stream' }).end(`${chunk({ role: 'assistant', content: 'Hello.' })}${chunk({}, 'stop')}data: [DONE]\n\n`)
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(req.url.endsWith('/models') ? { object: 'list', data: [{ id: 'one', object: 'model' }] } : {}))
    })
  })
  server.on('connect', (req, socket) => { asked.push({ url: req.url, authorization: null, body: '' }); socket.end('HTTP/1.1 502 no\r\n\r\n') })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => { server.closeAllConnections(); server.close() })
  return { asked, port: server.address().port }
}

async function start(t, answer = () => null, { key = KEY, dead = false } = {}) {
  const dir = place(t)
  const other = await standIn(t)
  const own = await standIn(t, url => answer(url, `http://localhost:${other.port}`))
  const work = join(dir, 'work')
  mkdirSync(join(dir, 'home'), { recursive: true })
  mkdirSync(work)
  const signIn = join(dir, 'auth.json')
  writeFileSync(signIn, PERSON)
  const elsewhere = `http://127.0.0.1:${other.port}`
  const opened = openSource({ agent: 'grok', address: dead ? 'http://127.0.0.1:9/v1' : `http://127.0.0.1:${own.port}/v1`, key }, { sources: join(dir, 'sources'), agent: 'grok', managed: null })
  const env = opened.env({
    PATH: process.env.PATH, HOME: join(dir, 'home'), GROK_HOME: join(dir, 'grok'), GROK_DISABLE_AUTOUPDATER: '1', GROK_AUTH_PATH: signIn, XAI_API_KEY: PERSON, GROK_CODE_XAI_API_KEY: PERSON,
    GROK_CLI_CHAT_PROXY_BASE_URL: elsewhere, GROK_MODELS_LIST_URL: `${elsewhere}/models`, HTTP_PROXY: elsewhere, https_proxy: elsewhere,
  })
  const child = spawn(REAL || fakeGrokRun(dir), ['-p', 'the secret prompt', '--output-format', 'streaming-json', '--permission-mode', 'dontAsk', '--no-memory', '--no-subagents', '--no-plan', '-m', 'one'], { cwd: work, env: { ...env, GROK_MAX_RETRIES: '1' }, stdio: ['ignore', 'pipe', 'pipe'] })
  let said = ''
  for (const stream of [child.stdout, child.stderr]) stream.on('data', part => { said += part })
  const timer = setTimeout(() => child.kill('SIGKILL'), 30000)
  await once(child, 'close')
  clearTimeout(timer)
  for (const line of said.split('\n')) opened.refuses(line)
  const message = said.split('\n').map(line => { try { return JSON.parse(line) } catch { return null } }).find(event => event?.type === 'error')?.message
  assert.deepEqual(other.asked, [], 'nobody else was asked')
  for (const { authorization } of own.asked) assert.ok(authorization === null || authorization === `Bearer ${KEY}`, 'only the key of the address was sent')
  assert.ok(!said.includes(PERSON))
  return { own: own.asked, opened, message, ended: /"end_turn"/.test(said), dir }
}

test('work on an own address reaches only that address, with only its key', UNIX, async t => {
  const { own, ended, opened, message } = await start(t)
  assert.ok(ended, message)
  assert.ok(own.some(({ body }) => body.includes('the secret prompt')) && own.some(({ url }) => url.endsWith('/models')) && own.every(({ url }) => url === '/' || url.startsWith('/v1/')))
  assert.equal(opened.refused(), false)
})

for (const [name, answer, reason] of [
  ['refuses the key', () => ({ status: 401 }), 'source_refused'],
  ['refuses the key only for the work', url => url.includes('completions') ? { status: 403 } : null, 'source_refused'],
  ['sends everything on to another address', (url, to) => ({ status: 307, location: to })],
  ['sends only the work on', (url, to) => /completions|responses/.test(url) ? { status: 307, location: to } : null, 'source_unreachable'],
  ['sends only the list of models on', (url, to) => url.endsWith('/models') ? { status: 307, location: to } : null],
  ['has no list of models', url => url.endsWith('/models') ? { status: 404 } : null],
]) test(`an address that ${name} ends the work with a reason, and nobody else is asked`, UNIX, async t => {
  const { own, ended, opened, message } = await start(t, answer)
  assert.ok(own.length && !ended)
  assert.equal(opened.refused(), reason === 'source_refused')
  assert.equal(grokReason(message, { source: true })?.reason, reason)
  assert.match(grokReason(message, { source: true }).error, /address/)
})

test('an address that doesn’t answer ends the work with a reason, and nobody else is asked', UNIX, async t => {
  const { own, ended, message } = await start(t, undefined, { dead: true })
  assert.deepEqual([own, ended], [[], false])
  assert.match(grokReason(message, { source: true }).error, /address/)
})

test('beside the own address only the hosts that Legan names are let through', UNIX, t => {
  const dir = place(t)
  const opened = openSource({ address: 'https://ai.example.net/v1', key: KEY }, { sources: join(dir, 'sources'), agent: 'grok', managed: null })
  t.after(() => opened.close())
  const passed = (own, ...more) => { const env = opened.env(own, ...more); return [env.NO_PROXY, env.no_proxy] }
  const own = { NO_PROXY: 'other.example.net', no_proxy: 'other.example.net' }
  assert.deepEqual(passed(own), Array(2).fill('ai.example.net'))
  assert.deepEqual(passed(own, { past: ['127.0.0.1'] }), Array(2).fill('ai.example.net,127.0.0.1'))
})

test('both addresses are the one of the source, and no name of the person is left beside them', UNIX, t => {
  const dir = place(t)
  const sources = join(dir, 'sources')
  const opened = openSource({ address: 'https://ai.example.net/v1/', key: KEY }, { sources, agent: 'grok', managed: null })
  const env = opened.env({ PATH: '/bin', GROK_HOME: '/own', GROK_AUTH_PATH: '/person/auth.json', GROK_AUTH_PROVIDER_COMMAND: 'x', GROK_OAUTH2_ISSUER: 'x', GROK_DEPLOYMENT_KEY: 'x', XAI_API_KEY: 'x', all_proxy: 'x' })
  const closed = 'http://127.0.0.1:9'
  const [folder] = readdirSync(sources)
  assert.deepEqual(env, {
    PATH: '/bin', GROK_HOME: '/own', GROK_MODELS_BASE_URL: 'https://ai.example.net/v1', GROK_XAI_API_BASE_URL: 'https://ai.example.net/v1', XAI_API_KEY: KEY, GROK_AUTH_PATH: join(sources, folder, 'auth.json'),
    ...Object.fromEntries(PROXIES.map(name => [name, /^no_/i.test(name) ? 'ai.example.net' : closed])),
  })
  assert.equal(existsSync(env.GROK_AUTH_PATH), false)
  assert.deepEqual(readdirSync(join(sources, folder)), [], 'the key stands in no file')
  opened.close()
  assert.deepEqual(readdirSync(sources), [])
})

test('a source of another agent or protocol, one that company settings decide, and one behind a proxy are refused', UNIX, t => {
  const dir = place(t)
  const open = (more = {}, over = {}) => () => openSource({ address: 'https://ai.example.net/v1', key: KEY, ...more }, { sources: join(dir, 'sources'), agent: 'grok', managed: null, ...over })
  const reason = wanted => error => error.reason === wanted && !error.message.includes(KEY)
  for (const agent of ['claude', 'codex']) assert.throws(open({ agent }), reason('source_unsupported'))
  assert.throws(open({ agent: 'grok' }, { agent: 'claude' }), reason('source_unsupported'))
  assert.throws(open({ agent: 'grok', protocol: 'openai-responses' }), reason('source_unsupported'))
  const folder = join(dir, 'company')
  mkdirSync(folder)
  assert.equal(managedGrok({ folder }), null)
  writeFileSync(join(folder, 'requirements.toml'), '[endpoints]\n')
  assert.throws(open({}, { managed: managedGrok({ folder }) }), reason('source_managed'))
  assert.throws(open({ key: '' }), /has no key/)
  withEnv(t, { https_proxy: 'http://proxy.example:3128' })
  assert.throws(open(), error => reason('source_unsupported')(error) && /NO_PROXY/.test(error.message))
  assert.ok(!existsSync(join(dir, 'sources')))
  withEnv(t, { NO_PROXY: 'example.net' })
  open()().close()
})

test('an address counts as behind a proxy only when the proxy is for it', () => {
  const says = (env, address = 'https://ai.example.net/v1', here = false) => !!grokProxyProblem(address, { here, env })
  const HTTPS_PROXY = 'http://proxy.example:3128'
  assert.deepEqual([says({}), says({ HTTPS_PROXY }), says({ all_proxy: HTTPS_PROXY }), says({ HTTP_PROXY: HTTPS_PROXY })], [false, true, true, false])
  for (const NO_PROXY of ['*', 'ai.example.net', '.example.net', '*.example.net', 'one.example, AI.example.net']) assert.equal(says({ HTTPS_PROXY, NO_PROXY }), false, NO_PROXY)
  for (const NO_PROXY of ['', 'ample.net', 'other.example.net']) assert.equal(says({ HTTPS_PROXY, NO_PROXY }), true, NO_PROXY)
  assert.equal(says({ HTTPS_PROXY }, 'https://localhost/v1', true), false)
})

test('the folder of an ended run goes, with what the program left in its empty place', UNIX, async t => {
  const sources = join(place(t), 'sources')
  const opened = openSource({ address: 'https://ai.example.net/v1', key: KEY }, { sources, agent: 'grok', managed: null })
  const { GROK_AUTH_PATH } = opened.env({})
  for (const ending of ['', '.lock', '.commit.lock']) writeFileSync(GROK_AUTH_PATH + ending, '')
  await forgetSources(sources, async () => true, () => {})
  assert.deepEqual(readdirSync(sources), [])
  assert.throws(() => readFileSync(GROK_AUTH_PATH))
})
