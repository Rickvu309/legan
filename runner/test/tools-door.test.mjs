import './made-up-homes.mjs'
import assert from 'node:assert/strict'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { createServer, request } from 'node:http'
import { connect, createServer as createProxy } from 'node:net'
import { dirname } from 'node:path'
import test from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { createApi } from '../api.mjs'
import { placesFor } from '../tools-door.mjs'
import { doorTo } from './door-to.mjs'
import { eventually } from './harness.mjs'

const KEY = 'subs_made-up-key-of-the-server'
const LISTED = [
  { name: 'find_chats', annotations: { readOnlyHint: true } },
  { name: 'message_chat', annotations: { readOnlyHint: false } },
  { name: 'start_subagent', annotations: { readOnlyHint: false }, _meta: { 'legan/repeats': 'same-id' } },
]
const SETTINGS = { settings: where => where }

async function legan(t, on = {}, options = {}) {
  const heard = []
  let connections = 0
  const server = createServer({ keepAliveTimeout: 60_000, ...options }, async (req, res) => {
    let text = ''
    for await (const part of req) text += part
    const { id, method, params } = JSON.parse(text)
    const one = { method, name: params?.name, key: req.headers.authorization, url: req.url, version: req.headers['mcp-protocol-version'], call: req.headers['legan-call-id'], text }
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

const through = (t, { origin }, { clock, ...more } = {}) => {
  const api = createApi({ server: origin, token: 'made-up', ...(clock && { clock }) })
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

async function refusedUpload(t, { url, secret }, framing = 'Content-Length: 2000001') {
  const { port, host } = new URL(url)
  const socket = connect(port, '127.0.0.1')
  t.after(() => socket.destroy())
  let reply = ''
  socket.on('error', () => {}).on('data', part => { reply += part })
  socket.write(`POST /tools HTTP/1.1\r\nHost: ${host}\r\nAuthorization: Bearer ${secret}\r\n${framing}\r\n\r\n`)
  if (framing === 'Transfer-Encoding: chunked') socket.write(`${(2_000_001).toString(16)}\r\n${'x'.repeat(2_000_001)}\r\n`)
  await eventually(() => reply.includes('\r\n\r\n') || socket.closed, 'the refusal before the upload ends')
  assert.match(reply, /^HTTP\/1.1 413 /)
  assert.match(reply, /\r\nconnection: close\r\n/i)
  assert.ok(!socket.closed)
  assert.match(reply, /\r\ncontent-length: 0\r\n/i)
  assert.ok(reply.endsWith('\r\n\r\n'))
  return socket
}

test('a refusal arrives before the upload ends and the door reads the rest before closing', async t => {
  const door = doorTo(t)
  const agent = await opened(t, door)
  for (const framing of ['Content-Length: 2000001', 'Transfer-Encoding: chunked']) {
    let upload
    door.server.once('request', req => { upload = req })
    const socket = await refusedUpload(t, agent, framing)
    await sleep(30)
    assert.ok(!socket.closed)
    socket.write(framing.startsWith('Content-Length') ? Buffer.alloc(2_000_001) : '1\r\nx\r\n0\r\n\r\n')
    await eventually(() => socket.closed, 'the end of the refused upload')
    assert.ok(upload.complete)
  }
})

test('a refusal cuts off a client that keeps writing', async t => {
  const agent = await opened(t, doorTo(t))
  const socket = await refusedUpload(t, agent, 'Content-Length: 100000000')
  const writing = setInterval(() => socket.write('x'), 10)
  t.after(() => clearInterval(writing))
  await eventually(() => socket.closed, 'the time limit on a refused upload', 2000)
})

test('the door stops reading a refused upload after four MiB', async t => {
  const door = doorTo(t)
  const agent = await opened(t, door)
  let upload
  door.server.once('request', req => { upload = req })
  const socket = await refusedUpload(t, agent, 'Content-Length: 100000000')
  socket.write(Buffer.alloc(8 * 1024 * 1024))
  await eventually(() => upload.socket.destroyed, 'the byte limit on a refused upload')
  assert.ok(upload.socket.bytesRead >= 4 * 1024 * 1024)
  assert.ok(upload.socket.bytesRead < 5 * 1024 * 1024)
})

test('64 unfinished refusals leave room for a call', async t => {
  const door = doorTo(t)
  const agent = await opened(t, door)
  const sockets = await Promise.all(Array.from({ length: 64 }, () => refusedUpload(t, agent)))
  assert.equal((await agent.ask('ping')).status, 200)
  await eventually(() => sockets.every(socket => socket.closed), 'all refused connections to close', 2000)
})

test('the door closes while it is reading a refused upload', async t => {
  const door = doorTo(t)
  const agent = await opened(t, door)
  const socket = await refusedUpload(t, agent)
  door.close()
  await eventually(() => socket.closed, 'the refused connection to close')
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

test('a call that ends in the moment it gets its place takes nobody else out of the line', async () => {
  const places = placesFor(1)
  const [first, second, third] = Array.from({ length: 3 }, () => new AbortController())
  await places.take(first.signal)
  const got = [second, third].map(({ signal }, at) => places.take(signal).then(() => at))
  places.give()
  second.abort()
  assert.equal(await got[0], 0)
  places.give()
  assert.equal(await Promise.race([got[1], sleep(1000, 'still waits')]), 1)
})

test('32 calls at once go to Legan, the next 32 wait in line, and only what comes above them is refused', async t => {
  const waits = []
  const server = await legan(t, { 'tools/call': ({ say }) => waits.push(say) })
  const { ask, call } = await opened(t, doorTo(t, server.tools, KEY))
  const leaves = new AbortController()
  const first = Array.from({ length: 32 }, () => call('message_chat'))
  await eventually(() => waits.length === 32, '32 calls at Legan')
  const left = call('message_chat', { signal: leaves.signal })
  const second = Array.from({ length: 31 }, () => call('message_chat'))
  await eventually(async () => (await ask('ping')).status === 503, 'a full line')
  assert.equal(waits.length, 32)
  leaves.abort()
  await assert.rejects(left)
  await eventually(async () => (await ask('ping')).status === 200, 'the place of the call that left')
  for (const say of waits.splice(0)) say({ content: [] })
  await eventually(() => waits.length === 31, 'the calls of the line at Legan')
  for (const say of waits) say({ content: [] })
  assert.ok((await Promise.all([...first, ...second])).every(({ status }) => status === 200))
  assert.equal(server.asked('tools/call'), 63)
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

for (const [name, breaks] of Object.entries({
  'the connection breaks': ({ res }) => res.destroy(),
  'the server starts again': ({ say }) => say({}, 503),
  'the answer stops behind its signs of life': ({ res }) => { res.writeHead(200, { 'content-type': 'application/json' }).write('  '); setTimeout(() => res.destroy(), 20) },
  'the answer stops in the middle': ({ res }) => { res.writeHead(200, { 'content-type': 'application/json' }).write(' {"jsonrpc"'); setTimeout(() => res.destroy(), 20) },
})) test(`when ${name}, a call that Legan knows by its id goes once more with the same id, and the next call has another`, async t => {
  const server = await legan(t, { 'tools/call': one => one.times === 1 ? breaks(one) : one.say({ content: [{ type: 'text', text: 'started' }] }) })
  const { ask, call } = await opened(t, through(t, server))
  await ask('tools/list')
  assert.equal((await call('start_subagent')).result.content[0].text, 'started')
  assert.equal((await call('start_subagent')).status, 200)
  const [first, again, next, ...more] = server.heard.filter(({ name: one }) => one === 'start_subagent')
  assert.deepEqual([again.call, again.text, more.length], [first.call, first.text, 0])
  assert.match(first.call, /^[0-9a-f]{32}$/)
  assert.notEqual(next.call, first.call)
})

test('a call that breaks twice is not sent a third time, and a tool without the mark of Legan goes once and has no id', async t => {
  const server = await legan(t, { 'tools/call': ({ res }) => res.destroy() })
  const { ask, call } = await opened(t, through(t, server))
  await ask('tools/list')
  assert.deepEqual([(await call('start_subagent')).status, (await call('message_chat')).status], [502, 502])
  const names = server.heard.filter(({ method }) => method === 'tools/call')
  assert.deepEqual(names.map(({ name }) => name), ['start_subagent', 'start_subagent', 'message_chat'])
  assert.equal(names.at(-1).call, undefined)
})

test('a slow answer of a tool that reads is not cut the second time', async t => {
  const server = await legan(t, { 'tools/call': async ({ say }) => { await sleep(600); say({ content: [] }) } })
  const { ask, call } = await opened(t, doorTo(t, server.tools, KEY, { readMs: 200 }))
  await ask('tools/list')
  assert.equal((await call('find_chats')).status, 200)
  assert.equal(server.asked('tools/call'), 2)
})

test('after a computer slept, every tool takes a new connection, although the old one still looks open', async t => {
  let now = 1_000_000
  const server = await legan(t)
  const { ask, call } = await opened(t, through(t, server, { clock: () => now }))
  await ask('tools/list')
  for (const name of ['find_chats', 'message_chat', 'start_subagent']) assert.equal((await call(name)).status, 200)
  for (const [name, slept] of [['find_chats', 61_000], ['start_subagent', 61_000], ['message_chat', 61_000], ['message_chat', -61_000]]) {
    const at = server.connections()
    now += slept
    assert.equal((await call(name)).status, 200)
    assert.equal(server.connections(), at + 1, `${name} after ${slept} ms`)
  }
})

test('connections that are dead without a word cost a tool of Legan nothing but one more try', async t => {
  const server = await legan(t)
  const cut = new Set()
  const between = createProxy(near => {
    const far = connect(new URL(server.origin).port, '127.0.0.1')
    near.on('data', part => cut.has(near) ? near.resetAndDestroy() : far.write(part)).on('error', () => far.destroy()).on('close', () => far.destroy())
    far.on('data', part => near.write(part)).on('error', () => near.destroy()).on('close', () => near.destroy())
    lines.add(near)
  })
  const lines = new Set()
  await new Promise(done => between.listen(0, '127.0.0.1', done))
  t.after(() => { for (const one of lines) one.destroy(); between.close() })
  const { ask, call } = await opened(t, through(t, { origin: `http://127.0.0.1:${between.address().port}` }))
  await ask('tools/list')
  await Promise.all(['find_chats', 'find_chats', 'start_subagent'].map(name => call(name)))
  for (const name of ['start_subagent', 'find_chats']) {
    for (const one of lines) cut.add(one)
    const before = server.asked('tools/call')
    assert.equal((await call(name)).status, 200, name)
    assert.equal(server.asked('tools/call'), before + 1)
  }
})

test('a door that closes while it opens is closed, and waits for nothing', async t => {
  const door = doorTo(t, 'http://127.0.0.1:9', KEY)
  const opening = door.open(SETTINGS)
  door.close()
  await opening
  assert.ok(!door.server.listening)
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
