import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import { afterEach, test, type TestContext } from 'node:test'
import JSZip from 'jszip'
import { newId, type Module } from '../../platform/index.ts'
import { NO_MIGRATIONS, testApp } from '../../platform/testing/index.ts'
import { decks } from '../decks/index.ts'
import { files, type FileMeta, type FileRef, type FilesHandle } from '../files/index.ts'
import { identity, testSignIn, type TestSignIn } from '../identity/index.ts'
import { machines } from '../machines/index.ts'
import { runs } from '../runs/index.ts'
import { workspace, type MutationResult, type WorkspaceHandle } from '../workspace/index.ts'
import { pdfPictures, readPdf } from './fixtures.testkit.ts'
import { documents, type DocumentsHandle } from './index.ts'
import { CONVERT_LIMITS, KEPT_PICTURES_MS, LIMITS, PICTURE_LIMITS } from './limits.ts'
import type { DocumentBody } from './model.ts'
import { createPictures, PicturesNotRead, type DrawnPicture } from './pictures.ts'
import { measure } from './pictureSize.ts'
import { gif, jpegHead, png, webp } from './pictures.testkit.ts'
import type { DocumentVersion } from './versions.ts'

const closers: Array<() => Promise<void>> = []
afterEach(() => Promise.all(closers.splice(0).map(close => close())))

const p = (id: string, text: string) => ({ type: 'p', id, text })
const pictureOf = (file: string, more: object = {}) => ({ type: 'picture', id: 'pic', file, alt: 'The new kitchen', width: 1, height: 1, ...more })

async function setup() {
  let handles: { records: WorkspaceHandle; files: FilesHandle; documents: DocumentsHandle } | undefined
  const probe: Module = {
    name: 'probe',
    migrations: NO_MIGRATIONS,
    start(_platform, use) {
      handles = { records: use(workspace), files: use(files), documents: use(documents) }
      return {}
    },
  }
  const { app, platform } = await testApp([identity, workspace, files, machines, runs, decks, documents, probe])
  closers.push(() => platform.close())
  assert.ok(handles)
  const h = handles
  const who = await testSignIn(app, platform, 'owner@example.com')
  let n = 0
  const call = (method: string, path: string, body?: unknown, by: TestSignIn = who) => app.request(`/api${path}`, { method, headers: by.headers, ...(body !== undefined && { body: JSON.stringify(body) }) })
  const put = async (id: string, data: object) => {
    const res = await call('POST', '/sync/mutations', { mutations: [{ mutationId: `put-${++n}`, collection: 'documents', id, op: 'put', data: { title: 'Plan', ...data } }] })
    assert.equal(((await res.json()) as { results: MutationResult[] }).results[0]?.status, 'applied')
  }
  const doc = async (id = 'doc') => {
    const record = await h.records.get<string>(who.accountId, 'documents', id)
    return { rev: record?.rev ?? 0, body: record?.data?.['body'] as Record<string, unknown>[], outside: record?.data?.['outside'] === true }
  }
  const save = async (body: unknown, id = 'doc', by = who) => {
    const res = await call('POST', `/documents/${id}/save`, { requestId: `save-${++n}`, baseRev: (await doc(id)).rev, body, newVersion: true }, by)
    return { status: res.status, body: (await res.json()) as { version: { n: number }; error?: { code: string; message: string } } }
  }
  const restore = (version: number) => call('POST', `/documents/doc/versions/${version}/restore`, { requestId: `restore-${++n}` })
  const version = async (at: number) => ((await (await call('GET', `/documents/doc/versions/${at}`)).json()) as { version: DocumentVersion }).version
  const add = (bytes: Uint8Array, source: 'upload' | 'channel' = 'upload', name = 'plan.png'): Promise<FileRef> => h.files.put(who.accountId, { name, body: bytes, source })
  const word = async (id = 'doc') => {
    const file = await h.documents.exportFor(who.accountId, id)
    assert.ok(file)
    const zip = await JSZip.loadAsync(file.bytes)
    const xml = await zip.file('word/document.xml')!.async('string')
    return { outside: file.outside, xml, media: Object.keys(zip.files).filter(path => /^word\/media\/./.test(path)), text: [...xml.matchAll(/<w:t(?: [^>]*)?>([^<]*)</g)].map(m => m[1]).join('\n') }
  }
  const pdf = async (id = 'doc') => {
    const file = await h.documents.exportFor(who.accountId, id, null, undefined, 'pdf')
    assert.ok(file)
    return { outside: file.outside, pictures: await pdfPictures(file.bytes), text: (await readPdf(file.bytes)).text }
  }
  return { app, platform, who, pdf, call, put, doc, save, restore, version, add, word, ...h }
}

test('the size of a picture comes from its own bytes, also when a JPEG has a long head', () => {
  assert.deepEqual(measure(png(320, 200)), { type: 'png', width: 320, height: 200 })
  assert.deepEqual(measure(gif(12, 34)), { type: 'gif', width: 12, height: 34 })
  assert.deepEqual(measure(jpegHead(4000, 3000, 200_000)), { type: 'jpg', width: 4000, height: 3000 })
  assert.equal(measure(jpegHead(4000, 3000, 200_000).subarray(0, 90_000)), 'more')
  assert.equal(measure(webp()), null)
  assert.equal(measure(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>')), null)
  assert.equal(measure(png(1, 1).fill(0, 16, 24)), 'broken')
})

test('a save keeps the picture and writes the size its file has, not the one that was sent', async () => {
  const s = await setup()
  await s.put('doc', { body: [] })
  const small = await s.add(png(320, 200))
  const photo = await s.add(jpegHead(4000, 3000, 200_000), 'upload', 'photo.jpg')
  const saved = await s.save([p('a', 'Before'), pictureOf(small.id, { width: 9, height: 9 }), pictureOf(photo.id, { id: 'two', alt: '' }), p('b', 'After')])
  assert.equal(saved.status, 200, JSON.stringify(saved.body))
  assert.deepEqual((await s.doc()).body, [p('a', 'Before'), pictureOf(small.id, { width: 320, height: 200 }), pictureOf(photo.id, { id: 'two', alt: '', width: 4000, height: 3000 }), p('b', 'After')])
})

test('a document shared in the workspace shows its picture to whoever can read it, and nobody else can use that picture', async () => {
  const s = await setup()
  s.platform.clock.advance(61_000)
  const colleague = await testSignIn(s.app, s.platform, 'owner@example.com')
  const stranger = await testSignIn(s.app, s.platform, 'stranger@example.com')
  const picture = await s.add(png(40, 30))
  await s.put('doc', { body: [], visibility: 'Restricted', access: [{ email: 'binh@example.com', role: 'Can view' }] })
  await s.save([pictureOf(picture.id)])
  assert.equal(colleague.accountId, s.who.accountId)
  const { version } = (await (await s.call('GET', '/documents/doc/versions/2', undefined, colleague)).json()) as { version: DocumentVersion }
  const shown = version.body?.find(block => block.type === 'picture')
  const seen = await s.call('GET', `/files/${shown?.type === 'picture' ? shown.file : ''}`, undefined, colleague)
  assert.deepEqual([seen.status, seen.headers.get('content-type')], [200, 'image/png'])
  assert.equal((await s.call('GET', `/files/${picture.id}`, undefined, stranger)).status, 404)

  await s.call('POST', '/sync/mutations', { mutations: [{ mutationId: 'theirs', collection: 'documents', id: 'theirs', op: 'put', data: { title: 'Theirs', body: [] } }] }, stranger)
  const taken = await s.call('POST', '/documents/theirs/save', { requestId: 'take', baseRev: 1, body: [pictureOf(picture.id)] }, stranger)
  assert.equal(taken.status, 400)
  assert.match(await taken.text(), /picture_unknown/)
})

test('only a PNG, JPEG or GIF can be saved as a picture, whatever its name says', async () => {
  const s = await setup()
  await s.put('doc', { body: [p('a', 'Before')] })
  for (const file of [await s.add(webp()), await s.add(Buffer.from('Just words'))]) {
    const refused = await s.save([pictureOf(file.id)])
    assert.equal(refused.status, 400)
    assert.match(JSON.stringify(refused.body), /picture_type.*Remove it, or add it again/)
  }
  assert.equal((await s.save([pictureOf('https://example.com/a.png')])).status, 400)
  assert.deepEqual((await s.doc()).body, [p('a', 'Before')])
})

test('a picture from outside marks the document on a save, on a restore and in a copy', async () => {
  const s = await setup()
  const own = await s.add(png(10, 10))
  const theirs = await s.add(png(20, 20), 'channel')
  await s.put('doc', { body: [] })
  await s.save([pictureOf(own.id)])
  assert.equal((await s.doc()).outside, false)
  await s.save([pictureOf(theirs.id)])
  assert.equal((await s.doc()).outside, true)

  await s.put('copy', { body: [pictureOf(theirs.id)] })
  assert.equal((await s.word('copy')).outside, true)
  await s.save([pictureOf(theirs.id, { width: 20, height: 20 })], 'copy')
  assert.equal((await s.doc('copy')).outside, true)

  await s.platform.db.query('update documents_versions set outside = false where account_id = $1', [s.who.accountId])
  await s.records.mutate(s.who.accountId, 'server:documents', [{ mutationId: 'documents:clean', collection: 'documents', id: 'doc', op: 'patch', data: { body: [], outside: false } }])
  assert.equal((await s.doc()).outside, false)
  assert.equal((await s.restore(3)).status, 200)
  assert.equal((await s.doc()).outside, true)
})

test('an older version says its picture came from outside, also when that picture is gone from the text', async () => {
  const s = await setup()
  const [own, theirs] = [await s.add(png(10, 10)), await s.add(png(20, 20), 'channel')]
  const marks = async (id: string) => (await s.platform.db.query<{ n: number; outside: boolean }>('select n, outside from documents_versions where document_id = $1 order by n', [id])).rows.map(({ n, outside }) => [n, outside])
  const exported = async (id: string, version: number | null) => (await s.documents.exportFor(s.who.accountId, id, version))?.outside
  await s.put('doc', { body: [pictureOf(theirs.id)] })
  assert.equal((await s.save([p('a', 'No picture')])).status, 200)
  assert.deepEqual(await marks('doc'), [[1, true], [2, false]])
  await s.platform.db.query('update documents_versions set outside = false where document_id = $1', ['doc'])
  assert.deepEqual([await exported('doc', 1), await exported('doc', 2), await exported('doc', null)], [true, false, false])

  await s.put('own', { body: [pictureOf(own.id)] })
  await s.save([p('a', 'No picture')], 'own')
  assert.deepEqual([await marks('own'), await exported('own', 1)], [[[1, false], [2, false]], false])
})

async function meeting(t: TestContext) {
  const s = await setup()
  const theirs = await s.add(png(20, 20), 'channel')
  const marks = async () => (await s.platform.db.query<{ outside: boolean }>("select outside from documents_versions where document_id = 'doc' order by n")).rows.map(({ outside }) => outside)
  const restored = async () => {
    const res = await s.restore(1)
    return [res.status, /The document changed just now\. Try the restore again\./.test(await res.text())]
  }
  const restoredWhile = async (before: object, meanwhile: object) => {
    const own = await s.add(png(10, 10))
    const write = (block: object, step: string) => s.records.mutate(s.who.accountId, 'server:documents', [{ mutationId: `documents:${step}`, collection: 'documents', id: 'doc', op: 'patch', data: { body: [block] as DocumentBody } }])
    await s.put('doc', { body: [pictureOf(own.id)] })
    await s.save([p('a', 'No picture')])
    await write(before, 'before')
    const { open } = s.platform.files
    let changes = 0
    const { mock } = t.mock.method(s.platform.files, 'open', (key: string) => Readable.from((async function* () {
      if (!changes++) await write(meanwhile, 'meanwhile')
      yield* open(key)
    })(), { objectMode: false }))
    const answer = await restored()
    mock.restore()
    assert.equal(changes, 1)
    return { answer, own }
  }
  return { ...s, theirs, marks, restored, restoredWhile }
}

test('a restore that meets a new text with a picture stops and writes nothing, and goes on when it is tried again', async t => {
  const s = await meeting(t)
  const { answer } = await s.restoredWhile(p('b', 'Older'), pictureOf(s.theirs.id))
  assert.deepEqual([answer, await s.marks(), (await s.doc()).body], [[409, true], [false, false], [pictureOf(s.theirs.id)]])
  assert.deepEqual([await s.restored(), await s.marks()], [[200, false], [false, false, true, false]])
})

test('a restore that meets a new text without a picture goes on, and nothing is marked for the picture that was there before', async t => {
  const s = await meeting(t)
  const { answer, own } = await s.restoredWhile(pictureOf(s.theirs.id), p('b', 'Newer'))
  assert.deepEqual([answer, await s.marks()], [[200, false], [false, false, false, false]])
  assert.equal((await s.doc()).body[0]?.['file'], own.id)
})

test('a tab from before pictures keeps one it does not know, and a save that would break it is refused', async () => {
  const s = await setup()
  const file = await s.add(png(320, 200))
  await s.put('doc', { body: [] })
  await s.save([p('a', 'Before'), pictureOf(file.id), p('b', 'After')])
  const [before, picture, after] = (await s.doc()).body
  assert.equal((await s.save([{ ...before, text: 'Changed' }, picture, after])).status, 200)
  const kept = (await s.doc()).body
  assert.deepEqual(kept.map(block => block['type']), ['p', 'picture', 'p'])
  for (const broken of [{ ...picture, type: 'p' }, { ...picture, text: 'typed over it' }, { id: 'pic', type: 'picture', text: '' }]) assert.equal((await s.save([before, broken, after])).status, 400)
  assert.deepEqual((await s.doc()).body, kept)
})

test('a picture whose file is gone stays in the text and in its history, and the Word file and the PDF say it is missing', async () => {
  const s = await setup()
  const file = await s.add(png(320, 200))
  await s.put('doc', { body: [] })
  const { body: { version } } = await s.save([pictureOf(file.id)])
  await s.files.remove(s.who.accountId, file.id)
  assert.equal((await s.save([pictureOf(file.id, { width: 320, height: 200 }), p('b', 'After')])).status, 200)
  assert.equal((await s.restore(version.n)).status, 200)
  assert.deepEqual((await s.doc()).body, [pictureOf(file.id, { width: 320, height: 200 })])
  const word = await s.word()
  assert.deepEqual(word.media, [])
  assert.match(word.text, /Picture missing\. Its file is no longer in Legan\. It shows: The new kitchen/)
  const pdf = await s.pdf()
  assert.deepEqual(pdf.pictures, [])
  assert.match(pdf.text, /Picture missing\. Its file is no longer in Legan\. It shows: The new kitchen/)
})

test('a Word file and a PDF carry the picture at the width of the page, with what it shows', async () => {
  const s = await setup()
  const wide = await s.add(png(3000, 1000))
  const tall = await s.add(png(200, 9000))
  await s.put('doc', { body: [] })
  await s.save([pictureOf(wide.id), pictureOf(tall.id, { id: 'tall', alt: '' })])
  const { pictures, text: read } = await s.pdf()
  assert.deepEqual(pictures.map(({ width, height }) => [width, height]), [[3000, 1000], [200, 9000]])
  assert.match(read, /The new kitchen/)
  const { xml, media, text } = await s.word()
  assert.equal(media.length, 2)
  assert.match(xml, /descr="The new kitchen"/)
  assert.match(text, /The new kitchen/)
  const [first, second] = [...xml.matchAll(/<wp:extent cx="(\d+)" cy="(\d+)"/g)].map(m => [Number(m[1]) / 9525, Number(m[2]) / 9525] as const)
  assert.ok(first && second)
  assert.ok(first[0] > 500 && first[0] < 620 && Math.abs(first[0] / first[1] - 3) < 0.02, String(first))
  assert.ok(second[1] > 600 && second[1] < 800, String(second))
})

test('past the limit the Word file and the PDF each say that a picture was left out, and stay inside their worker’s limits', async () => {
  const s = await setup()
  const large = await Promise.all([1, 2, 3].map(at => s.add(png(100 + at, 100, Math.floor(PICTURE_LIMITS.bytes / 2) - 10_000))))
  await s.put('doc', { body: [] })
  await s.save(large.map((file, at) => pictureOf(file.id, { id: `pic${at}`, alt: `Picture ${at + 1}` })))
  const heavy = await s.word()
  assert.equal(heavy.media.length, 2)
  assert.match(heavy.text, /Picture left out: this file can’t carry all pictures of the document\. Open the document in Legan to see it\. It shows: Picture 3/)
  const heavyPdf = await s.pdf()
  assert.equal(heavyPdf.pictures.length, 2)
  assert.match(heavyPdf.text, /Picture left out: this file can’t carry all pictures of the document\. Open the document in Legan to see it\. It shows: Picture 3/)

  const small = await s.add(png(10, 10))
  await s.save(Array.from({ length: PICTURE_LIMITS.count + 2 }, (_, at) => pictureOf(small.id, { id: `pic${at}`, alt: '' })))
  const many = await s.word()
  assert.equal(many.text.match(/Picture left out/g)?.length, 2)
  assert.equal(many.xml.match(/<w:drawing>/g)?.length, PICTURE_LIMITS.count)
  const manyPdf = await s.pdf()
  assert.equal(manyPdf.text.match(/Picture left out/g)?.length, 2)
  assert.equal(manyPdf.pictures.length, PICTURE_LIMITS.count)
})

const LIMIT_MS = 1_000
const failing = (error: Error) => () => new Readable({ read() { this.destroy(error) } })
const noSuchFile = () => Object.assign(new Error('no such file'), { code: 'ENOENT' })
const isGone = (error: unknown) => error instanceof Error && 'code' in error && error.code === 'ENOENT'

test('a picture past the limit is not read at all, and one whose file is gone leaves the others as they are', async () => {
  const good = png(10, 10)
  const [large, whole, rest, gone] = [newId('file'), newId('file'), newId('file'), newId('file')]
  let read = 0
  const unread = () => new Readable({ read() { read++ } })
  const stored = new Map<string, { size: number; open: () => Readable }>([
    [large, { size: PICTURE_LIMITS.bytes + 1, open: unread }],
    [whole, { size: good.length, open: () => Readable.from([good]) }],
    [rest, { size: PICTURE_LIMITS.bytes, open: unread }],
    [gone, { size: 10, open: () => new Readable({ read() { this.destroy(noSuchFile()) } }) }],
  ])
  const open: FilesHandle['open'] = async (_account, id) => {
    const file = stored.get(id)
    return file ? { meta: { size: file.size } as FileMeta, stream: file.open() } : null
  }
  const body = [large, whole, rest, gone, whole].map((file, at) => pictureOf(file, { id: String(at) })) as DocumentBody
  const drawn = await createPictures({ open, origins: async () => [], readLimitMs: () => LIMIT_MS, isGone }).draw(newId('acct'), body) as DrawnPicture[]
  assert.deepEqual(drawn.map(({ left, image }) => left ?? image?.bytes.length), ['limit', good.length, 'limit', 'missing', good.length])
  assert.equal(read, 0)
})

test('a picture used at several places is read once and counts once, and each place shows it', async () => {
  const large = png(10, 10, Math.floor(PICTURE_LIMITS.bytes * 0.6))
  const [often, other] = [newId('file'), newId('file')]
  const opened: string[] = []
  const open: FilesHandle['open'] = async (_account, id) => {
    opened.push(id)
    const bytes = id === often ? large : png(20, 10)
    return { meta: { size: bytes.length } as FileMeta, stream: Readable.from([bytes]) }
  }
  const draw = async (used: string[]) => await createPictures({ open, origins: async () => [], readLimitMs: () => LIMIT_MS, isGone }).draw(newId('acct'), used.map((file, at) => pictureOf(file, { id: String(at) })) as DocumentBody) as DrawnPicture[]
  const drawn = await draw([often, other, often, often])
  assert.deepEqual(drawn.map(({ width, image }) => [width, image?.bytes.length]), [[10, large.length], [20, png(20, 10).length], [10, large.length], [10, large.length]])
  assert.deepEqual(opened, [often, other])
  const many = await draw(Array.from({ length: PICTURE_LIMITS.count + 2 }, () => other))
  assert.deepEqual(many.slice(-3).map(({ left }) => left), [undefined, 'limit', 'limit'])
})

const soon = () => new Promise(resolve => setImmediate(resolve))

function stalling(first: Uint8Array) {
  const started = Promise.withResolvers<void>()
  let sent = false
  const stream = new Readable({
    read() {
      if (sent) return started.resolve()
      sent = true
      this.push(first)
    },
  })
  return { stream, started: started.promise }
}

const picturesFrom = (streams: Map<string, () => Readable>) => createPictures({
  open: async (_account, id) => {
    const open = streams.get(id)
    return open ? { meta: { size: 10 } as FileMeta, stream: open() } : null
  },
  origins: async (_account, ids) => ids.map(id => ({ id, name: 'plan.png', source: 'upload', outside: false })),
  readLimitMs: () => LIMIT_MS,
  isGone,
})

test('a file whose pictures stop coming ends and gives its place to the next one, and is whole when it is made again', async t => {
  const s = await setup()
  const picture = await s.add(png(10, 10))
  await s.put('doc', { body: [pictureOf(picture.id)] })
  await s.put('plain', { body: [p('a', 'Only words')] })
  const stalled = Array.from({ length: CONVERT_LIMITS.concurrent }, () => stalling(png(10, 10).subarray(0, 20)))
  const waiting = [...stalled]
  const { open } = s.platform.files
  t.mock.method(s.platform.files, 'open', (key: string) => waiting.shift()?.stream ?? open(key))
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const made = stalled.map(() => s.call('GET', '/documents/doc/export'))
  await Promise.all(stalled.map(({ started }) => started))
  let isNextMade = false
  const next = Promise.resolve(s.call('GET', '/documents/plain/export')).finally(() => (isNextMade = true))
  t.mock.timers.tick(s.files.readLimitMs() - 1)
  await soon()
  assert.deepEqual([stalled.map(({ stream }) => stream.destroyed), isNextMade], [stalled.map(() => false), false])
  t.mock.timers.tick(1)
  for (const response of await Promise.all(made)) {
    assert.equal(response.status, 503)
    assert.match(await response.text(), /file_not_made.*The file could not be made\. Try again\./)
  }
  assert.deepEqual(stalled.map(({ stream }) => stream.destroyed), stalled.map(() => true))
  assert.equal((await next).status, 200)
  t.mock.timers.reset()
  const word = await s.word()
  assert.equal(word.media.length, 1)
  assert.doesNotMatch(word.text, /Picture missing/)
})

test('a download that a person breaks off closes its picture and gives its place to the next one at once', async t => {
  const s = await setup()
  const picture = await s.add(png(10, 10))
  await s.put('doc', { body: [pictureOf(picture.id)] })
  await s.put('plain', { body: [p('a', 'Only words')] })
  const stalled = Array.from({ length: CONVERT_LIMITS.concurrent }, () => ({ ...stalling(png(10, 10).subarray(0, 20)), person: new AbortController() }))
  const waiting = [...stalled]
  const { open } = s.platform.files
  t.mock.method(s.platform.files, 'open', (key: string) => waiting.shift()?.stream ?? open(key))
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const made: ReturnType<typeof s.app.request>[] = []
  for (const { person, started } of stalled) {
    made.push(s.app.request('/api/documents/doc/export', { headers: s.who.headers, signal: person.signal }))
    await started
  }
  const next = s.call('GET', '/documents/plain/export')
  stalled[0]?.person.abort()
  assert.equal((await next).status, 200)
  assert.deepEqual(stalled.map(({ stream }) => stream.destroyed), stalled.map((_, at) => at === 0))
  for (const { person } of stalled) person.abort()
  await Promise.allSettled(made)
  assert.deepEqual(stalled.map(({ stream }) => stream.destroyed), stalled.map(() => true))

  let opened = 0
  const pictures = createPictures({ open: async () => (opened++, null), origins: async () => [], readLimitMs: () => LIMIT_MS, isGone })
  await assert.rejects(pictures.draw(newId('acct'), [pictureOf(picture.id)] as DocumentBody, AbortSignal.abort()), PicturesNotRead)
  assert.equal(opened, 0)
})

test('a file is not made while the file store answers with an error for one of its pictures, and a file that is gone has its line', async t => {
  const s = await setup()
  const [first, second] = [await s.add(png(10, 10)), await s.add(png(20, 10))]
  await s.put('doc', { body: [pictureOf(first.id), pictureOf(second.id, { id: 'two' })] })
  const { open } = s.platform.files
  let error: Error = Object.assign(new Error('S3 GET answered 503 SlowDown'), { code: 'SlowDown' })
  const broken = t.mock.method(s.platform.files, 'open', (key: string) => (key.endsWith(second.id) ? new Readable({ read() { this.destroy(error) } }) : open(key)))
  for (const format of ['', '?format=pdf']) {
    const refused = await s.call('GET', `/documents/doc/export${format}`)
    assert.equal(refused.status, 503)
    assert.match(await refused.text(), /file_not_made.*The file could not be made\. Try again\./)
  }
  error = Object.assign(new Error('S3 GET answered 404 NoSuchKey'), { code: 'NoSuchKey' })
  const gone = await s.word()
  assert.deepEqual([gone.media.length, /Picture missing/.test(gone.text)], [1, true])
  broken.mock.restore()
  const whole = await s.word()
  assert.deepEqual([whole.media.length, /Picture missing/.test(whole.text)], [2, false])
})

test('all pictures of a file share one limit, and a slow one that keeps coming within it is whole', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const image = png(10, 10)
  const slow = () => {
    let at = 0
    return new Readable({
      read() {
        const from = at
        at += Math.ceil(image.length / 3)
        setImmediate(() => {
          if (from > 0) t.mock.timers.tick(LIMIT_MS / 5)
          this.push(from < image.length ? image.subarray(from, at) : null)
        })
      },
    })
  }
  const [one, two] = [newId('file'), newId('file')]
  const pictures = picturesFrom(new Map([[one, slow], [two, slow]]))
  const [whole] = await pictures.draw(newId('acct'), [pictureOf(one)] as DocumentBody) as DrawnPicture[]
  assert.deepEqual(whole?.image?.bytes, new Uint8Array(image))
  await assert.rejects(pictures.draw(newId('acct'), [pictureOf(one), pictureOf(two, { id: 'two' })] as DocumentBody), PicturesNotRead)
})

test('the pictures end at their limit also when the store never opens one, or its stream cannot close yet', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const body = [pictureOf(newId('file'))] as DocumentBody
  const answer = Promise.withResolvers<{ meta: FileMeta; stream: Readable }>()
  const asked = Promise.withResolvers<void>()
  const unopened = createPictures({ open: () => (asked.resolve(), answer.promise), origins: async () => [], readLimitMs: () => LIMIT_MS, isGone }).draw(newId('acct'), body)
  await asked.promise
  t.mock.timers.tick(LIMIT_MS)
  await assert.rejects(unopened, PicturesNotRead)
  const late = new Readable({ read() {} })
  answer.resolve({ meta: { size: 10 } as FileMeta, stream: late })
  await soon()
  assert.equal(late.destroyed, true)

  const [reading, more] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()]
  const held = Readable.from((async function* () {
    yield Buffer.from('first')
    reading.resolve()
    await more.promise
  })(), { objectMode: false })
  const unclosed = createPictures({ open: async () => ({ meta: { size: 10 } as FileMeta, stream: held }), origins: async () => [], readLimitMs: () => LIMIT_MS, isGone }).draw(newId('acct'), body)
  await reading.promise
  t.mock.timers.tick(LIMIT_MS)
  await assert.rejects(unclosed, PicturesNotRead)
  assert.equal(held.destroyed, true)
  more.resolve()
})

test('a save whose new picture stops coming says to try again, changes nothing, and is right the next time', async t => {
  const s = await setup()
  const picture = await s.add(png(320, 200))
  await s.put('doc', { body: [p('a', 'Before')] })
  const { stream, started } = stalling(png(320, 200).subarray(0, 4))
  const { open } = s.platform.files
  const stuck = t.mock.method(s.platform.files, 'open', () => stream)
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const saving = s.save([pictureOf(picture.id)])
  await started
  t.mock.timers.tick(KEPT_PICTURES_MS)
  await soon()
  assert.equal(stream.destroyed, false)
  t.mock.timers.tick(s.files.readLimitMs() - KEPT_PICTURES_MS)
  const refused = await saving
  assert.deepEqual([refused.status, refused.body.error?.message, stream.destroyed], [500, 'Something went wrong on our side. Try again.', true])
  assert.deepEqual((await s.doc()).body, [p('a', 'Before')])
  t.mock.timers.reset()
  stuck.mock.mockImplementation(open)
  assert.equal((await s.save([pictureOf(picture.id)])).status, 200)
  assert.deepEqual((await s.doc()).body, [pictureOf(picture.id, { width: 320, height: 200 })])
})

test('a new picture whose file is gone is refused with what to do, and nothing changes', async t => {
  const s = await setup()
  const picture = await s.add(png(320, 200))
  await s.put('doc', { body: [p('a', 'Before')] })
  t.mock.method(s.platform.files, 'open', failing(noSuchFile()))
  const refused = await s.save([pictureOf(picture.id)])
  assert.deepEqual([refused.status, refused.body.error], [400, { code: 'picture_unread', message: 'A picture in this text can’t be read. Remove it, or add it again from your device.' }])
  assert.deepEqual((await s.doc()).body, [p('a', 'Before')])
})

const UNREADABLE: Record<string, () => Readable> = {
  'an error of the store': failing(new Error('S3 GET answered 503 SlowDown')),
  'no such file': failing(noSuchFile()),
  'another type': () => Readable.from([webp()]),
  'half a head': () => Readable.from([png(9, 9).subarray(0, 20)]),
}

test('an old picture that cannot be read never stops a save or a restore, and is measured once it can be read', async t => {
  const s = await setup()
  const { open } = s.platform.files
  for (const [at, [name, answer]] of Object.entries(UNREADABLE).entries()) {
    const id = `doc-${at}`
    const old = await s.add(png(320, 200), 'channel')
    const stays = pictureOf(old.id, { width: 32, height: 20 })
    await s.put(id, { body: [p('a', 'Before'), stays] })
    const store = t.mock.method(s.platform.files, 'open', (key: string) => (key.endsWith(old.id) ? answer() : open(key)))
    const saved = await s.save([p('a', 'After'), pictureOf(old.id)], id)
    assert.equal(saved.status, 200, name)
    assert.deepEqual(await s.doc(id), { rev: 2, body: [p('a', 'After'), stays], outside: true }, name)
    assert.equal((await s.save([p('a', 'Later')], id)).status, 200, name)
    const restored = await s.call('POST', `/documents/${id}/versions/${saved.body.version.n}/restore`, { requestId: `restore-${id}` })
    assert.equal(restored.status, 200, name)
    assert.deepEqual(await s.doc(id), { rev: 4, body: [p('a', 'After'), stays], outside: true }, name)
    store.mock.restore()
    if (name === 'another type' || name === 'half a head') continue
    assert.equal((await s.save([p('a', 'Again'), stays], id)).status, 200, name)
    assert.deepEqual((await s.doc(id)).body, [p('a', 'Again'), pictureOf(old.id, { width: 320, height: 200 })], name)
  }
})

test('an old picture whose size is no size is saved with the smallest one while it cannot be read', async t => {
  const s = await setup()
  const old = await s.add(png(320, 200))
  await s.put('doc', { body: [pictureOf(old.id, { width: 'wide', height: null })] })
  t.mock.method(s.platform.files, 'open', failing(new Error('S3 GET answered 503 SlowDown')))
  assert.equal((await s.save([pictureOf(old.id, { width: 9, height: 9 })])).status, 200)
  assert.deepEqual((await s.doc()).body, [pictureOf(old.id, { width: 1, height: 1 })])
})

test('a new picture that the store does not send is not saved, also beside an old one, and is saved with its size once it comes', async t => {
  const s = await setup()
  const [old, added] = [await s.add(png(320, 200)), await s.add(png(40, 30))]
  const before = [p('a', 'Before'), pictureOf(old.id, { width: 32, height: 20 })]
  await s.put('doc', { body: before })
  const store = t.mock.method(s.platform.files, 'open', failing(new Error('S3 GET answered 503 SlowDown')))
  const next = [p('a', 'After'), pictureOf(old.id), pictureOf(added.id, { id: 'new' })]
  const refused = await s.save(next)
  assert.deepEqual([refused.status, refused.body.error?.message], [500, 'Something went wrong on our side. Try again.'])
  assert.deepEqual(await s.doc(), { rev: 1, body: before, outside: false })
  store.mock.restore()
  assert.equal((await s.save(next)).status, 200)
  assert.deepEqual((await s.doc()).body, [p('a', 'After'), pictureOf(old.id, { width: 320, height: 200 }), pictureOf(added.id, { id: 'new', width: 40, height: 30 })])
})

test('an old picture that stops coming does not stop a save, and holds it for less time than a new one', async t => {
  const s = await setup()
  const old = await s.add(png(320, 200))
  const stays = pictureOf(old.id, { width: 32, height: 20 })
  await s.put('doc', { body: [p('a', 'Before'), stays] })
  const { stream, started } = stalling(png(320, 200).subarray(0, 4))
  t.mock.method(s.platform.files, 'open', () => stream)
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const saving = s.save([p('a', 'After'), stays])
  await started
  assert.equal(KEPT_PICTURES_MS < s.files.readLimitMs(), true)
  t.mock.timers.tick(KEPT_PICTURES_MS)
  assert.equal((await saving).status, 200)
  assert.deepEqual([(await s.doc()).body, stream.destroyed], [[p('a', 'After'), stays], true])
})

test('text that came in without a check shows nothing of another account and survives any size', async () => {
  const s = await setup()
  s.platform.clock.advance(61_000)
  const stranger = await testSignIn(s.app, s.platform, 'stranger@example.com')
  const theirs = await s.files.put(stranger.accountId, { name: 'theirs.png', body: png(30, 20), source: 'upload' })
  const own = await s.add(png(320, 200))
  const sizes = [0, -4, 10_000_000, 'wide', null, 1.5]
  await s.put('doc', { body: [pictureOf(theirs.id, { id: 'theirs', alt: 'Theirs' }), ...sizes.map((size, at) => pictureOf(own.id, { id: `own${at}`, alt: '', width: size, height: size }))] })
  const word = await s.word()
  assert.match(word.text, /Picture missing\. .* It shows: Theirs/)
  const drawn = [...word.xml.matchAll(/<wp:extent cx="(\d+)" cy="(\d+)"/g)].map(m => [Number(m[1]) / 9525, Number(m[2]) / 9525])
  assert.deepEqual(drawn, sizes.map(() => [320, 200]))
  assert.equal(word.media.length > 0, true)
  const pdf = await s.pdf()
  assert.match(pdf.text, /Picture missing\. .* It shows: Theirs/)
  assert.deepEqual(pdf.pictures.map(({ width, height }) => [width, height]), sizes.map(() => [320, 200]))
  assert.equal((await s.save((await s.doc()).body)).status, 200)
  assert.match((await s.word()).text, /Picture missing\. .* It shows: Theirs/)
  assert.deepEqual((await s.doc()).body.slice(1).map(block => [block['width'], block['height']]), sizes.map(() => [320, 200]))
})

test('a picture that is too large is refused with the limit, and one whose size is not found is refused as unreadable', async () => {
  const s = await setup()
  await s.put('doc', { body: [p('a', 'Before')] })
  const wide = png(1, 1)
  wide.writeUInt32BE(LIMITS.pictureSide + 1, 16)
  const tall = png(1, 1)
  tall.writeUInt32BE(LIMITS.pictureSide + 1, 20)
  const refusals: [Uint8Array, string, string][] = [
    [wide, 'picture_large', 'A picture in this text is too large. It can be up to 100,000 pixels wide and 100,000 pixels tall. Remove it, or add a smaller one.'],
    [tall, 'picture_large', 'A picture in this text is too large. It can be up to 100,000 pixels wide and 100,000 pixels tall. Remove it, or add a smaller one.'],
    [jpegHead(4000, 3000, 4_200_000), 'picture_unread', 'A picture in this text can’t be read. Remove it, or add it again from your device.'],
    [png(9, 9).subarray(0, 20), 'picture_unread', 'A picture in this text can’t be read. Remove it, or add it again from your device.'],
    [webp(), 'picture_type', 'A picture in this text is not a PNG, JPEG or GIF. Remove it, or add it again as one of these.'],
  ]
  for (const [bytes, code, message] of refusals) {
    const refused = await s.save([pictureOf((await s.add(bytes)).id)])
    assert.deepEqual([refused.status, refused.body.error], [400, { code, message }])
  }
  assert.deepEqual((await s.doc()).body, [p('a', 'Before')])
})

test('a picture follows the rule of its document: made from a private issue, it stays closed after a save, a move, a restore and a copy, and no shared file shows it', async () => {
  const s = await setup()
  const issue = async (importedPrivate: boolean) => {
    const res = await s.call('POST', '/sync/mutations', { mutations: [{ mutationId: `issue-${importedPrivate}`, collection: 'issues', id: 'SHUT-1', op: 'put', data: { title: 'Pay', importedPrivate } }] })
    assert.equal(((await res.json()) as { results: MutationResult[] }).results[0]?.status, 'applied')
  }
  const closed = async (...ids: string[]) => [...(await s.records.closedDocuments(s.who.accountId, ids)).keys()]
  await issue(true)
  const file = await s.add(png(40, 30))
  const theirs = await s.add(png(50, 30), 'channel')
  await s.put('doc', { body: [], issue: 'SHUT-1' })
  const { body: { version } } = await s.save([pictureOf(theirs.id)])
  await s.save([p('a', 'No picture'), pictureOf(file.id)])
  const moved = await s.call('POST', '/sync/mutations', { mutations: [{ mutationId: 'move', collection: 'documents', id: 'doc', op: 'patch', data: { issue: null } }] })
  assert.equal(((await moved.json()) as { results: MutationResult[] }).results[0]?.status, 'applied')
  assert.equal((await s.restore(version.n)).status, 200)
  assert.equal((await s.doc()).body[0]?.['file'], theirs.id)
  await s.put('copy', { body: (await s.doc()).body, copiedFor: ['SHUT-1'] })
  await s.save([pictureOf(file.id), pictureOf(theirs.id, { id: 'two' })], 'copy')
  await s.put('open', { title: 'Open', body: [] })
  await s.save([pictureOf(file.id, { alt: 'Its own' }), { type: 'doc', id: 'one', ref: 'doc' }, { type: 'doc', id: 'two', ref: 'copy' }], 'open')

  assert.deepEqual(await closed('doc', 'copy', 'open'), ['doc', 'copy'])
  for (const shared of [await s.word('open'), await s.pdf('open')]) {
    assert.match(shared.text, /Its own[\s\S]*A private document in Legan[\s\S]*A private document in Legan/)
    assert.doesNotMatch(shared.text, /The new kitchen|Pay/)
  }
  assert.equal((await s.pdf('open')).pictures.length, 1)
  await issue(false)
  assert.deepEqual(await closed('doc', 'copy', 'open'), [])
})
