import assert from 'node:assert/strict'
import { connect, createServer as tcp } from 'node:net'
import { test } from 'node:test'
import { setFlagsFromString } from 'node:v8'
import { runInNewContext } from 'node:vm'
import { gzipSync } from 'node:zlib'
import { LIMITS, createDoor } from '../hub.mjs'
import { within } from './clock.mjs'
import { HUBS_SAY, ask, begin, bytesOf, freePort, listen, standInProvider, waitEvent } from './hub-provider.mjs'
import { eventually, sleep } from './harness.mjs'

const KEY = 'made-up-provider-key-0123456789'
const CALLER_KEY = `lgh_${'c'.repeat(43)}`
const MB = 1024 * 1024
const laptop = { id: 'caller-1', name: 'Laptop' }

const account = (address, more = {}) => ({ id: 'a1', kind: 'key', label: 'Work key', form: 'anthropic', address, key: KEY, models: null, on: true, addedAt: '2026-12-24T00:00:00.000Z', ...more })

async function setup(t, { accounts, admit, limits, answer, more } = {}) {
  const provider = await standInProvider(t, answer)
  const lines = []
  const counts = { admitted: 0, done: 0 }
  const list = accounts?.(provider.address) ?? [account(provider.address, more)]
  const door = createDoor({
    admit: admit ?? (async () => { counts.admitted++; return { caller: laptop, done: () => { counts.done++ } } }),
    accounts: () => list,
    usage: { begin() {}, add() {} }, limits, log: line => lines.push(line),
  })
  const port = await listen(door.server)
  t.after(() => door.close({ waitMs: 0 }))
  return { provider, door, port, lines, counts, list }
}

const said = ({ body }) => JSON.parse(body).error.message

async function settled(read) {
  let before = -1
  await eventually(() => {
    const now = read()
    if (now === before) return true
    before = now
    return false
  }, 'the number of bytes sent to stop growing', 20_000, { pause: () => sleep(300) })
  return before
}

for (const [form, path] of [['anthropic', '/v1/messages?beta=true'], ['responses', '/v1/responses']]) {
  test(`${form}: a piece reaches the caller before the provider has sent the next one, and nothing is changed`, async t => {
    const pieces = ['event: message_start\ndata: {"a":1}\n\n', 'data: {"text":"Xin chào"}\r\n\r\n', 'data: [DONE]\n\n']
    let next
    const { provider, port } = await setup(t, {
      more: { form },
      answer: async (_, res) => {
        res.writeHead(200, { 'content-type': 'text/event-stream' })
        for (const piece of pieces) {
          res.write(piece)
          await within(20_000, new Promise(ok => { next = ok }), 'the caller to read the streamed piece')
        }
        res.end()
      },
    })
    const body = '{"model":"m",  "stream":true, "text":"chào"}'
    const { req, answered } = begin(port, { path })
    req.end(body)
    const res = await answered
    assert.equal(res.statusCode, 200)
    assert.equal(res.headers['content-type'], 'text/event-stream')
    const reader = res[Symbol.asyncIterator]()
    for (const piece of pieces) {
      assert.equal(String((await within(15_000, reader.next(), 'the next streamed answer piece')).value), piece)
      next()
    }
    assert.equal((await within(15_000, reader.next(), 'the end of the streamed answer')).done, true)
    assert.equal(provider.requests[0].path, path)
    assert.equal(String(provider.requests[0].body), body)
  })
}

test('the headers of an answer arrive before its first piece', async t => {
  const { port } = await setup(t, { answer: (_, res) => res.writeHead(200, { 'request-id': 'r1' }).flushHeaders() })
  const { req, answered } = begin(port)
  req.end('{}')
  assert.equal((await answered).headers['request-id'], 'r1')
  req.on('error', () => {})
  req.destroy()
})

test('count_tokens, compact and models are forwarded, each to an account of its form', async t => {
  const { provider, port } = await setup(t, {
    accounts: address => [account(`${address}/claude`), account(`${address}/open`, { id: 'a2', form: 'responses' })],
    answer: (_, res, seen) => res.end(seen.path),
  })
  const path = async options => String((await ask(port, options)).body)
  assert.equal(await path({ path: '/v1/messages/count_tokens?beta=true', body: '{}' }), '/claude/v1/messages/count_tokens?beta=true')
  assert.equal(await path({ path: '/v1/responses/compact', body: '{}' }), '/open/v1/responses/compact')
  assert.equal(await path({ method: 'GET', path: '/v1/models?limit=5', headers: { 'anthropic-version': '2023-06-01' } }), '/claude/v1/models?limit=5')
  assert.equal(await path({ method: 'GET', path: '/v1/models' }), '/open/v1/models')
  assert.equal(provider.requests.length, 4)
})

test('a prompt close to the cap passes whole, at once, slowly, and to a provider that reads slowly', async t => {
  const { provider, port } = await setup(t, { limits: { idleMs: 400 } })
  const body = Buffer.alloc(LIMITS.body, 'abcdefg')
  assert.equal((await ask(port, { body })).status, 200)
  assert.ok(provider.requests[0].body.equals(body))

  const slow = begin(port, { headers: { 'transfer-encoding': 'chunked' } })
  for (let i = 0; i < 8; i++) {
    slow.req.write(`piece ${i};`)
    await sleep(100)
  }
  slow.req.end()
  assert.equal((await slow.answered).statusCode, 200)
  assert.equal(String(provider.requests[1].body), Array.from({ length: 8 }, (_, i) => `piece ${i};`).join(''))

  provider.holdsBody = true
  provider.answer = async (req, res) => {
    let size = 0
    for await (const piece of req) {
      if (size % (8 * MB) < piece.length) await sleep(20)
      size += piece.length
    }
    res.end(String(size))
  }
  assert.equal(String((await ask(port, { body })).body), String(LIMITS.body))
})

test('a prompt above the cap is refused in the form of the caller, and the provider hears nothing', async t => {
  const { provider, port, counts } = await setup(t, { limits: { body: MB } })
  const body = Buffer.alloc(4 * MB)
  const declared = await ask(port, { body })
  assert.equal(declared.status, 413)
  assert.equal(JSON.parse(declared.body).type, 'error')
  assert.equal(JSON.parse(declared.body).error.type, 'request_too_large')
  const { req, answered } = begin(port, { path: '/v1/responses', headers: { 'transfer-encoding': 'chunked' } })
  req.end(body)
  const counted = await answered
  assert.equal(counted.statusCode, 413)
  assert.equal(typeof JSON.parse(await bytesOf(counted)).error.message, 'string')
  assert.equal(provider.requests.length, 0)
  await eventually(() => counts.done === 2)
})

test('a prompt that is declared too large is refused before it is sent', async t => {
  const { port } = await setup(t, { limits: { body: MB, lingerMs: 100 } })
  const { req, answered } = begin(port, { headers: { 'content-length': 2 * MB } })
  req.flushHeaders()
  assert.equal((await answered).statusCode, 413)
  req.destroy()
})

test('a caller that sends its whole prompt before it reads still gets the refusal', async t => {
  const { port } = await setup(t, { limits: { body: MB } })
  const socket = connect(port, '127.0.0.1')
  const failures = []
  socket.on('error', error => failures.push(error.code))
  t.after(() => socket.destroy())
  await waitEvent(socket, 'connect', 'the caller to connect to the hub')
  socket.pause()
  const length = 24 * MB
  socket.write(`POST /v1/messages HTTP/1.1\r\nhost: x\r\ncontent-length: ${length}\r\n\r\n`)
  await within(20_000, new Promise((ok, no) => socket.write(Buffer.alloc(length), error => error ? no(error) : ok())), 'the caller to send the entire prompt')
  await sleep(100)
  assert.deepEqual(failures, [])
  assert.match(String(await bytesOf(socket)), /^HTTP\/1\.1 413 /)
})

test('the door reads no prompt before the caller is let in', async t => {
  let letIn
  const asked = new Promise(ok => { letIn = ok })
  const { port } = await setup(t, { admit: async () => { await asked; return { caller: laptop, done() {} } } })
  const { req, answered } = begin(port, { headers: { 'transfer-encoding': 'chunked' } })
  let taken = 0
  const piece = Buffer.alloc(64 * 1024)
  const pump = (async () => {
    for (let i = 0; i < 40 * 16; i++) {
      if (!req.write(piece)) await waitEvent(req, 'drain', `the prompt to drain after ${taken} bytes`)
      taken += piece.length
    }
    req.end()
  })()
  pump.catch(() => {})
  try {
    const held = await settled(() => taken)
    assert.ok(held < 30 * MB)
  } finally {
    letIn()
    await within(30_000, pump, 'the admitted caller to finish sending its prompt')
  }
  assert.equal((await answered).statusCode, 200)
})

test('only a prompt that fits is asked for when the caller waits for a yes', async t => {
  const { port } = await setup(t, { limits: { body: MB, lingerMs: 100 } })
  const wait = async length => {
    const { req, answered } = begin(port, { headers: { expect: '100-continue', 'content-length': length } })
    let asked = false
    req.on('continue', () => { asked = true; req.end(Buffer.alloc(length)) })
    req.flushHeaders()
    const { statusCode } = await answered
    req.destroy()
    return [statusCode, asked]
  }
  assert.deepEqual(await wait(2 * MB), [413, false])
  assert.deepEqual(await wait(MB), [200, true])
})

test('a prompt is let go when its answer starts, not when it ends', async t => {
  setFlagsFromString('--expose-gc')
  const collect = runInNewContext('gc')
  const { port, provider } = await setup(t)
  provider.holdsBody = true
  provider.answer = async (req, res) => {
    for await (const _ of req);
    res.write('one ')
  }
  const body = Buffer.alloc(25 * MB, 'x')
  collect()
  const before = process.memoryUsage().arrayBuffers
  const open = Array.from({ length: 4 }, () => begin(port))
  for (const { req } of open) req.end(body)
  for (const { answered } of open) await waitEvent(await answered, 'data', 'the first response bytes for each open prompt')
  const held = () => {
    collect()
    return process.memoryUsage().arrayBuffers - before
  }
  await eventually(() => held() < 25 * MB, 'the prompts to be let go', 3000)
  for (const { req } of open) req.destroy()
})

test('a prompt that stops arriving is refused', async t => {
  const { port, provider } = await setup(t, { limits: { idleMs: 100, lingerMs: 100 } })
  const { req, answered } = begin(port, { headers: { 'content-length': 100 } })
  req.write('{')
  assert.equal((await answered).statusCode, 408)
  req.destroy()
  assert.equal(provider.requests.length, 0)
})

test('a caller that reads slowly holds the provider back, then gets every byte', async t => {
  const total = 128 * MB
  let sent = 0
  const { port } = await setup(t, {
    answer: async (_, res) => {
      const piece = Buffer.alloc(256 * 1024, 'x')
      for (; sent < total; sent += piece.length) if (!res.write(piece)) await waitEvent(res, 'drain', `the provider response to drain after ${sent} bytes`)
      res.end()
    },
  })
  const { req, answered } = begin(port)
  req.end('{}')
  const res = await answered
  const held = await settled(() => sent)
  assert.ok(held > 0 && held < 40 * MB, `the provider could send ${held} bytes to a caller that read none`)
  let got = 0
  for await (const piece of res) got += piece.length
  assert.equal(got, total)
})

test('the request to the provider ends when the caller leaves, before and during the answer', async t => {
  const { provider, port, door, counts } = await setup(t, { answer: () => {} })
  const before = begin(port)
  before.req.end('{}')
  await eventually(() => provider.requests.length === 1)
  assert.equal(door.open(), 1)
  before.req.destroy()
  await eventually(() => provider.requests[0].left)

  provider.answer = (_, res) => res.write('data: 1\n\n')
  const during = begin(port)
  during.req.end('{}')
  await waitEvent(await during.answered, 'data', 'the provider to begin answering before the caller leaves')
  assert.equal(provider.requests[1].left, false)
  during.req.destroy()
  await eventually(() => provider.requests[1].left)
  await eventually(() => door.open() === 0 && counts.done === 2)
})

test('a caller that leaves while it is checked or while it sends reaches no provider', async t => {
  let letIn
  let done = 0
  const { provider, port } = await setup(t, { admit: () => new Promise(ok => { letIn = () => ok({ caller: laptop, done: () => { done++ } }) }) })
  const checked = begin(port)
  checked.req.end('{}')
  await eventually(() => letIn, 'the hub to check the caller')
  checked.req.destroy()
  await sleep(50)
  letIn()
  await eventually(() => done === 1, 'the first caller to leave')

  letIn = null
  const sending = begin(port, { headers: { 'content-length': 100 } })
  sending.req.write('{')
  await eventually(() => letIn, 'the hub to check the caller')
  letIn()
  await sleep(50)
  sending.req.destroy()
  await eventually(() => done === 2, 'the second caller to leave')
  assert.equal(provider.requests.length, 0)
})

for (const [name, headers] of [['with a length', { 'content-length': 1000 }], ['in pieces', {}]]) {
  test(`a provider that breaks off in an answer ${name} cuts the caller`, async t => {
    const { port, lines } = await setup(t, {
      answer: async (_, res) => {
        res.writeHead(200, headers).write('data: 1\n\n')
        await sleep(50)
        res.destroy()
      },
    })
    const { req, answered } = begin(port)
    req.end('{}')
    await assert.rejects(bytesOf(await answered))
    await eventually(() => lines.length === 1)
    assert.match(lines[0], /cut/)
  })
}

const MANAGEMENT = ['/v0/management/config', '/v0/management/auth-files', '/v0/management/api-call', '/v8/management/usage', '/management.html', '/keep-alive', '/v1/tunnel', '/plugins', '/plugin/x', '/credentials/download', '/oauth/callback', '/config']
const ELSEWHERE = ['/', '/v1', '/v1/chat', '/v1/completions', '/hub/join', '/hub/me', '/v1beta/models/x', '/backend-api/codex/responses', '/v1/files', '/v1/models/m', '/v1/responses/abc', '/healthz']
const SPELLINGS = ['//v1/messages', '/v1//messages', '/v1/messages/', '/V1/messages', '/v1/%6dessages', '/v1/x/../messages', '/./v1/messages', '/v1/messages;x', '/v1/messages/../../v0/management/config', '/v1/messages%3Fbeta', '/v1\\messages', 'http://127.0.0.1/v1/messages', '/constructor']

test('every path that is not on the list is refused, for every method, in the form of the caller', async t => {
  const { provider, port } = await setup(t)
  for (const path of [...MANAGEMENT, ...ELSEWHERE, ...SPELLINGS]) {
    for (const method of ['GET', 'POST', 'PUT', 'DELETE']) assert.equal((await ask(port, { method, path })).status, 404, `${method} ${path}`)
  }
  for (const [method, path] of [['GET', '/v1/messages'], ['PUT', '/v1/messages'], ['GET', '/v1/responses'], ['POST', '/v1/models'], ['DELETE', '/v1/models'], ['OPTIONS', '/v1/messages'], ['HEAD', '/v1/models'], ['GET', '/v1/chat/completions']]) {
    assert.equal((await ask(port, { method, path })).status, 404, `${method} ${path}`)
  }
  const claude = JSON.parse((await ask(port, { path: '/v1/files', headers: { 'anthropic-version': '2023-06-01' } })).body)
  assert.deepEqual([claude.type, claude.error.type], ['error', 'not_found_error'])
  const other = JSON.parse((await ask(port, { path: '/v1/files' })).body)
  assert.deepEqual([other.type, other.error.message, claude.error.message], [undefined, HUBS_SAY, HUBS_SAY])
  assert.equal(provider.requests.length, 0)
  assert.equal((await ask(port, { body: '{}' })).status, 200, 'the same door answers a path on the list')
})

test('a WebSocket is refused before the caller is even checked', async t => {
  const { provider, port, counts } = await setup(t)
  const socket = connect(port, '127.0.0.1')
  socket.write('GET /v1/responses HTTP/1.1\r\nhost: x\r\nconnection: Upgrade\r\nupgrade: websocket\r\nsec-websocket-version: 13\r\nsec-websocket-key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n')
  const answer = String(await bytesOf(socket))
  assert.match(answer, /^HTTP\/1\.1 426 /)
  assert.equal(counts.admitted, 0)
  assert.equal(provider.requests.length, 0)
})

const SENT = {
  'x-api-key': CALLER_KEY, authorization: `Bearer ${CALLER_KEY}`, cookie: 'a=b', forwarded: 'for=1.2.3.4', 'x-forwarded-for': '1.2.3.4', 'x-forwarded-host': 'x', 'x-real-ip': '1.2.3.4',
  'proxy-authorization': 'Basic eA==', 'proxy-connection': 'keep-alive', 'tailscale-user-login': 'me@example.com', 'x-legan-caller': 'Desktop', 'chatgpt-account-id': 'acc', te: 'trailers', 'keep-alive': 'timeout=5',
  connection: 'keep-alive, x-only-here', 'x-only-here': '1', 'accept-encoding': 'gzip, br', expect: '100-continue',
  'anthropic-version': '2023-06-01', 'anthropic-beta': 'one,two', 'user-agent': 'a-program/1.0', 'content-type': 'application/json', session_id: 's1',
}
const KEPT = { 'anthropic-version': '2023-06-01', 'anthropic-beta': 'one,two', 'user-agent': 'a-program/1.0', 'content-type': 'application/json', session_id: 's1', 'accept-encoding': 'identity', 'content-length': '2', connection: 'close' }

test('the provider gets the headers of the caller without its key and its network, and with the key of the account', async t => {
  const { provider, port, list } = await setup(t, { accounts: address => [account(address), account(address, { id: 'a2', form: 'responses' })] })
  const host = new URL(provider.address).host
  const seen = async path => {
    assert.equal((await ask(port, { path, headers: SENT, body: '{}' })).status, 200)
    return provider.requests.at(-1).headers
  }
  assert.deepEqual({ ...await seen('/v1/messages') }, { ...KEPT, host, 'x-api-key': KEY, authorization: `Bearer ${KEY}` })
  assert.deepEqual({ ...await seen('/v1/responses') }, { ...KEPT, host, authorization: `Bearer ${KEY}` })
  for (const one of list) Object.assign(one, { kind: 'local', key: null })
  assert.deepEqual({ ...await seen('/v1/messages') }, { ...KEPT, host })
  assert.deepEqual({ ...await seen('/v1/responses') }, { ...KEPT, host })
})

test('the caller gets the headers of the provider without cookies and without those of the connection', async t => {
  const { port } = await setup(t, {
    answer: (_, res) => res.writeHead(201, { 'set-cookie': ['a=1', 'b=2'], connection: 'x-inner', 'x-inner': '1', 'proxy-authenticate': 'Basic', 'request-id': 'r1', 'anthropic-ratelimit-requests-remaining': '9', 'content-type': 'application/json', 'content-length': '2' }).end('{}'),
  })
  const { status, headers } = await ask(port, { body: '{}' })
  assert.equal(status, 201)
  for (const name of ['set-cookie', 'x-inner', 'proxy-authenticate']) assert.equal(headers[name], undefined, name)
  assert.deepEqual([headers['request-id'], headers['anthropic-ratelimit-requests-remaining'], headers['content-type'], headers['content-length']], ['r1', '9', 'application/json', '2'])
})

for (const [form, path] of [['anthropic', '/v1/messages'], ['responses', '/v1/responses']]) {
  for (const refused of [401, 403]) {
    test(`${form}: a provider that refuses the account with ${refused} gives 403 and the label, never its own words`, async t => {
      const { port, lines } = await setup(t, { more: { form }, answer: (_, res) => res.writeHead(refused, { 'x-inner': 'secret words' }).end(`secret words ${KEY}`) })
      const answer = await ask(port, { path, body: '{}' })
      assert.equal(answer.status, 403)
      assert.equal(said(answer), 'The account Work key on the hub was refused by its provider.')
      assert.doesNotMatch(JSON.stringify(answer.headers) + answer.body + lines, /secret words|made-up/)
    })
  }
}

test('another error passes on with its status and body, and a key in it is taken out, also when it is split', async t => {
  const text = `{"error":"bad key ${KEY}, ${KEY}; chào made-up-"}`
  const at = text.indexOf(KEY) + 9
  const { port, provider, lines } = await setup(t, {
    answer: async (_, res) => {
      res.writeHead(429, { 'retry-after': '7', 'x-echo': `Bearer ${KEY}` })
      res.write(text.slice(0, at))
      await sleep(50)
      res.end(text.slice(at))
    },
  })
  const split = await ask(port, { body: '{}' })
  assert.deepEqual([split.status, split.headers['retry-after'], split.headers['x-echo']], [429, '7', 'Bearer [redacted]'])
  assert.equal(String(split.body), text.replaceAll(KEY, '[redacted]'))

  provider.answer = (_, res) => res.writeHead(500, { 'content-length': Buffer.byteLength(text) }).end(text)
  assert.equal(String((await ask(port, { body: '{}' })).body), text.replaceAll(KEY, '[redacted]'))

  provider.answer = (_, res) => res.writeHead(500, { 'content-encoding': 'gzip' }).end(gzipSync(text))
  const packed = await ask(port, { body: '{}' })
  assert.deepEqual([packed.status, packed.headers['content-encoding']], [500, undefined])
  assert.match(said(packed), /Work key/)
  assert.doesNotMatch(lines.join('\n'), /made-up|lgh_/)
})

test('a redirect is not followed', async t => {
  const other = await standInProvider(t)
  const { port, provider } = await setup(t)
  for (const status of [301, 302, 307, 308]) {
    provider.answer = (_, res) => res.writeHead(status, { location: `${other.address}/v1/messages` }).end()
    const answer = await ask(port, { body: '{}' })
    assert.equal(answer.status, 502)
    assert.equal(answer.headers.location, undefined)
    assert.match(said(answer), /Work key/)
  }
  assert.equal(other.requests.length, 0)
})

test('a provider that can’t be reached gives 502 with the label and not the address', async t => {
  const silent = tcp(() => {})
  const waiting = await listen(silent)
  t.after(() => silent.close())
  const nobody = await freePort()
  const { port, list, provider, lines } = await setup(t, { limits: { connectMs: 200 } })
  const failing = async () => {
    const answer = await ask(port, { body: '{}' })
    assert.equal(answer.status, 502)
    assert.match(said(answer), /Work key/)
    assert.doesNotMatch(said(answer) + lines, /127\.0\.0\.1|made-up|not an address/)
  }
  list[0].address = `http://127.0.0.1:${nobody}`
  await failing()
  list[0].address = `https://127.0.0.1:${waiting}`
  await failing()
  list[0].address = 'not an address'
  await failing()
  list[0].address = provider.address
  provider.answer = (_, res) => res.destroy()
  await failing()
})

test('a long wait for the answer and a long pause in it survive every limit', async t => {
  const { port } = await setup(t, {
    limits: { idleMs: 50, connectMs: 50, lingerMs: 50 },
    answer: async (_, res) => {
      await sleep(400)
      res.write('one ')
      await sleep(400)
      res.end('two')
    },
  })
  assert.equal(String((await ask(port, { body: '{}' })).body), 'one two')
})

test('the server of the door sets no limit on the time of a request', async t => {
  const { door } = await setup(t)
  assert.deepEqual([door.server.requestTimeout, door.server.timeout], [0, 0])
})

test('the first account in the list that is on, has the form and allows the model serves the request', async t => {
  const { port, list, provider } = await setup(t, {
    accounts: address => [
      account(`${address}/off`, { on: false }),
      account(`${address}/other-form`, { form: 'responses' }),
      account(`${address}/local`, { label: 'Local', models: ['small', 'smaller'] }),
      account(`${address}/first`),
      account(`${address}/second`),
    ],
    answer: (_, res, seen) => res.end(seen.path.split('/')[1]),
  })
  const served = async body => String((await ask(port, { body })).body)
  assert.equal(await served('{"model":"smaller"}'), 'local')
  assert.equal(await served('{"model":"large"}'), 'first')
  assert.equal(await served('{"messages":[{"model":"small"}]}'), 'first')
  assert.equal(await served('not json'), 'first')
  list[3].on = false
  assert.equal(await served('{"model":"large"}'), 'second')
  list[4].models = ['medium']
  const asked = provider.requests.length
  for (const body of ['{"model":"large"}', 'null', '{"model":["medium"]}']) {
    const none = await ask(port, { body })
    assert.equal(none.status, 403)
    assert.equal(typeof said(none), 'string')
  }
  assert.equal(provider.requests.length, asked)
  assert.equal(String((await ask(port, { method: 'GET', path: '/v1/models', headers: { 'anthropic-version': '1' } })).body), 'local')
})

test('a prompt that names no model is read once, however many accounts there are', async t => {
  const { port } = await setup(t, { accounts: address => ['a', 'b', 'c'].map(id => account(address, { id, models: [id] })) })
  const body = '{"messages":["only this one"]}'
  const parse = t.mock.method(JSON, 'parse')
  assert.equal((await ask(port, { body })).status, 403)
  assert.equal(parse.mock.calls.filter(call => call.arguments[0].toString() === body).length, 1)
})

test('a door is never made without a check of who may call', () => {
  assert.throws(() => createDoor({ accounts: () => [] }), TypeError)
})

test('a caller that is not let in gets a status and nothing else, and the connection is closed', async t => {
  let answer
  const { port, provider, lines } = await setup(t, { admit: async () => answer(), limits: { lingerMs: 100 } })
  const outcomes = [[() => ({ status: 401, reason: 'other_device' }), 401], [() => { throw new Error('planted words') }, 503], [() => undefined, 503], [() => ({}), 503]]
  for (const [outcome, status] of outcomes) {
    answer = outcome
    for (const body of [undefined, '{}', Buffer.alloc(MB / 2)]) {
      const refused = await ask(port, { body })
      assert.deepEqual([refused.status, refused.body.length, refused.headers.connection], [status, 0, 'close'])
    }
  }
  assert.doesNotMatch(lines.join('\n'), /planted words|other_device/)
  assert.equal(provider.requests.length, 0)
})

test('a caller that is not let in is cut when it goes on sending', async t => {
  const { port } = await setup(t, { admit: async () => ({ status: 401, reason: 'no_key' }) })
  const socket = connect(port, '127.0.0.1')
  socket.on('error', () => {})
  let closed = false
  socket.on('close', () => { closed = true })
  socket.resume()
  socket.write('POST /v1/messages HTTP/1.1\r\nhost: x\r\ncontent-length: 1000000000\r\n\r\n')
  const piece = Buffer.alloc(MB)
  let taken = 0
  t.after(() => socket.destroy())
  while (taken < 200 * MB) {
    if (closed) break
    const error = await within(20_000, new Promise(ok => socket.write(piece, ok)), `the refused socket write after ${taken} bytes`)
    if (error) break
    taken += piece.length
  }
  assert.ok(taken < 40 * MB, `the door took ${taken} bytes from a caller it had refused`)
  await eventually(() => closed, 'the refused socket to close')
})

test('a known caller with too many requests open is told so in its form', async t => {
  const { port } = await setup(t, { admit: async () => ({ status: 429, reason: 'busy' }) })
  const claude = await ask(port, { body: '{}' })
  assert.deepEqual([claude.status, JSON.parse(claude.body).error.type], [429, 'rate_limit_error'])
  const codex = await ask(port, { path: '/v1/responses', body: '{}' })
  assert.deepEqual([codex.status, said(codex)], [429, said(claude)])
})

test('the hub answers only so many requests at once, and the next one is told to come back', async t => {
  const { port, door, counts, provider } = await setup(t, { limits: { all: 2 }, answer: () => {} })
  const open = [begin(port), begin(port)]
  for (const { req } of open) req.end('{}')
  await eventually(() => provider.requests.length === 2)
  const refused = await ask(port, { body: '{}' })
  assert.equal(refused.status, 503)
  assert.equal(typeof said(refused), 'string')
  await eventually(() => counts.done === 1)
  open[0].req.destroy()
  await eventually(() => door.open() === 1)
  provider.answer = (_, res) => res.end('{}')
  assert.equal((await ask(port, { body: '{}' })).status, 200)
})

test('the log says who, which account, which form and the status, on one line', async t => {
  const { port, lines } = await setup(t, { more: { label: 'Work\nkey' } })
  await ask(port, { path: '/v1/messages?secret=query', headers: SENT, body: '{"model":"m","prompt":"private"}' })
  await eventually(() => lines.length === 1)
  assert.equal(lines[0], 'hub: Laptop, Work key, anthropic: 200 done')
})

test('closing lets a running answer finish, takes nothing new, and cuts what is left after the wait', async t => {
  let finish
  const { port, door } = await setup(t, { answer: async (_, res) => { res.write('one '); await new Promise(ok => { finish = ok }); res.end('two') } })
  const running = begin(port)
  running.req.end('{}')
  const res = await running.answered
  const closed = door.close({ waitMs: 5000 })
  await assert.rejects(ask(port, { body: '{}' }))
  finish()
  assert.equal(String(await bytesOf(res)), 'one two')
  await within(20_000, closed, 'the hub to close after the last answer')
  assert.equal(door.open(), 0)

  const other = await setup(t, { answer: (_, res) => res.write('one ') })
  const cut = begin(other.port)
  cut.req.end('{}')
  const left = await cut.answered
  await Promise.all([assert.rejects(bytesOf(left)), other.door.close({ waitMs: 50 })])
})

test('a teammate can’t choose which account of the hub answers', async t => {
  const guest = { id: 'guest-1', name: 'Mira', guest: true }
  const { provider, port } = await setup(t, {
    admit: async () => ({ caller: guest, done() {} }),
    accounts: address => [account(address, { id: 'first', key: 'made-up-first-key' }), account(address, { id: 'second', key: 'made-up-second-key' })],
  })
  for (const [method, path] of [['POST', 'second/v1/messages'], ['POST', 'gone/v1/messages'], ['GET', 'second/model'], ['GET', 'second/v1/models']]) {
    const { status } = await ask(port, { method, path: `/legan/use/${path}`, body: method === 'POST' ? '{"model":"m"}' : '' })
    assert.deepEqual([status, provider.requests.length], [404, 0], path)
  }
})

test('the hub takes only an account’s id and its own addresses after the choice, and says on each answer that it knows them', async t => {
  const { provider, port } = await setup(t, { accounts: address => [account(address, { id: 'first', key: 'made-up-first-key' }), account(address, { id: 'second', key: 'made-up-second-key' })] })
  const at = (path, method = 'POST') => ask(port, { method, path: `/legan/use/${path}`, body: method === 'POST' ? '{"model":"m"}' : '' })
  for (const odd of ['', 'second', 'second/', 'sec%6Fnd/v1/messages', 'a b/v1/messages', `${'a'.repeat(65)}/v1/messages`, '../v1/messages', 'second//v1/messages', 'second/legan/model', 'second/legan/use/first/v1/messages', 'second/v1/files']) {
    const { status, headers } = await at(encodeURI(odd).replace('%25', '%'))
    assert.deepEqual([status, headers['x-legan-named'], provider.requests.length], [404, '1', 0], odd)
  }
  const model = await at('second/model', 'GET')
  assert.deepEqual([model.status, model.headers['x-legan-named'], JSON.parse(model.body)], [200, '1', { model: null, responses: null }])
  const answer = await at('second/v1/messages?beta=true')
  assert.deepEqual([answer.status, answer.headers['x-legan-named'], provider.requests.map(({ path, headers }) => [path, headers['x-api-key']])], [200, '1', [['/v1/messages?beta=true', 'made-up-second-key']]])
  assert.equal((await ask(port, { body: '{"model":"m"}' })).headers['x-legan-named'], undefined)
})
