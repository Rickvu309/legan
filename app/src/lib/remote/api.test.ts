import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ApiError, createApi, fileNameOf, newRequestId } from './api.ts'
import type { WithRequestId } from './api.ts'
import { followRun } from './follow.ts'
import type { FollowApi, RunEvent } from './follow.ts'

type Fields = Record<string, unknown>

interface Recorded {
  url: string
  method: string | undefined
  body: Fields | undefined
  headers: Record<string, string>
  credentials: RequestCredentials | undefined
}

const fake = (response: object) => response as unknown as Response
const withoutId = (input: object) => input as WithRequestId
const caught = async (promise: Promise<unknown>) => (await promise.catch((e: unknown) => e)) as ApiError
const read = (value: unknown, ...path: (string | number)[]): unknown => path.reduce<unknown>((at, key) => (at as Record<string | number, unknown>)[key], value)

const json = (status: number, body?: unknown) => fake({ status, ok: status >= 200 && status < 300, json: async () => (body === undefined ? Promise.reject(new SyntaxError('empty')) : body) })

function recorder(answer: (url: string, init: RequestInit) => Response | Promise<Response>) {
  const calls: Recorded[] = []
  const fetch = async (url: string, init: RequestInit = {}) => {
    calls.push({ url, method: init.method, body: init.body === undefined ? undefined : JSON.parse(String(init.body)), headers: init.headers as Record<string, string>, credentials: init.credentials })
    return answer(url, init)
  }
  return { calls, fetch }
}

test('a text that is still being read is asked for again until it is there, in one request for everybody who asks', async () => {
  const answers = [{ status: 'waiting', lines: [], reading: true }, { status: 'waiting', lines: [], reading: true }, { status: 'ok', lines: [{ text: 'hi' }] }]
  const { fetch, calls } = recorder(() => json(200, answers[calls.length - 1]))
  const { files } = createApi({ fetch })
  const left = new AbortController()
  const asks = [files.text('file_1'), files.text('file_1'), files.text('file_1', { signal: left.signal })]
  assert.equal((await files.text('file_1', { once: true }))['reading'], true)
  left.abort()
  const [first, second, third] = await Promise.allSettled(asks)
  assert.deepEqual([first, second].map(ask => ask?.status === 'fulfilled' && ask.value['status']), ['ok', 'ok'])
  assert.equal(third?.status === 'rejected' && third.reason.name, 'AbortError')
  assert.equal(calls.length, 3)
})

test('every route goes to its path with its method and body, and unwraps its answer', async () => {
  const run = { id: 'run_1', state: 'queued' }
  const { calls, fetch } = recorder((url, init) => {
    if (url === '/api/machines') return json(200, { computers: [{ id: 'mach_1' }] })
    if (url === '/api/machines/pairing') return json(200, { code: 'ABCD-1234', expiresAt: 'later' })
    if (init.method === 'DELETE') return json(204)
    if (url.startsWith('/api/runs/run_1/events')) return json(200, { events: [], lastSeq: 0, more: false })
    if (url.startsWith('/api/runs')) return json(200, { run })
    if (url === '/api/documents/doc%201/save') return json(200, { status: 'saved', rev: 2, version: { n: 1 } })
    if (url === '/api/documents/doc%201/versions') return json(200, { versions: [{ n: 1 }] })
    if (url === '/api/documents/doc%201/versions/1') return json(200, { version: { n: 1, body: [] } })
    if (url === '/api/documents/doc%201/versions/1/restore') return json(200, { status: 'restored', rev: 3, version: { n: 2 } })
    if (url === '/api/documents/doc%201/ask') return json(200, { run })
    if (url === '/api/channels') return json(200, { email: { available: false }, telegram: { available: false } })
    if (url === '/api/channels/email/held') return json(200, { held: [{ id: 'held_1', from: { address: 'x@y.co', name: null }, subject: 'Hi', at: 'now', reason: 'unknown_sender' }] })
    if (url === '/api/channels/email/held/held%201/allow') return json(201, { sender: { address: 'x@y.co', status: 'pending' } })
    if (url === '/api/channels/email/senders') return json(201, { sender: { address: 'a@b.co', status: 'pending' } })
    if (url === '/api/channels/telegram/bot') return json(201, { bot: { username: 'MyBot', connectedAt: 'now', linked: null, startUrl: 'https://t.me/MyBot?start=x' } })
    if (url === '/api/channels/telegram/bot/points') return json(200, { points: 'elsewhere' })
    if (url === '/api/files/file_1/text') return json(200, { status: 'ok', lines: [{ text: 'hi' }], truncated: false })
    return json(500, {})
  })
  const api = createApi({ fetch, onSignedOut: () => assert.fail('not signed out') })
  const requestId = newRequestId()

  assert.deepEqual(await api.machines.list(), [{ id: 'mach_1' }])
  assert.equal((await api.machines.pairingCode())['code'], 'ABCD-1234')
  assert.equal(await api.machines.remove('mach_1'), undefined)
  assert.equal(await api.runs.start({ requestId, sessionId: 's1', agent: 'claude', message: 'Draft it' }), run)
  assert.equal(await api.runs.get('run_1'), run)
  assert.deepEqual(await api.runs.events('run_1', 4), { events: [], lastSeq: 0, more: false })
  assert.equal(await api.runs.stop('run_1'), run)
  assert.equal(await api.runs.answer('run_1', { requestId, text: 'Yes' }), run)
  assert.equal(await api.runs.rerun('run_1', { requestId, agent: 'codex' }), run)
  assert.equal((await api.documents.save('doc 1', { requestId, baseRev: 1, body: [] }))['status'], 'saved')
  assert.deepEqual(await api.documents.versions('doc 1'), [{ n: 1 }])
  assert.equal((await api.documents.version('doc 1', 1))['n'], 1)
  assert.equal((await api.documents.restore('doc 1', 1, { requestId }))['status'], 'restored')
  assert.equal(await api.documents.ask('doc 1', { requestId, sessionId: 's1', message: 'Tighten it', agent: 'claude' }), run)
  assert.equal(api.documents.exportUrl('doc 1'), '/api/documents/doc%201/export')
  assert.equal(read(await api.channels.state(), 'email', 'available'), false)
  assert.equal((await api.channels.addSender('a@b.co'))['status'], 'pending')
  assert.equal((await api.channels.held())[0]?.['id'], 'held_1')
  assert.equal((await api.channels.allowHeld('held 1'))['address'], 'x@y.co')
  assert.equal(await api.channels.removeSender('a+x@b.co'), undefined)
  assert.equal((await api.channels.connectTelegram('123:abc'))['startUrl'], 'https://t.me/MyBot?start=x')
  assert.equal(await api.channels.telegramPoints(), 'elsewhere')
  assert.equal(await api.channels.disconnectTelegram(), undefined)
  assert.equal(api.files.downloadUrl('file_1'), '/api/files/file_1')
  assert.equal(read(await api.files.text('file_1'), 'lines', 0, 'text'), 'hi')

  const route = (c: Recorded) => `${c.method} ${c.url}`
  assert.deepEqual(calls.map(route), [
    'GET /api/machines', 'POST /api/machines/pairing', 'DELETE /api/machines/mach_1',
    'POST /api/runs', 'GET /api/runs/run_1', 'GET /api/runs/run_1/events?after=4', 'POST /api/runs/run_1/stop',
    'POST /api/runs/run_1/answer', 'POST /api/runs/run_1/rerun',
    'POST /api/documents/doc%201/save', 'GET /api/documents/doc%201/versions', 'GET /api/documents/doc%201/versions/1',
    'POST /api/documents/doc%201/versions/1/restore', 'POST /api/documents/doc%201/ask',
    'GET /api/channels', 'POST /api/channels/email/senders', 'GET /api/channels/email/held', 'POST /api/channels/email/held/held%201/allow', 'DELETE /api/channels/email/senders/a%2Bx%40b.co',
    'POST /api/channels/telegram/bot', 'GET /api/channels/telegram/bot/points', 'DELETE /api/channels/telegram/bot', 'GET /api/files/file_1/text',
  ])
  assert.ok(calls.every(c => c.credentials === 'same-origin'))
  assert.deepEqual(calls[3]?.body, { requestId, sessionId: 's1', agent: 'claude', message: 'Draft it' })
  assert.deepEqual(calls[9]?.body, { requestId, baseRev: 1, body: [] })
  assert.deepEqual(calls.find(c => c.url === '/api/channels/telegram/bot' && c.method === 'POST')?.body, { token: '123:abc' })
  assert.ok(calls.filter(c => c.method !== 'GET').every(c => c.headers['content-type'] === 'application/json' && c.body !== undefined), 'the server refuses a POST or DELETE without a JSON body')
})

test('the answer about an earlier computer names it and goes to the new one', async () => {
  const { calls, fetch } = recorder(() => json(204))
  assert.equal(await createApi({ fetch }).machines.answerSame('mach_2', 'mach_1', true), undefined)
  assert.deepEqual(calls.map(({ method, url, body }) => [method, url, body]), [['POST', '/api/machines/mach_2/same', { earlier: 'mach_1', same: true }]])
})

test('an answer about the web goes to its document, with the version the person saw, or to its chat', async () => {
  const { calls, fetch } = recorder(() => json(200, {}))
  assert.equal(await createApi({ fetch }).documents.allowWeb('doc 1', true, 4), undefined)
  assert.equal(await createApi({ fetch }).runs.allowWeb('chat 1', true), undefined)
  assert.deepEqual(calls.map(({ method, url }) => [method, url]), [['POST', '/api/documents/doc%201/web'], ['POST', '/api/runs/chats/chat%201/web']])
  const sent = calls.map(({ body }) => body as { requestId: string })
  for (const { requestId } of sent) assert.match(requestId, /^web-/)
  assert.deepEqual(sent, [{ requestId: sent[0]?.requestId, allowed: true, seen: 4 }, { requestId: sent[1]?.requestId, allowed: true }])
})

test('a mutating call refuses to run without a requestId, so a retry can never make a second run', async () => {
  const api = createApi({ fetch: async () => assert.fail('nothing is sent') })
  await assert.rejects(api.runs.start(withoutId({ sessionId: 's1', agent: 'claude' })), TypeError)
  await assert.rejects(api.runs.answer('run_1', withoutId({ text: 'x' })), TypeError)
  await assert.rejects(api.runs.rerun('run_1', withoutId({})), TypeError)
  await assert.rejects(api.documents.save('d', withoutId({ baseRev: 0, body: [] })), TypeError)
  await assert.rejects(api.documents.restore('d', 1, withoutId({})), TypeError)
  await assert.rejects(api.documents.ask('d', withoutId({ sessionId: 's', message: 'm', agent: 'claude' })), TypeError)
  assert.notEqual(newRequestId(), newRequestId())
  assert.match(newRequestId(), /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/)
})

test('a retry of the same action sends the same requestId', async () => {
  let n = 0
  const { calls, fetch } = recorder(() => (n++ === 0 ? Promise.reject(new TypeError('Failed to fetch')) : json(200, { run: { id: 'run_1' } })))
  const api = createApi({ fetch })
  const action = { requestId: newRequestId(), sessionId: 's1', agent: 'claude' }
  await assert.rejects(api.runs.start(action), (e: ApiError) => e.code === 'network')
  await api.runs.start(action)
  assert.equal(calls[0]?.body?.['requestId'], calls[1]?.body?.['requestId'])
})

test('the server refusal becomes one typed error with code, message and status', async () => {
  const api = createApi({ fetch: async () => json(409, { error: { code: 'session_busy', message: 'Legan is still working on this.' } }) })
  const error = await caught(api.runs.rerun('run_1', { requestId: 'r1' }))
  assert.ok(error instanceof ApiError)
  assert.equal(error.code, 'session_busy')
  assert.equal(error.message, 'Legan is still working on this.')
  assert.equal(error.status, 409)
  assert.equal(error.network, false)

  const opaque = await caught(createApi({ fetch: async () => json(502) }).machines.list())
  assert.equal(opaque.code, 'http_502')
  assert.equal(opaque.status, 502)
})

const REFUSED_WORDS = {
  400: 'That didn’t work.',
  403: 'Legan didn’t allow this.',
  404: 'Legan couldn’t find this. It may be gone.',
  408: 'That didn’t work. Try again.',
  409: 'This changed in the meantime. Look at it again, then try once more.',
  413: 'This is too large to send. Make it smaller, then try again.',
  429: 'Too many tries right now. Wait a minute, then try again.',
  500: 'Something went wrong on our side. Try again.',
  502: 'Something went wrong on our side. Try again.',
}

const refusedWith = async (status: number, reply: () => Response) => {
  const error = await caught(createApi({ fetch: async () => reply() }).runs.rerun('run_1', { requestId: 'r1' }))
  assert.equal(error.status, status)
  return error
}

test('a refusal without a sentence gets a plain one, and keeps its code and status', async () => {
  for (const [key, words] of Object.entries(REFUSED_WORDS)) {
    const status = Number(key)
    const error = await refusedWith(status, () => new Response('', { status }))
    assert.deepEqual([error.message, error.code], [words, `http_${status}`])
    assert.equal((await refusedWith(status, () => new Response('<html>', { status }))).message, words)
    const named = await refusedWith(status, () => json(status, { error: { code: 'waits' } }))
    assert.deepEqual([named.message, named.code, named.wordless, error.wordless], [words, 'waits', true, true])
    assert.equal((await refusedWith(status, () => json(status, { error: { code: 'waits', message: 'It waits.' } }))).wordless, false)
  }
})

test('a text about the form of a request is not shown to a person', async () => {
  for (const [code, message] of [['invalid_request', 'body: Expected string'], ['invalid_json', 'The request body is not valid JSON.']]) {
    const error = await refusedWith(400, () => json(400, { error: { code, message } }))
    assert.deepEqual([error.message, error.code], [REFUSED_WORDS[400], code])
  }
})

test('a network failure is its own named case and never a redirect', async () => {
  let left = 0
  const api = createApi({ fetch: async () => { throw new TypeError('Failed to fetch') }, onSignedOut: () => left++ })
  const error = await caught(api.channels.state())
  assert.equal(error.code, 'network')
  assert.equal(error.status, 0)
  assert.equal(error.network, true)
  assert.equal(left, 0)
})

test('a 401 from any route sends the person to sign in once, and still rejects the call', async () => {
  let left = 0
  const api = createApi({ fetch: async () => json(401, { error: { code: 'unauthenticated', message: 'Sign in.' } }), onSignedOut: () => left++ })
  for (const call of [() => api.machines.list(), () => api.documents.versions('d'), () => api.channels.state()]) {
    const error = await caught(call())
    assert.equal(error.signedOut, true)
    assert.equal(error.code, 'unauthenticated')
  }
  assert.equal(left, 1)
})

interface FakeUpload {
  onprogress: (event: { lengthComputable: boolean, loaded: number, total: number }) => void
}

class FakeXhr {
  static last: FakeXhr | null = null
  declare static script: (xhr: FakeXhr) => void
  headers: Record<string, string>
  upload: FakeUpload
  declare method: string
  declare url: string
  declare form: FormData
  declare status: number
  declare responseText: string
  declare withCredentials: boolean
  declare onload: () => void
  declare onerror: () => void
  declare onabort: (() => void) | undefined
  constructor() {
    this.headers = {}
    this.upload = {} as FakeUpload
    FakeXhr.last = this
  }
  open(method: string, url: string) {
    this.method = method
    this.url = url
  }
  setRequestHeader(name: string, value: string) {
    this.headers[name] = value
  }
  send(form: FormData) {
    this.form = form
    queueMicrotask(() => FakeXhr.script(this))
  }
  abort() {
    this.onabort?.()
  }
}

test('upload sends one multipart file with its idempotency key, reports progress and answers the file', async () => {
  FakeXhr.script = xhr => {
    xhr.upload.onprogress({ lengthComputable: true, loaded: 5, total: 10 })
    xhr.upload.onprogress({ lengthComputable: true, loaded: 10, total: 10 })
    xhr.status = 201
    xhr.responseText = JSON.stringify({ id: 'file_1', name: 'brief.txt', kind: 'txt', size: 10, sha256: 'x', text: { status: 'ok', lineCount: 1, truncated: false } })
    xhr.onload()
  }
  const api = createApi({ XMLHttpRequest: FakeXhr as unknown as typeof XMLHttpRequest, fetch: async () => assert.fail('uploads use XHR') })
  const progress: number[] = []
  const ref = read(await api.files.upload(new Blob(['hello text']), { idempotencyKey: 'upload-key-1', name: 'brief.txt', onProgress: p => progress.push(p.loaded / p.total) }), 'id')
  assert.equal(ref, 'file_1')
  assert.deepEqual(progress, [0.5, 1])
  assert.equal(FakeXhr.last?.method, 'POST')
  assert.equal(FakeXhr.last?.url, '/api/files')
  assert.equal(FakeXhr.last?.withCredentials, true)
  assert.equal(FakeXhr.last?.headers['idempotency-key'], 'upload-key-1')
  assert.equal((FakeXhr.last?.form.get('file') as File | undefined)?.name, 'brief.txt')
})

test('every named file refusal arrives as its code, a dropped upload is a network error, and a 401 signs out', async () => {
  const api = createApi({ XMLHttpRequest: FakeXhr as unknown as typeof XMLHttpRequest, onSignedOut: () => { left++ } })
  let left = 0
  for (const [status, code] of [[413, 'file_too_large'], [400, 'file_empty'], [415, 'file_type_unsupported'], [400, 'too_many_files']] as const) {
    FakeXhr.script = xhr => {
      xhr.status = status
      xhr.responseText = JSON.stringify({ error: { code, message: 'no' } })
      xhr.onload()
    }
    const error = await caught(api.files.upload(new Blob(['x'])))
    assert.equal(error.code, code)
    assert.equal(error.status, status)
  }
  FakeXhr.script = xhr => xhr.onerror()
  assert.equal((await caught(api.files.upload(new Blob(['x'])))).code, 'network')
  FakeXhr.script = xhr => {
    xhr.status = 401
    xhr.responseText = ''
    xhr.onload()
  }
  assert.equal((await caught(api.files.upload(new Blob(['x'])))).status, 401)
  assert.equal(left, 1)
  const keys = new Set<string | undefined>()
  FakeXhr.script = xhr => {
    keys.add(xhr.headers['idempotency-key'])
    xhr.onerror()
  }
  await api.files.upload(new Blob(['x'])).catch(() => {})
  await api.files.upload(new Blob(['x'])).catch(() => {})
  assert.equal(keys.size, 2, 'each upload without a key gets a new one')
})

function eventServer(total: { value: number }, { pageSize = 3, failFirst = 0, shuffle = false } = {}) {
  const asked: number[] = []
  let failures = failFirst
  const all = Array.from({ length: total.value }, (_, i) => ({ seq: i + 1, type: 'text', text: `t${i + 1}` }))
  return {
    asked,
    add(n: number) {
      for (let i = 0; i < n; i++) all.push({ seq: all.length + 1, type: 'text', text: `t${all.length + 1}` })
    },
    api: {
      runs: {
        events: async (_runId: string, after: number) => {
          asked.push(after)
          if (failures > 0) {
            failures--
            throw Object.assign(new Error('down'), { code: 'network', status: 0 })
          }
          const page = all.filter(e => e.seq > after).slice(0, pageSize)
          return { events: shuffle ? [...page].reverse() : page, lastSeq: all.length, more: all.some(e => e.seq > (page.at(-1)?.seq ?? after)) }
        },
      },
    },
  }
}

const seqs = (list: readonly RunEvent[]) => list.map(e => e.seq)

test('following a run fetches only when its event number moves, pages to the end, and keeps order without gaps or repeats', async () => {
  const server = eventServer({ value: 7 }, { shuffle: true })
  const seen: number[][] = []
  const follower = followRun({ api: server.api, runId: 'run_1', onEvents: list => seen.push(seqs(list)) })
  follower.update({ id: 'run_1', events: 0 })
  await follower.idle()
  assert.deepEqual(server.asked, [])

  follower.update({ id: 'run_1', events: 7 })
  follower.update({ id: 'run_1', events: 7 })
  await follower.idle()
  assert.deepEqual(server.asked, [0, 3, 6])
  assert.deepEqual(seqs(follower.events()), [1, 2, 3, 4, 5, 6, 7])

  follower.update({ id: 'run_1', events: 7 })
  await follower.idle()
  assert.equal(server.asked.length, 3)

  server.add(2)
  follower.update({ id: 'run_1', events: 9 })
  await follower.idle()
  assert.deepEqual(server.asked.slice(3), [7])
  assert.deepEqual(seqs(follower.events()), [1, 2, 3, 4, 5, 6, 7, 8, 9])
  assert.deepEqual(seen.at(-1), [1, 2, 3, 4, 5, 6, 7, 8, 9])
  assert.equal(follower.lastSeq, 9)
})

test('a follower retries a failed page from where it stopped', async () => {
  const server = eventServer({ value: 4 }, { failFirst: 2, pageSize: 10 })
  const waits: number[] = []
  const errors: unknown[] = []
  const follower = followRun({ api: server.api, runId: 'run_1', sleep: async ms => { waits.push(ms) }, random: () => 0.5, onError: e => errors.push((e as ApiError).code) })
  follower.update({ events: 4 })
  await follower.idle()
  assert.deepEqual(server.asked, [0, 0, 0])
  assert.deepEqual(waits, [500, 1000])
  assert.deepEqual(errors, ['network', 'network'])
  assert.deepEqual(seqs(follower.events()), [1, 2, 3, 4])
})

test('an event number that moves during a fetch is caught up in the same pass', async () => {
  const server = eventServer({ value: 2 }, { pageSize: 10 })
  let release: (value?: unknown) => void = () => {}
  const gate = new Promise(resolve => { release = resolve })
  const slow: FollowApi = { runs: { events: async (id, after) => { if (after === 0) await gate; return server.api.runs.events(id, after) } } }
  const follower = followRun({ api: slow, runId: 'run_1' })
  follower.update({ events: 2 })
  server.add(3)
  follower.update({ events: 5 })
  release()
  await follower.idle()
  assert.deepEqual(seqs(follower.events()), [1, 2, 3, 4, 5])
})

test('a save asked to outlive the page goes out with keepalive, and a normal save does not', async () => {
  const inits: RequestInit[] = []
  const api = createApi({ fetch: async (_url, init) => (inits.push(init), json(200, { status: 'saved', rev: 2, version: { n: 1 } })) })
  await api.documents.save('d', { requestId: newRequestId(), baseRev: 1, body: [] }, { keepalive: true })
  await api.documents.save('d', { requestId: newRequestId(), baseRev: 2, body: [] })
  assert.deepEqual(inits.map(i => i.keepalive === true), [true, false])
})

test('export downloads the document file under the name the server gives it, and a refusal is a typed error', async () => {
  const bytes = new Uint8Array([80, 75, 3, 4])
  const file = (status: number, headers: Record<string, string>, body?: unknown) => fake({ status, ok: status >= 200 && status < 300, headers: new Headers(headers), blob: async () => new Blob([bytes]), json: async () => body })
  const disposition = `attachment; filename="Bao cao thue van phong.docx"; filename*=UTF-8''B%C3%A1o%20c%C3%A1o%20thu%C3%AA%20v%C4%83n%20ph%C3%B2ng.docx`
  const { calls, fetch } = recorder(url => url === '/api/documents/doc%201/export'
    ? file(200, { 'content-disposition': disposition })
    : file(404, {}, { error: { code: 'not_found', message: 'Not found.' } }))
  const api = createApi({ fetch, onSignedOut: () => assert.fail('not signed out') })

  const got = await api.documents.export('doc 1')
  assert.equal(got.name, 'Báo cáo thuê văn phòng.docx')
  assert.deepEqual(new Uint8Array(await got.blob.arrayBuffer()), bytes)
  assert.deepEqual(calls.map(c => [c.method, c.url, c.credentials]), [['GET', '/api/documents/doc%201/export', 'same-origin']])

  await api.documents.export('gone', undefined, '?format=pdf').catch(() => {})
  assert.equal(calls.at(-1)?.url, '/api/documents/gone/export?format=pdf')
  await assert.rejects(api.documents.export('gone'), (e: unknown) => e instanceof ApiError && e.code === 'not_found' && e.status === 404)
  const offline = createApi({ fetch: async () => { throw new TypeError('Failed to fetch') } })
  await assert.rejects(offline.documents.export('doc 1'), (e: unknown) => e instanceof ApiError && e.network)

  assert.equal(fileNameOf('attachment; filename="Deck.pptx"'), 'Deck.pptx')
  assert.equal(fileNameOf(`attachment; filename="x.docx"; filename*=UTF-8''%E0%A4%A`), 'x.docx')
  assert.equal(fileNameOf(null), null)
})

test('sessions are listed and ended, and one that ended a moment ago counts as ended', async () => {
  const session = { id: 'sess_1', current: false, browser: 'Chrome on Linux', signedInAt: '2026-12-01T08:00:00.000Z', lastUsedAt: '2026-12-24T08:00:00.000Z' }
  const { calls, fetch } = recorder((url, init) => {
    if (init.method === 'GET') return json(200, { sessions: [session] })
    if (url.endsWith('sess_ended')) return json(404, { error: { code: 'not_found', message: 'That session has already ended.' } })
    if (url.endsWith('sess_down')) return json(500)
    return json(204)
  })
  const { sessions } = createApi({ fetch })
  assert.deepEqual(await sessions.list(), [session])
  assert.equal(await sessions.end('sess_1'), undefined)
  assert.equal(await sessions.end('sess_ended'), undefined)
  assert.equal(await sessions.endOthers(), undefined)
  assert.equal((await caught(sessions.end('sess_down'))).status, 500)
  assert.deepEqual(calls.map(call => `${call.method} ${call.url}`), ['GET /api/auth/sessions', 'DELETE /api/auth/sessions/sess_1', 'DELETE /api/auth/sessions/sess_ended', 'DELETE /api/auth/sessions', 'DELETE /api/auth/sessions/sess_down'])
})

test('a stream reads its events, opens again after a refused connection, and stays closed once left', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const opened: { url: string; readyState: number; closed: boolean; tell(name: string, data?: string): void }[] = []
  class FakeSource {
    readonly CLOSED = 2
    readyState = 1
    closed = false
    heard = new Map<string, (event: { data?: string | undefined }) => void>()
    url: string
    constructor(url: string) {
      this.url = url
      opened.push(this)
    }
    addEventListener(name: string, listener: (event: { data?: string | undefined }) => void) { this.heard.set(name, listener) }
    tell(name: string, data?: string) { this.heard.get(name)?.({ data }) }
    close() { this.closed = true }
  }
  const heard: unknown[] = []
  const leave = createApi({ EventSource: FakeSource as unknown as typeof EventSource }).stream('/bot/stream?account=a', { news: data => heard.push(data) })
  opened[0]!.tell('news', '{"n":1}')
  opened[0]!.tell('error')
  t.mock.timers.tick(60_000)
  assert.equal(opened.length, 1, 'the browser itself opens a dropped stream again')
  opened[0]!.readyState = 2
  opened[0]!.tell('error')
  t.mock.timers.tick(2000)
  opened[1]!.tell('news', '{"n":2}')
  assert.deepEqual([opened.map(one => one.url), heard], [['/api/bot/stream?account=a', '/api/bot/stream?account=a'], [{ n: 1 }, { n: 2 }]])
  opened[1]!.readyState = 2
  opened[1]!.tell('error')
  leave()
  t.mock.timers.tick(60_000)
  assert.deepEqual([opened.length, opened[1]!.closed], [2, true])
})

test('a conversation preview reads and downloads through its own entry even while the issue reads the same file', async () => {
  const { fetch, calls } = recorder(() => json(200, { status: 'ok', lines: [] }))
  const { files } = createApi({ fetch })
  await Promise.all([files.text('file_1'), files.text('file_1', { entry: 'ent_2' })])
  assert.deepEqual(calls.map(call => call.url), ['/api/files/file_1/text', '/api/bot/entries/ent_2/files/file_1/text'])
  assert.equal(files.downloadUrl('file_1', 'ent_2'), '/api/bot/entries/ent_2/files/file_1')
})

test('a saved picture uses only the version file address with each id encoded separately', () => {
  const { files } = createApi({ base: '/custom', fetch: async () => assert.fail('no lookup') })
  const file = 'file /?#%'
  assert.equal(files.downloadUrl(file, { documentId: 'a/b #?', version: 17 }), '/custom/documents/a%2Fb%20%23%3F/versions/17/files/file%20%2F%3F%23%25')
  assert.equal(files.downloadUrl(file), '/custom/files/file%20%2F%3F%23%25')
  assert.equal(files.downloadUrl(file, 'entry/1'), '/custom/bot/entries/entry%2F1/files/file%20%2F%3F%23%25')
})

test('Send and Send now name the displayed revision only when the list includes one', async () => {
  const { fetch, calls } = recorder(() => json(200, {}))
  const { waiting } = createApi({ fetch }).runs
  const old = { state: 'paused' as const, reason: 'stopped' }
  const current = { ...old, revision: '1767225600001001' }
  const shown = { ...current, requestId: 'first' }
  const warning = { state: 'refused' as const, reason: 'costs_now', revision: '1767225600001002' }
  for (const action of ['send', 'now'] as const) {
    await waiting[action]('one', old)
    await waiting[action]('one', shown)
  }
  await waiting.send('one', warning)
  assert.deepEqual(calls.map(({ url, body }) => [url, body]), [
    ['/api/runs/waiting/one/send', {}], ['/api/runs/waiting/one/send', current],
    ['/api/runs/waiting/one/now', {}], ['/api/runs/waiting/one/now', current],
    ['/api/runs/waiting/one/send', warning],
  ])
})
