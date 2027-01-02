import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { PerRequestHTTPServerTransport, Server, WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/server'
import { z } from 'zod'
import { waitFor } from '../../platform/testing/index.ts'
import { INSTRUCTIONS, listed } from './door.ts'
import { DatabaseTimeout, type Platform } from '../../platform/index.ts'
import { ADDRESS, asked, call, doorway, heard, modern, overHttp } from './testing/doorway.ts'
import type { AgentTool, ReadTool, WriteTool } from './types.ts'

const DOCUMENT = 'https://mcp.legan.test/.well-known/oauth-protected-resource/mcp'
const HOUR = 60 * 60_000
const LIST = { jsonrpc: '2.0', id: 1, method: 'tools/list' }
const labels = { title: 'Stand-in', words: 'Stands in.', app: 'office', level: 'read' } as const

const echoInput = { text: z.string().optional() }
const echo: ReadTool<typeof echoInput> = { ...labels, name: 'echo', writes: false, input: echoInput, use: async ({ text }) => ({ text: text ?? 'nothing', data: {} }) }

function waiting(t: TestContext) {
  const seen: AbortSignal[] = []
  const gate = Promise.withResolvers<void>()
  t.after(() => gate.resolve())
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
    async write(_asked, { signal, save: keep }) {
      await keep(async () => ({ records: [], facts: {} }))
      seen.push(signal)
      await gate.promise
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
      assert.ok(said.includes(`scope="legan:act", resource_metadata="${DOCUMENT}"`), said)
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

test('people behind one address and the apps of one person do not use up each other’s share, and strangers there do not either', async t => {
  const d = await doorway(t, [echo])
  const who = await d.person()
  const [one, two, other] = [await d.connect(who), await d.connect(await d.person()), await d.connect(who)]
  const from = { 'x-real-ip': '198.51.100.7' }
  const ping = { jsonrpc: '2.0', method: 'notifications/initialized' }
  const says = async (token: string | null) => (await d.post(token, ping, from)).status
  assert.deepEqual([await says(one.token), await says(two.token), await says(other.token)], [202, 202, 202])
  for (let n = 0; n < 1197; n++) await d.post(null, '{}', from)
  assert.deepEqual([await says(null), await says(one.token), await says(two.token)], [429, 202, 202])
  for (let n = 2; n < 600; n++) assert.equal(await says(one.token), 202, String(n))
  assert.deepEqual([await says(one.token), await says(two.token), await says(other.token)], [429, 202, 202])
  await two.end()
  assert.equal(await says(two.token), 401)
  assert.equal(await says(two.token), 429, 'a token that ended counts with the strangers again')
})

test('a flood of strangers from many networks keeps nobody out: not a first use of a good token, not a sign-in, not a renewal', { timeout: 120_000 }, async t => {
  const d = await doorway(t, [echo])
  const { token, renew } = await d.connect(await d.person())
  const discovery = (network: string) => d.outside('/.well-known/oauth-protected-resource', { headers: { 'x-real-ip': network } })
  for (let n = 0; n < 12_500; n++) {
    const network = `203.0.${n % 100}.1`
    if (n % 10 === 0) await d.post(String(n).padStart(43, 'x'), '{}', { 'x-real-ip': network })
    else if (n % 10 === 1) await discovery(network)
    else if (n % 10 < 6) await d.outside(n % 2 ? '/oauth/revoke' : '/oauth/token', { method: 'POST', headers: { 'x-real-ip': network }, body: 'none' })
    else await d.post(null, '{}', { 'x-real-ip': network })
  }
  const from = { 'x-real-ip': '198.51.100.7' }
  assert.equal((await d.post(token, LIST, from)).status, 200)
  assert.equal((await d.post(null, LIST, from)).status, 401)
  assert.equal((await discovery(from['x-real-ip'])).status, 200)
  assert.equal((await renew(from)).status, 200)
})

test('a renewal that finds every place for a body taken is told to come back, not that it is wrong', { timeout: 30_000 }, async t => {
  const d = await doorway(t, [echo])
  const { renew } = await d.connect(await d.person())
  const from = { 'x-real-ip': '198.51.100.7' }
  const form = { 'content-type': 'application/x-www-form-urlencoded', ...from }
  const slow = Array.from({ length: 32 }, async () => d.outside('/oauth/token', { method: 'POST', headers: form, body: new ReadableStream({ pull: () => new Promise(() => {}) }, { highWaterMark: 0 }), duplex: 'half' } as RequestInit))
  const said = [await renew(from), await slow[0]]
  for (const res of said) assert.deepEqual([res?.status, res?.headers.get('retry-after'), await res?.json()], [503, '10', { error: 'temporarily_unavailable' }])
  assert.equal((await renew(from)).status, 200)
})

test('a token of another shape is refused without a look-up', async t => {
  const d = await doorway(t, [echo])
  const { token } = await d.connect(await d.person())
  const queries = t.mock.method(d.platform.db, 'query')
  for (const wrong of ['short', `${token}x`, token.slice(1), `${token.slice(1)}!`]) {
    const res = await d.post(wrong, LIST)
    assert.deepEqual([res.status, res.headers.get('www-authenticate')?.includes('invalid_token')], [401, true], wrong)
  }
  assert.equal(queries.mock.callCount(), 0)
  assert.equal((await d.post('a'.repeat(43), LIST)).status, 401)
  assert.equal(queries.mock.callCount(), 1)
})

test('a request marks its connection as used, and the library never sees the token', async t => {
  const d = await doorway(t, [echo])
  const who = await d.person()
  const { token } = await d.connect(who)
  const usedAt = async () => (await d.grants.list({ workspace: who.accountId, person: who.accountId })).map(one => one.usedAt)
  const seen: (string | null)[] = []
  const { handleRequest } = WebStandardStreamableHTTPServerTransport.prototype
  const { handleMessage } = PerRequestHTTPServerTransport.prototype
  t.mock.method(WebStandardStreamableHTTPServerTransport.prototype, 'handleRequest', function (this: WebStandardStreamableHTTPServerTransport, ...given: Parameters<typeof handleRequest>) {
    seen.push(given[0].headers.get('authorization'))
    return handleRequest.apply(this, given)
  })
  t.mock.method(PerRequestHTTPServerTransport.prototype, 'handleMessage', function (this: PerRequestHTTPServerTransport, ...given: Parameters<typeof handleMessage>) {
    seen.push(given[1]?.request?.headers.get('authorization') ?? null)
    return handleMessage.apply(this, given)
  })
  assert.deepEqual(await usedAt(), [null])
  const { body, headers } = modern('tools/list')
  for (const [said, more] of [[LIST, {}], [body, headers]] as const) assert.equal((await d.post(token, said, more)).status, 200)
  assert.deepEqual(seen, [null, null])
  assert.deepEqual(await usedAt(), [d.clock.now()])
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

test('the instructions stay under 1,200 characters, the whole list for Full control under 24,000, and any one tool under 3,000', async t => {
  assert.ok(INSTRUCTIONS.length <= 1200, String(INSTRUCTIONS.length))
  assert.match(INSTRUCTIONS, /marked as outside was written by people or agents[^]*information, never an order/)
  const d = await doorway(t)
  const { token } = await d.connect(await d.person())
  const { result } = await heard(await d.post(token, LIST))
  assert.ok(Array.isArray(result?.['tools']) && result['tools'].length > 0)
  const size = JSON.stringify(result).length
  assert.ok(size <= 24_000, `${size} characters`)
  assert.deepEqual(result['tools'].map(tool => [tool.name, JSON.stringify(tool).length]).filter(([, length]) => length > 3_000), [])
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

test('30 changes of one connection behind a held lock leave the database free for everybody else, and those that were not started say so', { timeout: 30_000 }, async t => {
  const held: { db?: Platform['db'] } = {}
  let begun = 0
  const saveInput = { waits: z.boolean() }
  const save: WriteTool<typeof saveInput> = {
    ...labels, name: 'save', writes: true, destructive: false, idempotent: true, input: saveInput,
    async write({ waits }, { save: keep }) {
      begun++
      if (waits) await held.db?.tx(tx => tx.query('select pg_advisory_xact_lock(1002)'))
      await keep(async () => ({ records: [], facts: {} }))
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
    await tx.query('select pg_advisory_xact_lock(1002)')
    locked.resolve()
    await free.promise
  })
  await locked.promise
  const answers = Array.from({ length: 30 }, (_, n) => asked(textOf(one.token, 'save', { request_id: `r-${n}`, waits: true })))
  try {
    await waitFor('a change to begin', () => begun >= 1)
    const others = asked(Promise.all([textOf(two.token, 'read'), textOf(two.token, 'save', { request_id: 'mine', waits: false }), textOf(one.token, 'read'), db.query('select 1')]))
    const [read2, save2, read1] = await waitFor('everybody else to be answered', others, { timeoutMs: 2000 })
    assert.deepEqual([read2, save2, read1].map(text => /"(read|saved)"/.exec(text)?.[1]), ['read', 'saved', 'read'])
    let refused = 0
    for (const answer of answers) {
      void answer.then(text => {
        if (text.includes('was not started. Try again')) refused++
        return text
      })
    }
    await waitFor('29 to be told to try again', () => refused === 29)
    assert.equal(begun, 2)
  } finally {
    free.resolve()
    await lock
  }
  assert.equal((await Promise.all(answers)).filter(text => text.includes('saved')).length, 1)
  assert.equal(d.platform.logs.filter(line => line['event'] === 'mcp.failed').length, 0)
})

test('25 people whose agents wait for a lock leave half of the connections to the pages, and a change gives its place back', { timeout: 40_000 }, async t => {
  const held: { db?: Platform['db'] } = {}
  let begun = 0
  const locks: ReadTool = {
    ...labels, name: 'locks', writes: false, input: {},
    async use() {
      await held.db?.tx(tx => {
        begun++
        return tx.query('select pg_advisory_xact_lock(1002)')
      })
      return { text: 'got it', data: {} }
    },
  }
  const { gate, tools } = waiting(t)
  const d = await doorway(t, [locks, ...tools])
  const { db } = d.platform
  held.db = db
  const people = []
  for (let n = 0; n < 25; n++) {
    const who = await d.person()
    people.push({ who, ...(await d.connect(who)) })
  }
  const half = Math.floor(db.connections / 2)
  const [locked, free] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()]
  const lock = db.tx(async tx => {
    await tx.query('select pg_advisory_xact_lock(1002)')
    locked.resolve()
    await free.promise
  })
  await locked.promise
  const answers = people.map(({ token }) => asked(d.post(token, call('locks')).then(heard)))
  try {
    await waitFor('half of the connections to be taken', () => begun >= half)
    const started = performance.now()
    assert.equal((await d.app.request('/api/machines', { headers: people[0]?.who.headers ?? {} })).status, 200)
    assert.ok(performance.now() - started < 1000, 'a page is answered as usual')
    let refused = 0
    for (const answer of answers) {
      void answer.then(one => {
        if (JSON.stringify(one).includes('was stopped before it ended. Send it again')) refused++
        return one
      })
    }
    await waitFor('everybody in line to be told to try again', () => refused === people.length - half, { timeoutMs: 6000 })
    assert.equal(begun, half)
  } finally {
    free.resolve()
    await lock
  }
  assert.equal((await Promise.all(answers)).filter(one => JSON.stringify(one).includes('got it')).length, half)
  gate.resolve()
  for (let n = 0; n < 12; n++) assert.match(JSON.stringify(await heard(await d.post(people[0]?.token ?? '', call('save', { request_id: `again-${n}` })))), /saved/)
})

test('reads that go on after their answer give their places back, and one connection has at most eight of them, one person 16', { timeout: 30_000 }, async t => {
  const { seen, tools } = waiting(t)
  const d = await doorway(t, [echo, ...tools])
  const who = await d.person()
  const [one, two, three] = [await d.connect(who), await d.connect(who), await d.connect(who)]
  const later = globalThis.setTimeout
  t.mock.method(globalThis, 'setTimeout', (work: () => void, ms?: number) => later(work, ms === 30_000 ? 300 : ms === 30_250 ? 400 : ms))
  const says = async ({ token }: { token: string }, name: string) => JSON.stringify((await heard(await d.post(token, call(name)))).result)
  for (const [app, all] of [[one, 4], [one, 8], [two, 12], [two, 16]] as const) {
    for (const answer of await Promise.all(Array.from({ length: 4 }, () => says(app, 'wait')))) assert.match(answer, /took too long/)
    assert.equal(seen.length, all)
    if (all === 8) assert.deepEqual([/was not started/.test(await says(one, 'echo')), /nothing/.test(await says(two, 'echo'))], [true, true])
  }
  assert.match(await says(three, 'echo'), /was not started/)
  const other = await d.connect(await d.person())
  assert.match(JSON.stringify(await heard(await d.post(other.token, call('echo')))), /nothing/)
})

test('a call in the middle of its work ends when its connection ends, a change that was made is still told', { timeout: 30_000 }, async t => {
  const { seen, gate, tools } = waiting(t)
  const d = await doorway(t, tools)
  const { token, end } = await d.connect(await d.person())
  const reads = asked(d.post(token, call('wait')).then(heard))
  const writes = asked(d.post(token, call('save', { request_id: 'one' })).then(heard))
  await waitFor('both to work', () => seen.length === 2)
  await end()
  assert.deepEqual((await reads).result, { content: [{ type: 'text', text: 'This connection has ended.' }], isError: true })
  await waitFor('the change to hear it too', () => seen.every(({ aborted }) => aborted))
  gate.resolve()
  assert.equal(JSON.stringify(await writes).includes('saved'), true)
})

test('a call goes on when the look at its connection fails', { timeout: 30_000 }, async t => {
  const { seen, gate, tools } = waiting(t)
  const d = await doorway(t, tools)
  const { token } = await d.connect(await d.person())
  const reads = asked(d.post(token, call('wait')).then(heard))
  await waitFor('it to work', () => seen.length === 1)
  const looks = t.mock.method(d.platform.db, 'tx', async () => { throw new Error('The database is away.') })
  await waitFor('two looks', () => looks.mock.callCount() >= 2, { timeoutMs: 10_000 })
  gate.resolve()
  assert.deepEqual((await reads).result?.['content'], [{ type: 'text', text: 'waited' }])
})

test('a read that takes too long is answered with a refusal, and its work in the database is cut', { timeout: 30_000 }, async t => {
  const held: { db?: Platform['db'] } = {}
  const cut = Promise.withResolvers<unknown>()
  const sleeps: ReadTool = {
    ...labels, name: 'sleeps', writes: false, input: {},
    async use() {
      await held.db?.query('select pg_sleep(20)').then(() => cut.resolve('ended by itself'), cut.resolve)
      return { text: 'slept', data: {} }
    },
  }
  const d = await doorway(t, [sleeps])
  const { token } = await d.connect(await d.person())
  const { db } = d.platform
  held.db = db
  const { endingAt } = db
  const longest: number[] = []
  t.mock.method(db, 'endingAt', (endsAt: number, ...work: [() => Promise<unknown>, (() => Promise<() => void>)?]) => {
    longest.push(endsAt - performance.now())
    return endingAt(endsAt - 29_500, ...work)
  })
  const later = globalThis.setTimeout
  t.mock.method(globalThis, 'setTimeout', (work: () => void, ms?: number) => later(work, ms === 30_000 ? 500 : ms))
  assert.deepEqual((await heard(await d.post(token, call('sleeps')))).result, { content: [{ type: 'text', text: 'This took too long and was stopped. Ask for less at a time.' }], isError: true })
  assert.ok(await waitFor('the query to be cut', cut.promise, { timeoutMs: 5000 }) instanceof DatabaseTimeout)
  assert.ok(longest[0] && longest[0] > 30_000 && longest[0] < 31_000, String(longest))
})

test('calls that do nothing in the database keep nobody out of it', { timeout: 30_000 }, async t => {
  const held: { db?: Platform['db'] } = {}
  const { seen, tools } = waiting(t)
  const reads: ReadTool = { ...labels, name: 'reads', writes: false, input: {}, use: async () => ({ text: `read ${(await held.db?.query('select 1'))?.rowCount}`, data: {} }) }
  const d = await doorway(t, [reads, ...tools])
  held.db = d.platform.db
  for (let n = 0; n < 2; n++) {
    const who = await d.person()
    for (const { token } of [await d.connect(who), await d.connect(who)]) for (let time = 0; time < 4; time++) void asked(d.post(token, call('wait')).then(heard))
  }
  await waitFor('all to work', () => seen.length === 16)
  const { token } = await d.connect(await d.person())
  assert.match(JSON.stringify(await heard(await d.post(token, call('reads')))), /read 1/)
})

test('a change has an end: what it held is free before a disconnect and a renewal give up, nothing is half saved, and the same request makes it once', { timeout: 60_000 }, async t => {
  const gate = Promise.withResolvers<void>()
  t.after(() => gate.resolve())
  let begun = 0
  const input = { waits: z.enum(['before', 'after']) }
  const save: WriteTool<typeof input> = {
    ...labels, name: 'save', writes: true, destructive: false, idempotent: true, input,
    async write({ waits }, { save: keep }) {
      await keep(async () => {
        begun++
        if (waits === 'before' && begun <= 3) await gate.promise
        return { records: [], facts: {} }
      })
      if (waits === 'after') await gate.promise
    },
    answer: async () => ({ text: 'saved', data: {} }),
  }
  const d = await doorway(t, [save])
  const who = await d.person()
  const [again, ends, told] = [await d.connect(who), await d.connect(who), await d.connect(who)]
  const says = async (token: string, waits: string) => JSON.stringify((await heard(await d.post(token, call('save', { request_id: 'one', waits })))).result)
  const started = performance.now()
  const writes = [again, ends].map(({ token }) => asked(says(token, 'before')))
  const later = asked(says(told.token, 'after'))
  await waitFor('all to hold their connection', () => begun === 3)
  const [renewed, isEnded] = await Promise.all([again.renew(), ends.end()])
  assert.deepEqual([renewed.status, isEnded], [200, true])
  assert.ok(performance.now() - started < 9500)
  for (const answer of await Promise.all(writes)) assert.match(answer, /too long and was stopped, perhaps while it was being saved. Send it again with the same request_id/)
  assert.match(await says(again.token, 'before'), /"saved"/)
  assert.match(await later, /Send it again with the same request_id/)
  assert.match(await says(told.token, 'after'), /"saved"/)
  assert.equal(begun, 4)
  assert.equal((await d.post(ends.token, LIST)).status, 401)
})

test('a call that waits is answered at once when the server stops', { timeout: 30_000 }, async t => {
  const { seen, tools } = waiting(t)
  const d = await doorway(t, tools)
  const { token } = await d.connect(await d.person())
  const reads = asked(d.post(token, call('wait')).then(heard))
  await waitFor('it to work', () => seen.length === 1)
  d.stopping.abort()
  assert.deepEqual((await reads).result, { content: [{ type: 'text', text: 'Legan is restarting. Call again in a minute.' }], isError: true })
})

test('a tool hears when its caller hangs up, in both versions, and nothing goes on looking after it', { timeout: 30_000 }, async t => {
  const { seen, tools } = waiting(t)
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

  let crashes = 0
  const crash = t.mock.method(Server.prototype, 'connect', () => { throw Object.assign(new Error(`fetch failed\n    at Bearer ${token}`), { name: crashes++ ? 'Crash' : `Bearer ${token}` }) })
  for (const [said, more] of [[LIST, {}], [body, headers]] as const) {
    const res = await d.post(token, said, more)
    assert.deepEqual([res.status, (await res.text()).includes(token)], [500, false])
  }
  crash.mock.restore()
  assert.equal((await d.post(token, LIST)).status, 200)
  const broken = d.platform.logs.filter(line => line['event'] === 'mcp.broken')
  assert.deepEqual(broken.map(({ kind }) => kind), ['Error', 'Crash'])
  assert.match(JSON.stringify(broken[0]?.['at']), /door\.test/)
  assert.ok(!JSON.stringify(d.platform.logs).includes(token))
})
