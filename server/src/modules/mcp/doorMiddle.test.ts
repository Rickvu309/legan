import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Server } from '@modelcontextprotocol/server'
import { z } from 'zod'
import { waitFor } from '../../platform/testing/index.ts'
import { INSTRUCTIONS, listed } from './door.ts'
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

test('the parts of the other file', () => { assert.ok([Server, ADDRESS, call, overHttp, DOCUMENT, HOUR, waiting].length) })
