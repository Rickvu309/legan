import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { after, test } from 'node:test'
import JSZip from 'jszip'
import { TEST_SITE_ORIGIN, testApp } from '../../platform/testing/index.ts'
import { identity, testSignIn } from '../identity/index.ts'
import { workspace } from '../workspace/index.ts'
import { files } from './index.ts'
import { STORE_LIMITS, fileStore } from './store.ts'

const { app, platform } = await testApp([identity, workspace, files])
after(() => platform.close())

const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url))

async function signIn() {
  const { accountId, cookie } = await testSignIn(app, platform)
  return { accountId, headers: { origin: TEST_SITE_ORIGIN, cookie } }
}

function form(parts: Array<{ name: string; bytes: Uint8Array }>) {
  const data = new FormData()
  for (const part of parts) data.append('file', new Blob([part.bytes]), part.name)
  return data
}

const upload = (headers: Record<string, string>, body: FormData | ReadableStream<Uint8Array>, extra: Record<string, string> = {}) =>
  app.request('/api/files', { method: 'POST', headers: { ...headers, ...extra }, body, ...(body instanceof FormData ? {} : { duplex: 'half' }) } as RequestInit)

async function errorCode(res: Response) {
  return ((await res.json()) as { error: { code: string } }).error.code
}

async function refused(res: Response, status: number, code: string) {
  assert.equal(res.status, status, code)
  assert.equal(await errorCode(res), code)
}

const NAME = 'Báo cáo quý 3.docx'

test('upload a DOCX, download the same bytes, and read its text', async () => {
  const { headers } = await signIn()
  const bytes = fixture('report.docx')
  const res = await upload(headers, form([{ name: NAME.normalize('NFD'), bytes }]))
  assert.equal(res.status, 201)
  const ref = (await res.json()) as { id: string; name: string; kind: string; size: number }
  assert.equal(ref.name, NAME)
  assert.deepEqual([ref.kind, ref.size], ['docx', bytes.length])

  const download = await app.request(`/api/files/${ref.id}`, { headers })
  assert.equal(download.status, 200)
  assert.deepEqual(Buffer.from(await download.arrayBuffer()), bytes)
  assert.equal(download.headers.get('content-type'), 'application/vnd.openxmlformats-officedocument.wordprocessingml.document')
  assert.equal(download.headers.get('content-disposition'), `attachment; filename="Bao cao quy 3.docx"; filename*=UTF-8''${encodeURIComponent(NAME)}`)
  assert.equal(download.headers.get('x-content-type-options'), 'nosniff')

  const text = await app.request(`/api/files/${ref.id}/text`, { headers })
  assert.equal(text.status, 200)
  const body = (await text.json()) as { status: string; lines: Array<{ text: string }>; truncated: boolean }
  assert.equal(body.status, 'ok')
  assert.equal(body.lines.length, 6)
  assert.equal(body.lines[1]?.text, 'Hợp đồng thuê văn phòng tại Đà Nẵng')
})

test('asking for a text is answered in time while the file is still in line, and with the text once it is read', { timeout: 10_000 }, async t => {
  const { headers } = await signIn()
  const { promise: free, resolve: release } = Promise.withResolvers<void>()
  const { open } = platform.files
  t.after(() => release())
  t.after(() => Object.assign(STORE_LIMITS, { answerMs: 25_000 }))
  t.mock.method(platform.files, 'open', (key: string) => Readable.from((async function* () {
    await free
    yield* open.call(platform.files, key)
  })(), { objectMode: false }))
  const sent = await upload(headers, form([{ name: 'slow.txt', bytes: Buffer.from('slow') }]))
  assert.equal(sent.status, 201)
  const { id, text } = (await sent.json()) as { id: string; text: unknown }
  assert.deepEqual(text, { status: 'waiting', lineCount: 0, truncated: false })
  const ask = async () => (await app.request(`/api/files/${id}/text`, { headers })).json()
  Object.assign(STORE_LIMITS, { answerMs: 100 })
  assert.deepEqual(await ask(), { status: 'waiting', lines: [], truncated: false, reading: true })
  Object.assign(STORE_LIMITS, { answerMs: 25_000 })
  const waits = ask()
  release()
  assert.deepEqual(await waits, { status: 'ok', lines: [{ text: 'slow' }], truncated: false })
})

test('a text that comes after the limit still says that a part of the file could not be read', { timeout: 10_000 }, async t => {
  const { headers } = await signIn()
  const { promise: free, resolve: release } = Promise.withResolvers<void>()
  const { open } = platform.files
  t.after(() => release())
  t.after(() => Object.assign(STORE_LIMITS, { answerMs: 25_000 }))
  t.mock.method(platform.files, 'open', (key: string) => Readable.from((async function* () {
    await free
    yield* open.call(platform.files, key)
  })(), { objectMode: false }))
  const partly = await new JSZip().file('word/document.xml', '<w:document><w:body><w:p><w:t>first</w:t></w:p><w:p><w:t>words').generateAsync({ type: 'nodebuffer' })
  const { id } = (await (await upload(headers, form([{ name: 'partly.docx', bytes: partly }]))).json()) as { id: string }
  const ask = async () => (await app.request(`/api/files/${id}/text`, { headers })).json()
  Object.assign(STORE_LIMITS, { answerMs: 100 })
  assert.deepEqual(await ask(), { status: 'waiting', lines: [], truncated: false, reading: true })
  Object.assign(STORE_LIMITS, { answerMs: 25_000 })
  release()
  assert.deepEqual(await ask(), { status: 'ok', lines: [{ text: 'first' }], truncated: false, damaged: true })
})

test('an HTML upload is served as a plain text attachment, never inline HTML', async () => {
  const { headers } = await signIn()
  const res = await upload(headers, form([{ name: 'page.html', bytes: Buffer.from('<script>alert(1)</script>') }]))
  const { id, kind } = (await res.json()) as { id: string; kind: string }
  assert.equal(kind, 'txt')
  const download = await app.request(`/api/files/${id}`, { headers })
  assert.equal(download.headers.get('content-type'), 'text/plain; charset=utf-8')
  assert.match(download.headers.get('content-disposition') ?? '', /^attachment;/)
  assert.equal(download.headers.get('content-security-policy'), "default-src 'none'; sandbox")
})

test('another account, a bad id and no session get 404 or 401', async () => {
  const owner = await signIn()
  const { id } = (await (await upload(owner.headers, form([{ name: 'a.txt', bytes: Buffer.from('một') }]))).json()) as { id: string }
  const stranger = await signIn()
  for (const path of [`/api/files/${id}`, `/api/files/${id}/text`, '/api/files/file_nope', '/api/files/file_nope/text']) {
    const res = await app.request(path, { headers: stranger.headers })
    assert.equal(res.status, 404, path)
    assert.equal(await errorCode(res), 'file_not_found')
  }
  assert.equal((await app.request(`/api/files/${id}`)).status, 401)
  assert.equal((await upload({ origin: TEST_SITE_ORIGIN }, form([{ name: 'a.txt', bytes: Buffer.from('x') }]))).status, 401)
})

test('each refused upload names its reason', async () => {
  const { headers } = await signIn()
  await refused(await upload(headers, form([{ name: 'empty.txt', bytes: new Uint8Array() }])), 400, 'file_empty')
  await refused(await upload(headers, form([{ name: 'tool.exe', bytes: Buffer.from([0x7f, 0x45, 0x4c, 0x46, 0, 1]) }])), 415, 'file_type_unsupported')
  const none = new FormData()
  none.append('note', 'no file here')
  await refused(await upload(headers, none), 400, 'file_missing')
  await refused(await upload(headers, form([{ name: 'a.txt', bytes: Buffer.from('a') }, { name: 'b.txt', bytes: Buffer.from('b') }])), 400, 'too_many_files')
  await refused(await app.request('/api/files', { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: '{}' }), 415, 'multipart_required')
  await refused(await upload(headers, new Blob(['garbage']).stream(), { 'content-type': 'multipart/form-data; boundary=x' }), 400, 'multipart_invalid')
})

function multipartStream(name: string, size: number, onPull: (sent: number) => void): ReadableStream<Uint8Array> {
  const boundary = 'legan-boundary'
  const head = Buffer.from(`--${boundary}\r\ncontent-disposition: form-data; name="file"; filename="${name}"\r\ncontent-type: text/plain\r\n\r\n`)
  const chunk = Buffer.alloc(1024 * 1024, 0x61)
  let sent = 0
  return new ReadableStream({
    pull(controller) {
      if (sent === 0) controller.enqueue(head)
      if (sent >= size) {
        controller.enqueue(Buffer.from(`\r\n--${boundary}--\r\n`))
        controller.close()
        return
      }
      sent += chunk.length
      onPull(sent)
      controller.enqueue(chunk)
    },
  })
}

test('a Content-Length over 50 MB is refused before the body is read', async () => {
  const { headers } = await signIn()
  let pulled = 0
  const res = await upload(headers, multipartStream('big.txt', 60 * 1024 * 1024, sent => (pulled = sent)), {
    'content-type': 'multipart/form-data; boundary=legan-boundary',
    'content-length': String(60 * 1024 * 1024 + 300),
  })
  assert.equal(res.status, 413)
  assert.equal(await errorCode(res), 'file_too_large')
  assert.ok(pulled <= 2 * 1024 * 1024, `pulled ${pulled} bytes`)
})

test('a file of exactly 50 MB is stored, and one that is one byte larger is refused', async () => {
  const { headers } = await signIn()
  const type = { 'content-type': 'multipart/form-data; boundary=legan-boundary' }
  const head = Buffer.from('--legan-boundary\r\ncontent-disposition: form-data; name="file"; filename="largest.txt"\r\ncontent-type: text/plain\r\n\r\n')
  const whole = (bytes: number) => Buffer.concat([head, Buffer.alloc(bytes, 0x61), Buffer.from('\r\n--legan-boundary--\r\n')])
  for (const [bytes, status] of [[50 * 1024 * 1024, 201], [50 * 1024 * 1024 + 1, 413]] as const) {
    const body = whole(bytes)
    for (const said of [{ 'content-length': String(body.length) }, {}] as Array<Record<string, string>>) {
      const res = await upload(headers, new Blob([body]).stream(), { ...type, ...said })
      assert.equal(res.status, status)
      if (status === 413) assert.equal(await errorCode(res), 'file_too_large')
    }
  }
})

test('a body that lies about its length is stopped once it passes 50 MB', async () => {
  const { headers } = await signIn()
  let pulled = 0
  const res = await upload(headers, multipartStream('liar.txt', 80 * 1024 * 1024, sent => (pulled = sent)), {
    'content-type': 'multipart/form-data; boundary=legan-boundary',
    'content-length': '1000',
  })
  assert.equal(res.status, 413)
  assert.equal(await errorCode(res), 'file_too_large')
  assert.ok(pulled < 60 * 1024 * 1024, `pulled ${pulled} bytes`)
})

test('an Idempotency-Key header makes a resent upload return the first file', async () => {
  const { headers } = await signIn()
  const send = () => upload(headers, form([{ name: 'plan.md', bytes: fixture('plan.md') }]), { 'idempotency-key': 'upload-7' })
  const first = (await (await send()).json()) as { id: string }
  const again = (await (await send()).json()) as { id: string }
  assert.equal(again.id, first.id)
})

test('an upload takes a key of 1 to 200 characters, and stores nothing under a shorter or longer one', async () => {
  const { accountId, headers } = await signIn()
  const send = (key: string) => upload(headers, form([{ name: 'plan.md', bytes: fixture('plan.md') }]), { 'idempotency-key': key })
  const stored = () => readdirSync(join(platform.config.filesDir, accountId)).length
  const ids = new Set<string>()
  for (const key of ['k', 'k'.repeat(199), 'k'.repeat(200), 'k'.repeat(200)]) {
    const res = await send(key)
    assert.equal(res.status, 201, `${key.length} characters`)
    ids.add(((await res.json()) as { id: string }).id)
  }
  assert.deepEqual([ids.size, stored()], [3, 3])
  for (const key of ['', 'k'.repeat(201)]) await refused(await send(key), 400, 'idempotency_key_invalid')
  assert.equal(stored(), 3)
})

const CUT_BOUNDARY = 'legan-boundary'
const filePart = (name: string, bytes: string) => `--${CUT_BOUNDARY}\r\ncontent-disposition: form-data; name="file"; filename="${name}"\r\n\r\n${bytes}`

function cutOff(body: string, end: 'closes' | 'drops'): ReadableStream<Uint8Array> {
  let sent = false
  return new ReadableStream({
    pull(controller) {
      if (!sent) {
        sent = true
        controller.enqueue(Buffer.from(body))
      } else if (end === 'closes') controller.close()
      else controller.error(new Error('aborted'))
    },
  })
}

const inPart = filePart('plan.txt', 'only the first ha')
const inLargePart = filePart('plan.txt', 'a'.repeat(300_000))
const inSecondPart = `${filePart('plan.txt', 'whole')}\r\n${filePart('more.txt', 'only the first ha')}`

for (const [where, body] of Object.entries({ 'in the file': inPart, 'in a large file': inLargePart, 'in a second file': inSecondPart })) {
  for (const end of ['closes', 'drops'] as const) {
    for (const key of [undefined, 'cut-1']) {
      test(`an upload cut off ${where} (body ${end}, ${key ? 'with' : 'without'} a key) gets a 400, and the next upload is saved whole`, async () => {
        const { accountId, headers } = await signIn()
        const keyed: Record<string, string> = key ? { 'idempotency-key': key } : {}
        const cut = await upload(headers, cutOff(body, end), { ...keyed, 'content-type': `multipart/form-data; boundary=${CUT_BOUNDARY}` })
        await refused(cut, 400, 'multipart_invalid')

        const stored = await platform.db.query<{ size: string }>('select size from files_files where account_id = $1', [accountId])
        const dir = join(platform.config.filesDir, accountId)
        const onDisk = existsSync(dir) ? readdirSync(dir) : []
        assert.deepEqual([stored.rows, onDisk], [[], []])

        const whole = 'the whole plan'
        const res = await upload(headers, form([{ name: 'plan.txt', bytes: Buffer.from(whole) }]), keyed)
        assert.equal(res.status, 201)
        const { id } = (await res.json()) as { id: string }
        assert.equal(await (await app.request(`/api/files/${id}`, { headers })).text(), whole)
      })
    }
  }
}

test('a cut-off resend of a saved upload leaves the saved file alone', async () => {
  const { headers } = await signIn()
  const keyed = { 'idempotency-key': 'cut-2' }
  const { id } = (await (await upload(headers, form([{ name: 'plan.txt', bytes: Buffer.from('whole') }]), keyed)).json()) as { id: string }
  await refused(await upload(headers, cutOff(inPart, 'closes'), { ...keyed, 'content-type': `multipart/form-data; boundary=${CUT_BOUNDARY}` }), 400, 'multipart_invalid')
  assert.equal(await (await app.request(`/api/files/${id}`, { headers })).text(), 'whole')
})

const CLAIMS = [{ source: 'run', outside: 'true' }, { source: 'channel', outside: 'false' }, { source: 'export', outside: '' }]
const originOf = async (id: string) => (await platform.db.query('select source, outside from files_files where id = $1', [id])).rows[0]

test('an upload that names another source, in its form, its address or its headers, is stored as an upload', async () => {
  const { headers } = await signIn()
  for (const claim of CLAIMS) {
    const body = new FormData()
    for (const [name, value] of Object.entries(claim)) body.append(name, value)
    body.append('file', new Blob(['words']), 'note.txt')
    for (const [name, value] of Object.entries(claim)) body.append(name, value)
    const res = await app.request(`/api/files?${new URLSearchParams(claim)}`, { method: 'POST', headers: { ...headers, ...claim, 'x-source': claim.source, 'x-outside': claim.outside }, body })
    assert.equal(res.status, 201)
    const ref = (await res.json()) as { id: string }
    assert.deepEqual(await originOf(ref.id), { source: 'upload', outside: false }, claim.source)
  }
})

test('nothing the browser sends changes where a stored file came from', async () => {
  const { accountId, headers } = await signIn()
  const store = fileStore(platform)
  for (const [source, outside] of [['channel', true], ['run', true], ['run', null], ['export', true]] as const) {
    const key = `kept-${source}-${outside}`
    const { id } = await store.put(accountId, { name: 'note.txt', body: Buffer.from('words'), source, outside, idempotencyKey: key })
    const again = await upload(headers, form([{ name: 'note.txt', bytes: Buffer.from('words') }]), { 'idempotency-key': key })
    assert.equal(again.status, 201)
    const uploaded = (await again.json()) as { id: string }
    assert.notEqual(uploaded.id, id, 'the key of an upload is never the key of another file')
    assert.deepEqual(await originOf(uploaded.id), { source: 'upload', outside: false }, key)
    for (const method of ['PUT', 'PATCH', 'POST', 'DELETE']) {
      const res = await app.request(`/api/files/${id}`, { method, headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify({ source: 'upload', outside: false }) })
      assert.ok(res.status === 404 || res.status === 405, `${method} answered ${res.status}`)
    }
    assert.deepEqual(await originOf(id), { source, outside }, key)
  }
})
