import './made-up-homes.mjs'
import assert from 'node:assert/strict'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { createServer, request } from 'node:http'
import { dirname } from 'node:path'
import test from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { createApi } from '../api.mjs'
import { doorTo } from './door-to.mjs'
import { eventually } from './harness.mjs'

const KEY = 'subs_made-up-key-of-the-server'
const LISTED = [
  { name: 'find_chats', annotations: { readOnlyHint: true } },
  { name: 'message_chat', annotations: { readOnlyHint: false } },
]
const SETTINGS = { settings: where => where }

async function legan(t, on = {}, options = {}) {
  const heard = []
  let connections = 0
  const server = createServer({ keepAliveTimeout: 60_000, ...options }, async (req, res) => {
    let text = ''
    for await (const part of req) text += part
    const { id, method, params } = JSON.parse(text)
    const one = { method, name: params?.name, key: req.headers.authorization, url: req.url, version: req.headers['mcp-protocol-version'], text }
    heard.push(one)
    const say = (result, status = 200) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id, result }))
    if (on[method]) return on[method]({ req, res, say, params, times: heard.filter(other => other.method === method && other.name === params?.name).length })
    if (method === 'initialize') return say({ protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'legan', version: '1' }, instructions: 'The rules.' })
    if (method === 'tools/list') return say({ tools: LISTED })
    return say({ content: [{ type: 'text', text: `${params.name} did it` }] })
  })
  server.on('connection', () => { connections++ })
  await new Promise(done => server.listen(0, '127.0.0.1', done))
  t.after(() => { server.closeAllConnections(); server.close() })
  const origin = `http://127.0.0.1:${server.address().port}`
  return { heard, server, origin, connections: () => connections, asked: method => heard.filter(one => one.method === method).length, tools: `${origin}/api/runs/tools` }
}

async function opened(t, door) {
  await door.open(SETTINGS)
  const { url, secret } = JSON.parse(readFileSync(door.file, 'utf8'))
  const ask = async (method, params, { key = secret, at = url, id = 7, headers, ...more } = {}) => {
    const answer = await fetch(at, { method: 'POST', body: JSON.stringify({ jsonrpc: '2.0', ...(id && { id }), method, params }), headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json', ...headers }, ...more })
    const text = await answer.text()
    return { status: answer.status, text, ...(text && JSON.parse(text)) }
  }
  const call = (name, more) => ask('tools/call', { name, arguments: {} }, more)
  return { url, secret, ask, call }
}

const through = (t, { origin }, more) => {
  const api = createApi({ server: origin, token: 'made-up' })
  return doorTo(t, null, null, { ask: (body, options) => api.tools({ path: '/api/runs/tools', key: KEY }, body, options), ...more })
}

test('an agent signs on at the door, and only its calls go to Legan', async t => {
  const server = await legan(t)
  const { ask, call } = await opened(t, doorTo(t, server.tools, KEY))
  const hello = await ask('initialize', { protocolVersion: '2025-06-18', capabilities: {} })
  assert.deepEqual([hello.id, hello.result.protocolVersion, hello.result.instructions], [7, '2025-06-18', 'The rules.'])
  assert.equal((await ask('initialize', { protocolVersion: '1999-01-01' })).result.protocolVersion, '2025-11-25')
  assert.equal((await ask('notifications/initialized', undefined, { id: null })).status, 202)
  assert.deepEqual((await ask('tools/list', {})).result, { tools: LISTED })
  assert.deepEqual((await ask('ping')).result, {})
  assert.equal((await ask('server/discover')).error.code, -32601)
  assert.deepEqual([server.asked('initialize'), server.asked('tools/list'), server.heard.length], [1, 1, 2])
  assert.equal((await call('find_chats', { headers: { 'mcp-protocol-version': '2025-06-18', cookie: 'one' } })).result.content[0].text, 'find_chats did it')
  const { key, url, version } = server.heard.at(-1)
  assert.deepEqual([key, url, version], [`Bearer ${KEY}`, '/api/runs/tools', '2025-06-18'])
  assert.ok(server.heard.every(({ text }) => !text.includes(KEY)))
})

test('the door asks both questions once, at the same time, before the agent asks', async t => {
  let [open, most] = [0, 0]
  const slow = async ({ say, params }) => { most = Math.max(most, ++open); await sleep(100); open--; say(params.protocolVersion ? { protocolVersion: params.protocolVersion } : { tools: LISTED }) }
  const server = await legan(t, { initialize: slow, 'tools/list': slow })
  const door = doorTo(t, server.tools, KEY)
  door.ask()
  const { ask } = await opened(t, door)
  await Promise.all([ask('initialize', { protocolVersion: '2025-11-25' }), ask('tools/list'), ask('tools/list')])
  assert.deepEqual([most, server.heard.length], [2, 2])
})

test('only this agent gets in, and a refusal says nothing about why', async t => {
  const server = await legan(t)
  const door = doorTo(t, server.tools, KEY)
  const { url, secret, ask } = await opened(t, door)
  const raw = headers => new Promise(done => request(url, { method: 'POST', headers }, answer => done(answer.statusCode)).end('{}'))
  const refused = await Promise.all([ask('ping', {}, { key: KEY }), ask('ping', {}, { key: '' }), ask('ping', {}, { key: `${secret}x` }), ask('ping', {}, { at: `${url}/more` }), ask('ping', {}, { at: `${url}?x=1` }), ask('ping', {}, { headers: { origin: 'http://127.0.0.1' } })])
  assert.deepEqual([...new Set(refused.map(({ status, text }) => `${status} ${text}`))], ['403 '])
  assert.equal(await raw({ host: 'legan.example', authorization: `Bearer ${secret}` }), 403)
  assert.equal((await fetch(url, { headers: { authorization: `Bearer ${secret}` } })).status, 405)
  assert.equal((await ask('ping', 'x'.repeat(2_000_001))).status, 413)
  assert.equal(Buffer.from(secret, 'base64url').length, 32)
  assert.notEqual(secret, doorTo(t, server.tools, KEY).secret)
  assert.deepEqual(server.heard, [])
})

test('nothing in a request changes where it goes', async t => {
  const server = await legan(t)
  const { url, secret } = await opened(t, doorTo(t, server.tools, KEY))
  const { port } = new URL(url)
  const send = (path, method = 'POST') => new Promise(done => request({ host: '127.0.0.1', port, path, method, headers: { host: `127.0.0.1:${port}`, authorization: `Bearer ${secret}`, 'x-forwarded-host': 'legan.example' } }, answer => done(answer.statusCode)).end(JSON.stringify({ id: 1, method: 'tools/call', params: { name: 'message_chat' } })))
  assert.deepEqual([await send(`${server.origin}/other`), await send('//legan.example/tools'), await send('/tools/../other'), await send('/tools', 'PUT')], [403, 403, 403, 405])
  assert.equal(server.heard.length, 0)
  assert.equal(await send('/tools'), 200)
  assert.deepEqual(server.heard.map(one => one.url), ['/api/runs/tools'])
})

test('a stray program can’t fill the memory: at most 32 requests at once', async t => {
  const waits = []
  const server = await legan(t, { 'tools/call': ({ say }) => waits.push(say) })
  const { ask, call } = await opened(t, doorTo(t, server.tools, KEY))
  const calls = Array.from({ length: 32 }, () => call('message_chat'))
  await eventually(() => waits.length === 32, '32 calls at Legan')
  assert.equal((await ask('ping')).status, 503)
  for (const say of waits) say({ content: [] })
  assert.ok((await Promise.all(calls)).every(({ status }) => status === 200))
  assert.equal((await ask('ping')).status, 200)
})

test('a tool that only reads is asked again when the connection breaks, and one that acts never is', async t => {
  const breaks = ({ res, say, times }) => times === 1 ? res.destroy() : say({ content: [{ type: 'text', text: 'the answer' }] })
  const server = await legan(t, { 'tools/call': breaks })
  const { ask, call } = await opened(t, doorTo(t, server.tools, KEY))
  await ask('tools/list')
  assert.equal((await call('find_chats')).result.content[0].text, 'the answer')
  assert.equal(server.heard.filter(({ name }) => name === 'find_chats').length, 2)
  assert.equal((await call('message_chat')).status, 502)
  await sleep(100)
  assert.equal(server.heard.filter(({ name }) => name === 'message_chat').length, 1)
})

test('a server that stops after half of its answer is asked again only for a tool that reads', async t => {
  const half = ({ res, say, times }) => {
    if (times > 1) return say({ content: [] })
    res.writeHead(200, { 'content-type': 'application/json', 'content-length': 100 })
    res.write('{"jsonrpc"')
    setTimeout(() => res.destroy(), 20)
  }
  const server = await legan(t, { 'tools/call': half })
  const { ask, call } = await opened(t, doorTo(t, server.tools, KEY))
  await ask('tools/list')
  assert.equal((await call('find_chats')).status, 200)
  await assert.rejects(call('message_chat'))
  assert.equal(server.heard.filter(({ name }) => name === 'message_chat').length, 1)
})

test('while a server starts again, a tool that reads waits for it', async t => {
  const server = await legan(t, { 'tools/call': ({ say, times }) => say({ content: [] }, times === 1 ? 503 : 200) })
  const { ask, call } = await opened(t, doorTo(t, server.tools, KEY))
  await ask('tools/list')
  assert.deepEqual([(await call('find_chats')).status, (await call('message_chat')).status], [200, 503])
})

for (const keepAliveTimeout of [60_000, 1000]) test(`after a pause of the AI every tool works, where the server closes a quiet connection after ${keepAliveTimeout / 1000} s`, async t => {
  const server = await legan(t, {}, { keepAliveTimeout, keepAliveTimeoutBuffer: 0 })
  server.server.on('request', (_, res) => res.removeHeader('keep-alive'))
  const { ask, call } = await opened(t, through(t, server))
  await ask('tools/list')
  for (const pause of [0, 900, 1100, 5200]) {
    await sleep(pause)
    for (const name of ['find_chats', 'message_chat']) assert.equal((await call(name)).status, 200, `${name} after ${pause} ms`)
  }
  assert.equal(server.heard.filter(({ name }) => name === 'message_chat').length, 4)
})

test('a tool that reads keeps its connection for a minute, and one that acts takes only a fresh one', async t => {
  const server = await legan(t)
  const { ask, call } = await opened(t, through(t, server))
  await ask('tools/list')
  const at = server.connections()
  await sleep(5200)
  assert.equal((await call('find_chats')).status, 200)
  assert.equal(server.connections(), at)
  assert.equal((await call('message_chat')).status, 200)
  assert.equal(server.connections(), at + 1)
})

test('the door follows no redirect, and says so as no answer', async t => {
  const other = await legan(t)
  const server = await legan(t, { 'tools/call': ({ res }) => res.writeHead(302, { location: other.tools }).end() })
  const { ask, call } = await opened(t, through(t, server))
  await ask('tools/list')
  assert.deepEqual([(await call('find_chats')).status, (await call('message_chat')).status, other.heard.length], [502, 502, 0])
})

test('when Legan does not answer, the agent hears it, and is asked again at the next question', async t => {
  let isDown = true
  const maybe = ({ req, say, params }) => isDown ? req.socket.destroy() : say(params.protocolVersion ? { protocolVersion: params.protocolVersion } : { tools: [] })
  const server = await legan(t, { initialize: maybe, 'tools/list': maybe })
  const door = doorTo(t, server.tools, KEY)
  assert.equal(await door.answers(), false)
  const { ask } = await opened(t, door)
  assert.equal((await ask('initialize', { protocolVersion: '2025-11-25' })).status, 502)
  isDown = false
  assert.equal((await ask('initialize', { protocolVersion: '2025-11-25' })).status, 200)
  assert.equal(await door.answers(), true)
})

test('what is no list of tools is no answer', async t => {
  for (const [name, on] of Object.entries({
    words: ({ res }) => res.end('hello'), error: ({ res }) => res.end('{"error":{"code":1}}'), refused: ({ res }) => res.writeHead(401).end(), stream: ({ res }) => res.writeHead(200, { 'content-type': 'text/event-stream' }).end('event: message\n\n'),
  })) {
    const server = await legan(t, { 'tools/list': on })
    assert.equal(await doorTo(t, server.tools, KEY).answers(), false, name)
    assert.equal(server.heard.length, 1, `${name} is a whole answer, so nothing is asked again`)
  }
})

test('a door that closes ends what waits, at Legan and at the agent, and leaves nothing', async t => {
  let isLeft = false
  let isAsked = false
  const server = await legan(t, { 'tools/call': ({ res }) => { isAsked = true; res.on('close', () => { isLeft = true }) } })
  const door = doorTo(t, server.tools, KEY)
  const { ask, call } = await opened(t, door)
  const { file } = door
  const waiting = call('message_chat')
  waiting.catch(() => {})
  await eventually(() => isAsked, 'the call at Legan')
  const from = performance.now()
  door.close()
  await assert.rejects(waiting)
  await eventually(() => isLeft, 'the end at Legan')
  assert.ok(performance.now() - from < 1000)
  await assert.rejects(ask('ping'))
  assert.ok(!existsSync(dirname(file)))
  door.close()
})

test('an agent that leaves a call ends it at Legan', async t => {
  let isLeft = false
  let isAsked = false
  const server = await legan(t, { 'tools/call': ({ res }) => { isAsked = true; res.on('close', () => { isLeft = true }) } })
  const { call } = await opened(t, doorTo(t, server.tools, KEY))
  const leaves = new AbortController()
  const waiting = call('message_chat', { signal: leaves.signal })
  waiting.catch(() => {})
  await eventually(() => isAsked, 'the call at Legan')
  leaves.abort()
  await eventually(() => isLeft, 'the end at Legan')
})

test('signs of life of a long answer reach the agent while it waits', async t => {
  const server = await legan(t, { 'tools/call': async ({ res }) => {
    res.writeHead(200, { 'content-type': 'application/json' })
    res.write(' ')
    await sleep(400)
    res.end('{"jsonrpc":"2.0","id":7,"result":{}}')
  } })
  const { url, secret } = await opened(t, doorTo(t, server.tools, KEY))
  const from = performance.now()
  const answer = await fetch(url, { method: 'POST', headers: { authorization: `Bearer ${secret}` }, body: JSON.stringify({ id: 7, method: 'tools/call', params: { name: 'message_chat' } }) })
  const first = await answer.body.getReader().read()
  assert.deepEqual([Buffer.from(first.value).toString(), performance.now() - from < 350], [' ', true])
})

test('the file for the agent is only for this person, and can be gone after the first request', { skip: process.platform === 'win32' && 'Windows has no such rights on a file' }, async t => {
  const server = await legan(t)
  const door = doorTo(t, server.tools, KEY)
  await door.open({ ...SETTINGS, once: true })
  const { url, secret } = JSON.parse(readFileSync(door.file, 'utf8'))
  assert.deepEqual([statSync(door.file).mode & 0o777, statSync(dirname(door.file)).mode & 0o777], [0o600, 0o700])
  assert.ok(!readFileSync(door.file, 'utf8').includes(KEY))
  const ask = key => fetch(url, { method: 'POST', headers: { authorization: `Bearer ${key}` }, body: '{"id":1,"method":"ping"}' })
  assert.equal((await ask('no')).status, 403)
  assert.ok(existsSync(door.file))
  assert.equal((await ask(secret)).status, 200)
  assert.ok(!existsSync(door.file))
  assert.equal((await ask(secret)).status, 200)
})
