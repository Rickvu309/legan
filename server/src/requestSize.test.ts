import assert from 'node:assert/strict'
import { once } from 'node:events'
import { readdirSync } from 'node:fs'
import { connect, type AddressInfo } from 'node:net'
import { after, test } from 'node:test'
import { serve } from '@hono/node-server'
import { modules } from './modules.ts'
import { testSignIn } from './modules/identity/index.ts'
import { testApp } from './platform/testing/index.ts'

const { app, platform } = await testApp(modules)
after(() => platform.close())

const person = await testSignIn(app, platform)
platform.mayBuild(person.accountId, true)

const post = (path: string, body: RequestInit['body'], headers: Record<string, string> = {}, method = 'POST') =>
  app.request(`/api${path}`, { method, headers: { ...person.headers, ...headers }, body, ...(typeof body !== 'string' && { duplex: 'half' }) } as RequestInit)

const sync = (mutationId: string, collection: string, id: string, data: unknown) => ({ mutations: [{ mutationId, collection, id, op: 'put', data }] })
assert.equal((await post('/sync/mutations', JSON.stringify(sync('on', 'storeValues', 'settings', { value: { features: { factory: { enabled: true } } } })))).status, 200)
assert.equal((await post('/sync/mutations', JSON.stringify(sync('project', 'projects', 'portal', { id: 'portal', name: 'Client portal' })))).status, 200)
assert.equal((await post('/sync/mutations', JSON.stringify(sync('document', 'documents', 'plan', { id: 'plan', title: 'Plan', body: [] })))).status, 200)

const server = serve({ fetch: app.fetch, port: 0, hostname: '127.0.0.1' })
await once(server, 'listening')
after(() => {
  if ('closeAllConnections' in server) server.closeAllConnections()
  server.close()
})

type Limit = { bytes: number; code?: string }
const DEFAULT: Limit = { bytes: 256 * 1024, code: 'too_large' }
const PAGE: Limit = { bytes: 16 * 1024 }
const RECORD: Limit = { bytes: 2_000_000, code: 'too_large' }
const MESSAGE: Limit = { bytes: 1_000_000, code: 'too_large' }

const NAMED: Readonly<Record<string, Limit>> = {
  'POST /api/sync/mutations': { bytes: 8_000_000, code: 'request_too_large' },
  'POST /api/files': { bytes: 50 * 1024 * 1024 + 64 * 1024, code: 'file_too_large' },
  'POST /api/documents/:id/save': RECORD,
  'POST /api/documents/:id/slides/edit': RECORD,
  'POST /api/documents/:id/ask': MESSAGE,
  'POST /api/runs': MESSAGE,
  'POST /api/runs/:id/answer': MESSAGE,
  'POST /api/factory/work-orders/:id/attempts': MESSAGE,
  'POST /api/factory/work-orders/:id/pins': MESSAGE,
  'POST /api/factory/requirements': RECORD,
  'POST /api/factory/blueprints': RECORD,
  'POST /api/factory/work-orders': RECORD,
  'POST /api/factory/themes': RECORD,
  'POST /api/factory/test-cases': RECORD,
  'POST /api/factory/test-runs': RECORD,
  'POST /api/factory/feedback': RECORD,
  'POST /api/factory/attempts/:id/review': RECORD,
  'POST /api/factory/feedback/many': { bytes: 20_000_000, code: 'too_large' },
  'POST /api/factory/suggestions/decide': MESSAGE,
  'POST /api/channels/email/inbound': { bytes: 20 * 1024 * 1024 + 1024, code: 'too_large' },
  'POST /api/channels/telegram/hook/:hookId': MESSAGE,
  'ALL /api/bot/tools': { bytes: 64 * 1024, code: 'too_large' },
  'ALL /api/factory/tools': MESSAGE,
  'ALL /api/decks/tools': { bytes: 4_000_000, code: 'too_large' },
  'POST /api/bot/search': { bytes: 4096, code: 'invalid_search' },
  'POST /api/bot/unsubscribe': PAGE,
  'POST /api/bot/again': PAGE,
}

const OPEN_UNTIL_THE_RUNNER_SIZES_ARE_SETTLED = [
  'DELETE /api/machines/:id', 'DELETE /api/machines/:id/accounts/:accountId', 'DELETE /api/machines/:id/hub', 'DELETE /api/runner/accounts/:agent', 'DELETE /api/runner/me',
  'POST /api/machines/:id/accounts', 'POST /api/machines/:id/look', 'POST /api/machines/:id/sources/:sourceId/check', 'POST /api/machines/pairing',
  'POST /api/runner/checks', 'POST /api/runner/grants/beat', 'POST /api/runner/grants/finish', 'POST /api/runner/grants/open', 'POST /api/runner/grants/redeem',
  'POST /api/runner/hub/answer', 'POST /api/runner/hub/offer', 'POST /api/runner/hub/usage', 'POST /api/runner/poll',
  'POST /api/runner/runs/:id/artifacts', 'POST /api/runner/runs/:id/events', 'POST /api/runner/runs/:id/names',
  'PUT /api/machines/:id/at-once', 'PUT /api/machines/:id/hub', 'PUT /api/machines/:id/paused', 'PUT /api/machines/:id/sources/:sourceId',
]

const READS_NO_BODY = new Set(['GET', 'HEAD', 'OPTIONS'])
const routes = [...new Set(app.routes.filter(({ method, path }) => !READS_NO_BODY.has(method) && path !== '/*').map(({ method, path }) => `${method} ${path}`))].toSorted()
const PIECE = new TextEncoder().encode(' '.repeat(16 * 1024))

const parts = (route: string) => {
  const [method = '', path = ''] = route.split(' ')
  return { method: method === 'ALL' ? 'POST' : method, path: path.replace(/:\w+/g, 'none') }
}

const codeOf = async (res: Response) => (res.headers.get('content-type')?.includes('json') ? ((await res.json()) as { error?: { code: string } }).error?.code : undefined)

async function says(route: string, bytes: number) {
  const { method, path } = parts(route)
  const res = await app.request(path, { method, headers: { 'content-type': 'application/json', 'content-length': String(bytes) }, body: '{}' })
  return { status: res.status, code: await codeOf(res) }
}

test('every route that takes a request has a size limit, a larger one is named here, and the runner routes are the only open ones', async () => {
  assert.deepEqual(Object.keys(NAMED).filter(route => !routes.includes(route)), [])
  const open: string[] = []
  for (const route of routes) {
    const { bytes, code } = NAMED[route] ?? DEFAULT
    const over = await says(route, bytes + 1)
    if (over.status !== 413 && !(route in NAMED)) {
      open.push(route)
      continue
    }
    assert.deepEqual([route, over.status, over.code], [route, 413, code])
    assert.notEqual((await says(route, bytes)).status, 413, `${route} refuses a request of ${bytes} bytes`)
  }
  assert.deepEqual(open, OPEN_UNTIL_THE_RUNNER_SIZES_ARE_SETTLED)
})

const inPieces = (text: string) => {
  const bytes = new TextEncoder().encode(text)
  const taken = { bytes: 0 }
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      const piece = bytes.subarray(taken.bytes, taken.bytes + PIECE.length)
      if (!piece.length) return controller.close()
      taken.bytes += piece.length
      controller.enqueue(piece)
    },
  }, { highWaterMark: 0 })
  return { taken, body }
}

const made = { requestId: 'request-1', project: 'portal', title: 'Remind clients' }
const TAKEN: ReadonlyArray<[route: string, path: string, body: unknown, status: number]> = [
  ['POST /api/sync/mutations', '/sync/mutations', sync('theme', 'storeValues', 'theme', { value: 'dark' }), 200],
  ['POST /api/documents/:id/save', '/documents/plan/save', { requestId: 'save-1', baseRev: 0, title: 'Plan', body: [] }, 200],
  ['POST /api/documents/:id/slides/edit', '/documents/none/slides/edit', { requestId: 'edit-1', edit: { kind: 'text', node: 'n1', was: 'a', text: 'b' } }, 404],
  ['POST /api/documents/:id/ask', '/documents/none/ask', { requestId: 'ask-1', sessionId: 'session-1', message: 'Make it shorter.' }, 404],
  ['POST /api/runs', '/runs', { requestId: 'run-1', sessionId: 'session-1', message: 'Hello', files: [{ fileId: 'file_00000000000000000000000000' }] }, 404],
  ['POST /api/runs/:id/answer', '/runs/run_00000000000000000000000000/answer', { requestId: 'answer-1', text: 'Yes.' }, 404],
  ['POST /api/factory/work-orders/:id/attempts', '/factory/work-orders/none/attempts', { requestId: 'attempt-1' }, 404],
  ['POST /api/factory/work-orders/:id/pins', '/factory/work-orders/none/pins', { requestId: 'pins-1', revision: 1 }, 404],
  ['POST /api/factory/requirements', '/factory/requirements', made, 200],
  ['POST /api/factory/blueprints', '/factory/blueprints', made, 200],
  ['POST /api/factory/work-orders', '/factory/work-orders', made, 200],
  ['POST /api/factory/themes', '/factory/themes', made, 200],
  ['POST /api/factory/test-cases', '/factory/test-cases', made, 200],
  ['POST /api/factory/test-runs', '/factory/test-runs', { ...made, cases: [] }, 200],
  ['POST /api/factory/feedback', '/factory/feedback', made, 200],
  ['POST /api/factory/attempts/:id/review', '/factory/attempts/none/review', { requestId: 'review-1', after: null, decision: 'accepted', changesShown: true }, 404],
  ['POST /api/factory/feedback/many', '/factory/feedback/many', { requestId: 'many-1', project: 'portal', items: [{ title: 'A reminder' }] }, 200],
  ['POST /api/factory/suggestions/decide', '/factory/suggestions/decide', { requestId: 'decide-1', decision: 'accept', items: [{ suggestion: 'sug_none' }] }, 200],
  ['POST /api/bot/search', '/bot/search', { words: 'reminder' }, 200],
  ['POST /api/channels/app/messages', '/channels/app/messages', { id: 'message-1', text: 'Hello' }, 403],
  ['PATCH /api/auth/workspace', '/auth/workspace', { name: 'Acme' }, 409],
]

for (const [route, path, body, status] of TAKEN) {
  test(`${route} takes a request of exactly its limit and refuses one byte more, whether or not the request says its length`, async () => {
    const { method } = parts(route)
    const { bytes, code } = NAMED[route] ?? DEFAULT
    const text = JSON.stringify(body)
    for (const isSaid of [true, false]) {
      const said = (length: number) => (isSaid ? { 'content-length': String(length) } : undefined)
      const full = await post(path, inPieces(text.padEnd(bytes)).body, said(bytes), method)
      assert.equal(full.status, status, await full.clone().text())
      const { taken, body: long } = inPieces(text.padEnd(bytes + 300_000))
      const over = await post(path, long, said(bytes + 300_000), method)
      assert.deepEqual([over.status, await codeOf(over)], [413, code])
      assert.ok(taken.bytes <= (isSaid ? 0 : bytes + 4 * PIECE.length), `${taken.bytes} bytes were read`)
      assert.equal((await post(path, inPieces(text.padEnd(bytes + 1)).body, said(bytes + 1), method)).status, 413)
    }
  })
}

test('the longest paste of customer feedback is added whole', async () => {
  const items = Array.from({ length: 200 }, (_, n) => ({ title: `${n} ${'ế'.repeat(290)}`, text: 'ế'.repeat(20_000), from: 'ế'.repeat(300) }))
  const body = JSON.stringify({ requestId: 'many-longest', project: 'portal', items })
  assert.ok(Buffer.byteLength(body) > 12_000_000)
  const res = await post('/factory/feedback/many', body)
  assert.equal(res.status, 200, await res.clone().text().then(text => text.slice(0, 300)))
  assert.equal(((await res.json()) as { feedback: unknown[] }).feedback.length, 200)
})

const LETTERS = 'Nhắc khách hàng trước hạn nộp hồ sơ. '

test('a long message in Vietnamese starts a run and is saved whole', async () => {
  const message = LETTERS.repeat(600).slice(0, 20_000).trim()
  const res = await post('/runs', JSON.stringify({ requestId: 'run-long', sessionId: 'session-long', message }))
  assert.equal(res.status, 200, await res.clone().text())
  const { run } = (await res.json()) as { run: { id: string } }
  const kept = await app.request(`/api/runs/${run.id}`, { headers: person.headers })
  assert.equal(((await kept.json()) as { run: { message: string } }).run.message, message)
})

test('a work order near the largest size of a record is saved whole', async () => {
  const body = Array.from({ length: 100 }, (_, n) => ({ id: `block-${n}`, type: 'p', text: LETTERS.repeat(100).slice(0, 2600).trim() }))
  const criteria = Array.from({ length: 100 }, (_, n) => ({ id: `criterion-${n}`, text: 'ế'.repeat(1900) }))
  const sent = JSON.stringify({ requestId: 'order-long', project: 'portal', title: 'A long work order', body, criteria })
  assert.ok(Buffer.byteLength(sent) > 900_000, `${Buffer.byteLength(sent)} bytes`)
  const res = await post('/factory/work-orders', sent)
  assert.equal(res.status, 200, (await res.clone().text()).slice(0, 300))
  const { workOrder } = (await res.json()) as { workOrder: { id: string } }
  const snapshot = (await (await app.request('/api/sync/snapshot', { headers: person.headers })).json()) as { records: Array<{ collection: string; id: string; data: { body?: unknown; criteria?: typeof criteria } }> }
  const kept = snapshot.records.find(({ collection, id }) => collection === 'workOrders' && id === workOrder.id)?.data
  assert.deepEqual([kept?.body, kept?.criteria?.map(({ id, text }) => ({ id, text }))], [body, criteria])
})

function talk(path: string, headers: Record<string, string>) {
  const socket = connect((server.address() as AddressInfo).port, '127.0.0.1')
  let heard = ''
  socket.on('data', data => (heard += data.toString('latin1')))
  socket.on('error', () => {})
  const lines = Object.entries({ host: 'legan.test', ...person.headers, ...headers }).map(([name, value]) => `${name}: ${value}\r\n`).join('')
  socket.write(`POST /api${path} HTTP/1.1\r\n${lines}\r\n`)
  return { socket, statuses: () => [...heard.matchAll(/HTTP\/1\.1 (\d{3})/g)].map(([, status]) => Number(status)), text: () => heard }
}

async function until(isTrue: () => boolean, what: string) {
  for (let tries = 0; !isTrue(); tries++) {
    assert.ok(tries < 400, what)
    await new Promise(resolve => setTimeout(resolve, 25))
  }
}

const answeredFeedback = () => platform.logs.filter(line => line['event'] === 'http.request' && line['path'] === '/api/factory/feedback').length
const isWell = async () => assert.equal((await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/health`)).status, 200)
const added = async (title: string) => {
  const snapshot = await app.request('/api/sync/snapshot', { headers: person.headers })
  return ((await snapshot.json()) as { records: Array<{ collection: string; data: { title?: string } }> }).records.filter(({ collection, data }) => collection === 'feedback' && data.title === title).length
}
const stored = () => readdirSync(platform.config.filesDir, { recursive: true, withFileTypes: true }).filter(entry => entry.isFile()).length

test('a request that is longer than it says is read only as far as it says', async () => {
  const text = JSON.stringify({ requestId: 'liar-1', project: 'portal', title: 'Longer than it says' })
  for (const [length, most] of [[text.length, 1], [20, 0]] as const) {
    const before = await added('Longer than it says')
    const { socket, statuses } = talk('/factory/feedback', { 'content-length': String(length) })
    socket.write(text.padEnd(3_000_000))
    await until(() => statuses().length > 0, 'no answer came')
    assert.ok(statuses().every(status => status === 200 || status === 400), String(statuses()))
    await isWell()
    assert.ok((await added('Longer than it says')) - before <= most)
    socket.destroy()
  }
})

for (const [name, said] of [['says its length', { 'content-length': '5000' }], ['does not say its length', { 'transfer-encoding': 'chunked' }]] as const) {
  test(`a request that ${name}, comes slowly and stops halfway changes nothing`, async () => {
    const title = `Stopped halfway, ${name}`
    const { socket } = talk('/factory/feedback', said)
    const piece = (text: string) => socket.write('transfer-encoding' in said ? `${Buffer.byteLength(text).toString(16)}\r\n${text}\r\n` : text)
    for (const text of ['{"requestId":"half-1",', '"project":"portal",', `"title":${JSON.stringify(title)}`]) {
      piece(text)
      await new Promise(resolve => setTimeout(resolve, 60))
    }
    const before = answeredFeedback()
    socket.destroy()
    await until(() => answeredFeedback() > before, 'the request did not end')
    await isWell()
    assert.equal(await added(title), 0)
  })
}

const uploading = (path: string, more = {}) => talk(path, { 'content-type': 'multipart/form-data; boundary=b', 'transfer-encoding': 'chunked', ...more })
const chunk = (text: string) => `${Buffer.byteLength(text).toString(16)}\r\n${text}\r\n`
const HEAD = '--b\r\ncontent-disposition: form-data; name="file"; filename="plan.txt"\r\ncontent-type: text/plain\r\n\r\n'

test('an upload that stops halfway, and one that goes on after its file, leave no file', async () => {
  const before = stored()
  const half = uploading('/files')
  half.socket.write(chunk(HEAD + 'The plan. '.repeat(20_000)))
  await until(() => stored() > before, 'the file was not begun')
  half.socket.destroy()
  await until(() => stored() === before, 'a half file is still there')

  let sent = 0
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (sent === 0) controller.enqueue(new TextEncoder().encode(`${HEAD}The plan.\r\n--b\r\ncontent-disposition: form-data; name="more"\r\n\r\n`))
      sent += 1_000_000
      if (sent > 70_000_000) return controller.close()
      controller.enqueue(new Uint8Array(1_000_000).fill(32))
    },
  }, { highWaterMark: 0 })
  const res = await post('/files', body, { 'content-type': 'multipart/form-data; boundary=b' })
  assert.deepEqual([res.status, await codeOf(res)], [413, 'file_too_large'])
  assert.ok(sent < 56_000_000, `${sent} bytes were read`)
  await until(() => stored() === before, 'a refused file is still there')
  await isWell()
})

test('a request that is too large and does not say its length gets the refusal over a real connection', async () => {
  const { socket, statuses, text } = talk('/auth/start', { 'transfer-encoding': 'chunked' })
  for (let sent = 0; sent < 40 && !statuses().length; sent++) {
    socket.write(chunk(' '.repeat(16 * 1024)))
    await new Promise(resolve => setTimeout(resolve, 5))
  }
  await until(() => statuses().length > 0, 'no answer came')
  assert.equal(statuses()[0], 413)
  assert.match(text(), /"code":"too_large"/)
  socket.destroy()
  await isWell()
})
