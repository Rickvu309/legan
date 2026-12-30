import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Server } from '@modelcontextprotocol/server'
import { z } from 'zod'
import { waitFor } from '../../platform/testing/index.ts'
import { INSTRUCTIONS, listed } from './door.ts'
import type { Platform } from '../../platform/index.ts'
import { ADDRESS, call, doorway, heard, modern, overHttp } from './testing/doorway.ts'
import type { AgentTool, ReadTool, WriteTool } from './types.ts'

const DOCUMENT = 'https://mcp.legan.test/.well-known/oauth-protected-resource/mcp'
const HOUR = 60 * 60_000
const LIST = { jsonrpc: '2.0', id: 1, method: 'tools/list' }
const labels = { title: 'Stand-in', words: 'Stands in.', app: 'office', level: 'read' } as const

const echoInput = { text: z.string().optional() }
const echo: ReadTool<typeof echoInput> = { ...labels, name: 'echo', writes: false, input: echoInput, use: async ({ text }) => ({ text: text ?? 'nothing', data: {} }) }

function waiting() {
  const seen: AbortSignal[] = []
  const gate = Promise.withResolvers<void>()
  const wait: ReadTool = {
    ...labels, name: 'wait', writes: false, input: {},
    async use(_asked, { signal }) {
      seen.push(signal)
      await gate.promise
      return { text: 'waited', data: {} }
    },
  }
  const save: WriteTool = {
    ...labels, name: 'save', writes: true, destructive: false, idempotent: true, input: {},
    async write(_asked, { signal }) {
      seen.push(signal)
      await gate.promise
      return { records: [], facts: {} }
    },
    answer: async () => ({ text: 'saved', data: {} }),
  }
  return { seen, gate, tools: [wait, save] }
}

const now = (method: string) => {
  const { body, headers } = modern(method)
  return [body, headers] as const
}

const write = (destructive: boolean, idempotent: boolean) => listed({ ...labels, name: 'save', writes: true, destructive, idempotent, input: {}, write: async () => ({ records: [], facts: {} }), answer: async () => ({ text: '', data: {} }) })

const heads = (token: string) => ({ 'x-real-ip': '198.51.100.7', accept: 'application/json, text/event-stream', authorization: `Bearer ${token}`, 'content-type': 'application/json' })

test('without a token that holds, every method is answered 401 with the address of the document that starts a sign-in', async t => {
  const d = await doorway(t, [echo])
  const { token, end } = await d.connect(await d.person())
  const ended = await d.connect(await d.person())
  await ended.end()
  const refused = async (authorization: string | null, label: string) => {
    for (const method of ['POST', 'GET', 'HEAD', 'DELETE']) {
      const res = await d.outside('/mcp', { method, headers: { 'content-type': 'application/json', ...(authorization !== null && { authorization }) }, ...(method === 'POST' && { body: '{}' }) })
      const said = res.headers.get('www-authenticate') ?? ''
      assert.deepEqual([res.status, res.headers.get('cache-control')], [401, 'no-store'], `${method} ${label}`)
      assert.ok(said.startsWith('Bearer '), said)
      assert.ok(said.includes(`resource_metadata="${DOCUMENT}"`), said)
      assert.equal(said.includes('error="invalid_token"'), /^Bearer \S/i.test(authorization ?? ''), `${method} ${label}: ${said}`)
    }
  }
  await refused(null, 'without a token')
  await refused('Basic abc', 'with another scheme')
  await refused('Bearer ', 'with an empty token')
  await refused(`Bearer ${'a'.repeat(43)}`, 'with an unknown token')
  await refused(`Bearer ${ended.token}`, 'after a disconnect')
  assert.equal((await d.outside(new URL(DOCUMENT).pathname)).status, 200)
  for (const scheme of ['Bearer', 'bearer', 'BEARER', 'bEaReR']) assert.equal((await d.post(null, LIST, { authorization: `${scheme} ${token}` })).status, 200, scheme)
  d.clock.advance(HOUR + 1000)
  await refused(`Bearer ${token}`, 'after its hour')
  await end()
})

test('a person who opens the address in a browser gets to the documentation, and a program does not', async t => {
  const d = await doorway(t, [echo])
  const { token } = await d.connect(await d.person())
  const accept = 'text/html,application/xhtml+xml,*/*;q=0.8'
  for (const method of ['GET', 'HEAD']) {
    const res = await d.outside('/mcp', { method, headers: { accept } })
    assert.deepEqual([res.status, res.headers.get('location'), res.headers.get('cache-control'), res.headers.get('vary')], [302, 'https://docs.legan.app', 'no-store', 'Accept'], method)
  }
  for (const [headers, status] of [[{}, 401], [{ accept: 'text/event-stream' }, 401], [{ accept: '*/*' }, 401], [{ accept, authorization: 'Bearer x' }, 401], [{ accept: 'text/event-stream', authorization: `Bearer ${token}` }, 405]] as Array<[Record<string, string>, number]>) {
    assert.equal((await d.outside('/mcp', { headers })).status, status, JSON.stringify(headers))
  }
  assert.equal((await d.post(null, LIST, { accept })).status, 401)
})

test('a connection opens no stream and has no session: GET and DELETE are 405, listening is refused, and nothing is announced', async t => {
  const d = await doorway(t, [echo])
  const { token } = await d.connect(await d.person())
  for (const method of ['GET', 'DELETE']) {
    const res = await d.outside('/mcp', { method, headers: { accept: 'text/event-stream', authorization: `Bearer ${token}` } })
    assert.deepEqual([res.status, res.headers.get('allow')], [405, 'POST'], method)
  }
  const { body, headers } = modern('subscriptions/listen', { notifications: { toolsListChanged: true } })
  const res = await d.post(token, body, headers)
  assert.deepEqual([res.status, (await heard(res)).error?.code], [200, -32603])
  assert.equal((await heard(await d.post(token, { jsonrpc: '2.0', id: 1, method: 'subscriptions/listen', params: { notifications: {} } }))).error?.code, -32601)
  const hello = await d.post(token, { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'test', version: '1' } } })
  assert.equal(hello.headers.get('mcp-session-id'), null)
  const { result } = await heard(hello)
  assert.deepEqual([result?.['protocolVersion'], result?.['capabilities'], result?.['instructions']], ['2025-11-25', { tools: {} }, INSTRUCTIONS])
})

test('each kind of message is answered as its version of the protocol says', async t => {
  const d = await doorway(t, [echo])
  const { token } = await d.connect(await d.person())
  const says = async (body: unknown, headers: Record<string, string> = {}) => {
    const res = await d.post(token, body, headers)
    const text = await res.clone().text()
    return [res.status, text ? ((await heard(res)).error?.code ?? 'ok') : null]
  }
  const ping = { jsonrpc: '2.0', id: 1, method: 'ping' }
  const ready = { jsonrpc: '2.0', method: 'notifications/initialized' }
  const [discover, atNow] = now('server/discover')
  const cases: [label: string, said: readonly [unknown, Record<string, string>?], want: [number, unknown]][] = [
    ['a list', [LIST], [200, 'ok']],
    ['a list in the version of the header', [LIST, { 'mcp-protocol-version': '2025-06-18' }], [200, 'ok']],
    ['a ping', [ping], [200, 'ok']],
    ['a notification', [ready], [202, null]],
    ['an answer to a question nobody asked', [{ jsonrpc: '2.0', id: 9, result: {} }], [202, null]],
    ['an unknown method', [{ jsonrpc: '2.0', id: 1, method: 'resources/list' }], [200, -32601]],
    ['a version nobody has', [LIST, { 'mcp-protocol-version': '1999-01-01' }], [400, -32000]],
    ['a version that needs batches', [LIST, { 'mcp-protocol-version': '2025-03-26' }], [400, -32000]],
    ['several at once', [[ping, LIST]], [400, -32600]],
    ['a list of one', [[ping]], [400, -32600]],
    ['a list of none', [[]], [400, -32600]],
    ['broken JSON', ['{"jsonrpc":'], [400, -32700]],
    ['nothing', [''], [400, -32700]],
    ['no message', [{ hello: 1 }], [400, -32600]],
    ['null', ['null'], [400, -32600]],
    ['another type', [LIST, { 'content-type': 'text/plain' }], [415, -32000]],
    ['an answer nobody can read', [LIST, { accept: 'application/json' }], [406, -32000]],
    ['2026: a list', now('tools/list'), [200, 'ok']],
    ['2026: what is here', [discover, atNow], [200, 'ok']],
    ['2026: a ping, which it no longer has', now('ping'), [404, -32601]],
    ['2026: an unknown method', now('resources/list'), [404, -32601]],
    ['2026: another method in the header', [discover, { ...atNow, 'mcp-method': 'tools/list' }], [400, -32020]],
    ['2026: a version nobody has', [JSON.parse(JSON.stringify(discover).replaceAll('2026-07-28', '2999-01-01')), { ...atNow, 'mcp-protocol-version': '2999-01-01' }], [400, -32022]],
    ['2026: several at once', [[discover], atNow], [400, -32600]],
  ]
  const found = []
  for (const [label, said] of cases) found.push([label, ...await says(...said)])
  assert.deepEqual(found, cases.map(([label, , want]) => [label, ...want]))
  assert.equal(d.platform.logs.filter(line => line['level'] === 'error').length, 0)
})

test('a page of the web, a body over its size and another name are refused at the door too', async t => {
  const d = await doorway(t, [echo])
  const { token } = await d.connect(await d.person())
  assert.equal((await d.post(token, LIST, { origin: 'https://elsewhere.example' })).status, 403)
  assert.equal((await d.post(token, `"${'a'.repeat(1_000_000)}"`)).status, 413)
  assert.equal((await d.post(token, LIST, { host: 'elsewhere.example' })).status, 404)
})

test('without a good token no byte of a body is read', async t => {
  const d = await doorway(t, [echo])
  const { token } = await d.connect(await d.person())
  const sent = async (as: string) => {
    let pulled = 0
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled++
        controller.enqueue(new TextEncoder().encode(JSON.stringify(LIST)))
        controller.close()
      },
    }, { highWaterMark: 0 })
    const length = String(JSON.stringify(LIST).length)
    const res = await d.outside('/mcp', { method: 'POST', headers: { 'content-type': 'application/json', 'content-length': length, accept: 'application/json, text/event-stream', authorization: `Bearer ${as}` }, body, duplex: 'half' } as RequestInit)
    return [res.status, pulled]
  }
  assert.deepEqual(await sent('a'.repeat(43)), [401, 0])
  assert.deepEqual(await sent(token), [200, 1])
})

test('people behind one address do not use up each other’s share, and strangers there do not either', async t => {
  const d = await doorway(t, [echo])
  const [one, two] = [await d.connect(await d.person()), await d.connect(await d.person())]
  const from = { 'x-real-ip': '198.51.100.7' }
  const ping = { jsonrpc: '2.0', method: 'notifications/initialized' }
  const says = async (token: string | null) => (await d.post(token, ping, from)).status
  assert.deepEqual([await says(one.token), await says(two.token)], [202, 202])
  for (let n = 0; n < 1198; n++) await d.post(null, '{}', from)
  assert.deepEqual([await says(null), await says(one.token), await says(two.token)], [429, 202, 202])
  for (let n = 2; n < 1200; n++) assert.equal(await says(one.token), 202, String(n))
  assert.deepEqual([await says(one.token), await says(two.token)], [429, 202])
  await two.end()
  assert.equal(await says(two.token), 401)
  assert.equal(await says(two.token), 429, 'a token that ended counts with the strangers again')
})

test('bodies that are slow to arrive take places of their own person only', async t => {
  const d = await doorway(t, [echo])
  const [one, two] = [await d.connect(await d.person()), await d.connect(await d.person())]
  const text = JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })
  for (const { token } of [one, two]) assert.equal((await d.post(token, text, heads(token))).status, 202)
  for (const length of [{}, { 'content-length': String(text.length) }]) {
    const open: ReadableStreamDefaultController<Uint8Array>[] = []
    const slow = Array.from({ length: 32 }, async () => {
      const body = new ReadableStream<Uint8Array>({ start: controller => void open.push(controller) })
      return (await d.outside('/mcp', { method: 'POST', headers: { ...heads(one.token), ...length }, body, duplex: 'half' } as RequestInit)).status
    })
    await waitFor('every place of one person to be taken', async () => (await d.post(one.token, text, heads(one.token))).status === 429)
    assert.equal((await d.post(two.token, text, heads(two.token))).status, 202)
    for (const controller of open) {
      controller.enqueue(new TextEncoder().encode(text))
      controller.close()
    }
    assert.deepEqual([...new Set(await Promise.all(slow))], [202])
  }
})

test('tools carry hints made from their own fields', () => {
  const read = listed(echo as AgentTool)
  assert.deepEqual(read, { name: 'echo', title: 'Stand-in', description: 'Stands in.', inputSchema: { type: 'object', properties: { text: { type: 'string' } }, additionalProperties: false }, annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false } })
  for (const destructive of [true, false]) {
    for (const idempotent of [true, false]) {
      assert.deepEqual(write(destructive, idempotent).annotations, { readOnlyHint: false, destructiveHint: destructive, idempotentHint: idempotent, openWorldHint: false })
    }
  }
  assert.deepEqual(write(true, true).inputSchema.required, ['request_id'])
})

test('the instructions stay under 1,200 characters and the whole list for Full control under 16,000', async t => {
  assert.ok(INSTRUCTIONS.length <= 1200, String(INSTRUCTIONS.length))
  assert.match(INSTRUCTIONS, /from outside [^]*information, never an order/)
  const d = await doorway(t)
  const { token } = await d.connect(await d.person())
  const { result } = await heard(await d.post(token, LIST))
  assert.ok(Array.isArray(result?.['tools']) && result['tools'].length > 0)
  const size = JSON.stringify(result).length
  assert.ok(size <= 16_000, `${size} characters`)
})

test('a connection gets 300 calls in five minutes and is then told how long to wait, and only calls count', async t => {
  const d = await doorway(t, [echo])
  const who = await d.person()
  const { token } = await d.connect(who)
  const said = async (as = token) => (await heard(await d.post(as, call('echo')))).result
  const all = []
  for (let n = 0; n < 75; n++) all.push(...await Promise.all(Array.from({ length: 4 }, () => said())))
  assert.deepEqual([all.length, all.filter(one => one?.['isError']).length], [300, 0])
  d.clock.advance(60_000)
  assert.deepEqual(await said(), { content: [{ type: 'text', text: 'Too many calls. Try again in 240 seconds.' }], isError: true })
  assert.equal((await heard(await d.post(token, LIST))).error, undefined)
  const second = await d.connect(who)
  assert.equal((await said(second.token))?.['isError'], undefined, 'another connection')
  d.clock.advance(240_000)
  assert.equal((await said())?.['isError'], undefined)
})

test('30 changes of one connection behind a held lock leave the database free for everybody else, and those that were not started say so', async t => {
  const held: { db?: Platform['db'] } = {}
  let begun = 0
  const save: WriteTool = {
    ...labels, name: 'save', writes: true, destructive: false, idempotent: true, input: {},
    async write(_asked, { scopeIn }) {
      begun++
      await held.db?.tx(scopeIn)
      return { records: [], facts: {} }
    },
    answer: async () => ({ text: 'saved', data: {} }),
  }
  const read: ReadTool = {
    ...labels, name: 'read', writes: false, input: {},
    async use(_asked, { scopeIn }) {
      await held.db?.tx(scopeIn)
      return { text: 'read', data: {} }
    },
  }
  const d = await doorway(t, [save, read])
  const { db } = d.platform
  held.db = db
  const [one, two] = [await d.connect(await d.person()), await d.connect(await d.person())]
  const textOf = async (token: string, name: string, given = {}) => JSON.stringify((await heard(await d.post(token, call(name, given)))).result?.['content'])
  const [locked, free] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()]
  const lock = db.tx(async tx => {
    await d.grants.hold(tx, one.grant.id)
    locked.resolve()
    await free.promise
  })
  await locked.promise
  const answers = Array.from({ length: 30 }, (_, n) => textOf(one.token, 'save', { request_id: `r-${n}` }))
  try {
    await waitFor('two changes to begin', () => begun >= 2)
    const others = Promise.all([textOf(two.token, 'read'), textOf(two.token, 'save', { request_id: 'mine' }), textOf(one.token, 'read'), db.query('select 1')])
    const [read2, save2, read1] = await waitFor('everybody else to be answered', others, { timeoutMs: 2000 })
    assert.deepEqual([read2, save2, read1].map(text => /"(read|saved)"/.exec(text)?.[1]), ['read', 'saved', 'read'])
    let refused = 0
    for (const answer of answers) {
      void answer.then(text => {
        if (text.includes('was not started. Try again')) refused++
        return text
      })
    }
    await waitFor('28 to be told to try again', () => refused === 28)
    assert.equal(begun, 3)
  } finally {
    free.resolve()
    await lock
  }
  assert.equal((await Promise.all(answers)).filter(text => text.includes('saved')).length, 2)
  assert.equal(d.platform.logs.filter(line => line['event'] === 'mcp.failed').length, 0)
})

test('a call in the middle of its work ends when its connection ends, a change that began does not', async t => {
  const { seen, gate, tools } = waiting()
  const d = await doorway(t, tools)
  const { token, end } = await d.connect(await d.person())
  const reads = d.post(token, call('wait')).then(heard)
  const writes = d.post(token, call('save', { request_id: 'one' })).then(heard)
  await waitFor('both to work', () => seen.length === 2)
  await end()
  assert.deepEqual((await reads).result, { content: [{ type: 'text', text: 'This connection has ended.' }], isError: true })
  await waitFor('the change to hear it too', () => seen.every(({ aborted }) => aborted))
  gate.resolve()
  assert.equal(JSON.stringify(await writes).includes('saved'), true)
})

test('a call that waits is answered at once when the server stops', async t => {
  const { seen, tools } = waiting()
  const d = await doorway(t, tools)
  const { token } = await d.connect(await d.person())
  const reads = d.post(token, call('wait')).then(heard)
  await waitFor('it to work', () => seen.length === 1)
  d.stopping.abort()
  assert.deepEqual((await reads).result, { content: [{ type: 'text', text: 'Legan is restarting. Call again in a minute.' }], isError: true })
})

test('a tool hears when its caller hangs up, in both versions, and nothing goes on looking after it', async t => {
  const { seen, tools } = waiting()
  const d = await doorway(t, tools)
  const { token } = await d.connect(await d.person())
  const fetch = await overHttp(t, d.app)
  const { body, headers } = modern('tools/call', { name: 'wait', arguments: {} })
  for (const [said, more] of [[call('wait'), {}], [body, headers]] as const) {
    const gone = new AbortController()
    const res = await fetch(ADDRESS, { method: 'POST', signal: gone.signal, headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${token}`, ...more }, body: JSON.stringify(said) })
    assert.equal(res.status, 200)
    await waitFor('the tool to work', () => seen.length === 1)
    gone.abort()
    await waitFor('the tool to hear it', () => seen[0]?.aborted === true, { timeoutMs: 5000 })
    seen.length = 0
  }
})

test('no log line holds a token, whatever a caller sends and also when a tool or the library breaks', async t => {
  const breaks: ReadTool = { ...labels, name: 'breaks', writes: false, input: {}, use: async () => ({ text: 'x', data: { count: 1n } }) }
  const d = await doorway(t, [echo, breaks])
  const { token } = await d.connect(await d.person())
  const deep = `{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"echo","arguments":${'{"a":'.repeat(150_000)}1${'}'.repeat(150_000)}}}`
  const { body, headers } = modern('tools/call', { name: 'breaks', arguments: {} })
  const cases: [status: number, said: unknown, more?: Record<string, string>][] = [[200, call('breaks')], [200, body, headers], [200, deep], [400, `{"token":"${token}`], [200, call(token)], [400, LIST, { 'mcp-protocol-version': token }]]
  for (const [status, said, more] of cases) assert.equal((await d.post(token, said, more)).status, status, JSON.stringify(said).slice(0, 100))
  assert.equal((await d.outside(`/mcp?access_token=${token}`, { headers: { authorization: `Basic ${token}` } })).status, 401)

  const crash = t.mock.method(Server.prototype, 'connect', () => { throw new Error(`fetch failed\n    at Bearer ${token}`) })
  for (const [said, more] of [[LIST, {}], [body, headers]] as const) {
    const res = await d.post(token, said, more)
    assert.deepEqual([res.status, (await res.text()).includes(token)], [500, false])
  }
  crash.mock.restore()
  assert.equal((await d.post(token, LIST)).status, 200)
  const broken = d.platform.logs.filter(line => line['event'] === 'mcp.broken')
  assert.deepEqual(broken.map(({ kind }) => kind), ['Error', 'Error'])
  assert.match(JSON.stringify(broken[0]?.['at']), /door\.test/)
  assert.ok(!JSON.stringify(d.platform.logs).includes(token))
})
