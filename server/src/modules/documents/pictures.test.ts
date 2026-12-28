import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import JSZip from 'jszip'
import type { Module } from '../../platform/index.ts'
import { NO_MIGRATIONS, testApp } from '../../platform/testing/index.ts'
import { decks } from '../decks/index.ts'
import { files, type FileRef, type FilesHandle } from '../files/index.ts'
import { identity, testSignIn, type TestSignIn } from '../identity/index.ts'
import { machines } from '../machines/index.ts'
import { runs } from '../runs/index.ts'
import { workspace, type MutationResult, type WorkspaceHandle } from '../workspace/index.ts'
import { pdfPictures, readPdf } from './fixtures.testkit.ts'
import { documents, type DocumentsHandle } from './index.ts'
import { LIMITS, PICTURE_LIMITS } from './limits.ts'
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
  assert.match(heavy.text, /Picture left out\. .* It shows: Picture 3/)
  const heavyPdf = await s.pdf()
  assert.equal(heavyPdf.pictures.length, 2)
  assert.match(heavyPdf.text, /Picture left out\. .* It shows: Picture 3/)

  const small = await s.add(png(10, 10))
  await s.save(Array.from({ length: PICTURE_LIMITS.count + 2 }, (_, at) => pictureOf(small.id, { id: `pic${at}`, alt: '' })))
  const many = await s.word()
  assert.equal(many.text.match(/Picture left out/g)?.length, 2)
  assert.equal(many.xml.match(/<w:drawing>/g)?.length, PICTURE_LIMITS.count)
  const manyPdf = await s.pdf()
  assert.equal(manyPdf.text.match(/Picture left out/g)?.length, 2)
  assert.equal(manyPdf.pictures.length, PICTURE_LIMITS.count)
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
