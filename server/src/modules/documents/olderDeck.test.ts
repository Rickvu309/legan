import assert from 'node:assert/strict'
import { test } from 'node:test'
import JSZip from 'jszip'
import { testSignIn } from '../identity/index.ts'
import { DeckEngineError, type DecksHandle } from '../decks/index.ts'
import { createExporter, designOf } from './exporting.ts'
import { createStore } from './store.ts'
import { edit, s, setup, slidesOf, twoSlides } from './testing/deckRuns.ts'

const blank = { body: '', notes: '', source: '' }
const SLIDES = [
  { ...blank, id: 'one', layout: 'title', title: 'Kế hoạch cũ', body: 'Tháng 7' },
  { ...blank, id: 'two', layout: 'action', title: 'Mở cửa', body: 'Dòng một\nDòng hai', source: 'Sổ tay', notes: 'Nói chậm' },
  { ...blank, id: 'three', layout: 'chart', title: 'Lãi', chart: { label: 'Lãi', unit: 'đ', series: [{ label: 'Quý 1', value: 4 }, { label: 'Quý 2', value: 7 }] } },
  { ...blank, id: 'four', layout: 'table', title: 'Giá', table: { columns: ['Mục', 'Giá'], rows: [['Bánh', '12']] } },
]
const MANY = Array.from({ length: 51 }, (_, at) => ({ ...blank, id: `s${at}`, layout: 'action', title: `Trang ${at + 1}` }))

const { accountId } = s.browser
const newer = await s.records.get(accountId, 'documents', await twoSlides('ses-newer')).then(record => record?.data?.['design'])

async function older(id: string, slides: readonly object[], { designed = true, at = s } = {}) {
  const owner = at.browser.accountId
  const write = async (change: object) => assert.deepEqual((await at.records.mutate(owner, 'browser', [{ mutationId: `${id}-${JSON.stringify(change).length}`, collection: 'documents', id, ...change }] as never)).map(({ status }) => status), ['applied'])
  const rev = async () => (await at.records.get(owner, 'documents', id))?.rev
  await write({ op: 'put', data: { kind: 'deck', title: 'Cũ', slides } })
  await at.post(`/api/documents/${id}/save`, { requestId: `save-${id}`, baseRev: await rev(), slides, newVersion: true })
  if (designed) await write({ op: 'patch', baseRev: await rev(), data: { design: newer } })
}

const stored = async (id: string) => JSON.stringify([
  await s.records.get(accountId, 'documents', id),
  (await s.platform.db.query('select * from documents_versions where account_id = $1 and document_id = $2 order by n', [accountId, id])).rows,
])
const wordsOf = async (bytes: Uint8Array) => {
  const zip = await JSZip.loadAsync(bytes)
  const parts = await Promise.all(Object.keys(zip.files).filter(path => /^ppt\/(slides|notesSlides|charts)\/[^/]+\.xml$/.test(path)).map(path => zip.file(path)!.async('string')))
  return { slides: Object.keys(zip.files).filter(path => /^ppt\/slides\/[^/]+\.xml$/.test(path)).length, words: parts.join('') }
}

test('an old version behind a newer design is painted and downloaded with its own slides, and reading it stores nothing', async () => {
  await older('old-read', SLIDES)
  const before = await stored('old-read')
  const painted = await s.painted('/api/documents/old-read/versions/1/slides')
  assert.deepEqual([painted.rev, ...painted.slides.map(({ title }) => title)], [1, ...SLIDES.map(({ title }) => title)])
  assert.ok(painted.slides.every(slide => !('texts' in slide) && !('charts' in slide)))
  assert.match(painted.slides[1]?.html ?? '', /Dòng hai/)

  const file = await s.documents.exportFor(accountId, 'old-read', 1)
  assert.equal(file?.fileName, 'Cũ.pptx')
  const { slides, words } = await wordsOf(file.bytes)
  assert.equal(slides, SLIDES.length)
  for (const said of ['Kế hoạch cũ', 'Sổ tay', 'Nói chậm', 'Quý 2', 'Bánh', 'Calibri']) assert.ok(words.includes(said), said)
  const pdf = await s.documents.exportFor(accountId, 'old-read', 1, undefined, 'pdf')
  assert.equal(Buffer.from(pdf!.bytes).subarray(0, 5).toString(), '%PDF-')
  await s.get('/api/documents/old-read/versions')
  assert.equal(await stored('old-read'), before)
})

test('the newer design still opens, downloads and is edited as before', async () => {
  await older('old-newer', SLIDES)
  assert.equal((await wordsOf((await s.documents.exportFor(accountId, 'old-newer'))!.bytes)).words.includes('Nine'), true)
  const title = (await slidesOf('old-newer')).slides[0]?.texts?.find(text => text.title)
  assert.ok(title)
  assert.equal((await edit('old-newer', { kind: 'text', node: title.node, was: title.text, text: 'Ten' })).body.status, 'saved')
  assert.equal((await s.painted('/api/documents/old-newer/versions/1/slides')).slides[0]?.title, 'Kế hoạch cũ')
})

test('an old version that cannot become a design stays readable and downloads the old way', async () => {
  await older('old-many', MANY)
  const before = await stored('old-many')
  assert.equal((await s.get('/api/documents/old-many/versions/1/slides')).status, 404)
  const { version } = (await (await s.get('/api/documents/old-many/versions/1')).json()) as { version: { slides: object[] } }
  assert.equal(version.slides.length, MANY.length)
  assert.equal((await wordsOf((await s.documents.exportFor(accountId, 'old-many', 1))!.bytes)).slides, MANY.length)
  assert.equal(await s.documents.exportFor(accountId, 'old-many', 1, undefined, 'pdf'), null)
  assert.equal(await stored('old-many'), before)
})

const LONG = [{ ...blank, id: 'a', layout: 'action', title: 'Dài', body: 'Dòng rất dài '.repeat(2_000) }]

for (const [title, reason, slides, limits] of [
  ['a long old version stays readable', 'too_large', LONG, {}],
  ['an old version stays readable from its stored slides', 'timeout', SLIDES, { readMs: 1 }],
] as const) test(title, async () => {
  const at = 'readMs' in limits ? await setup(limits as { working?: number }) : s
  const id = `old-${reason}`
  try {
    await older(id, slides, { at })
    assert.equal((await at.get(`/api/documents/${id}/versions/1/slides`)).status, 404)
    assert.equal(((await (await at.get(`/api/documents/${id}/versions/1`)).json()) as { version: { slides: object[] } }).version.slides.length, slides.length)
    assert.equal((await wordsOf((await at.documents.exportFor(at.browser.accountId, id, 1))!.bytes)).slides, slides.length)
    const pdf = at.documents.exportFor(at.browser.accountId, id, 1, undefined, 'pdf')
    await (reason === 'timeout' ? assert.rejects(pdf, { status: 503, code: 'file_not_made' }) : pdf.then(file => assert.equal(file, null)))
    assert.ok(at.platform.logs.some(log => log['event'] === 'decks.stays_old' && log['reason'] === reason))
  } finally {
    if (at !== s) await at.close()
  }
})

test('another account reads no old version', async () => {
  await older('old-shut', SLIDES)
  const other = await testSignIn(s.app, s.platform, 'other@example.com')
  assert.equal((await s.app.request('/api/documents/old-shut/versions/1/slides', { headers: other.headers })).status, 404)
  assert.equal(await s.documents.exportFor(other.accountId, 'old-shut', 1), null)
})

const conversions = () => s.platform.logs.filter(log => log['event'] === 'decks.old_read').length

test('every reader of an old version gets the same slides', async () => {
  await older('old-both', SLIDES)
  const path = '/api/documents/old-both/versions/1/slides'
  const before = conversions()
  const [one, other] = await Promise.all([s.painted(path), s.painted(path)])
  assert.deepEqual(one, other)
  await s.painted(path)
  await s.documents.exportFor(accountId, 'old-both', 1)
  assert.equal(conversions() - before, 1)
})

test('a deck that is still old keeps its slides, its editing and its old download', async () => {
  await older('old-still', SLIDES, { designed: false })
  assert.equal((await s.get('/api/documents/old-still/slides')).status, 404)
  assert.equal((await s.get('/api/documents/old-still/export?format=pdf')).status, 404)
  const { rev } = (await s.records.get(accountId, 'documents', 'old-still'))!
  const { status } = await s.post<{ status: string }>('/api/documents/old-still/save', { requestId: 'still-2', baseRev: rev, slides: SLIDES.slice(0, 2) })
  assert.equal(status, 'saved')
  assert.equal((await wordsOf(new Uint8Array(await (await s.get('/api/documents/old-still/export')).arrayBuffer()))).slides, 2)
})

const noPlace = () => Promise.reject(new DeckEngineError('no_slot'))

test('the PDF of an old version can be asked for again, and its PowerPoint is always there', async () => {
  const design = { format: 'airdesign-1', fold: null }
  const kept = { document: 'old-busy', n: 1, at: '2027-01-01T00:00:00.000Z', title: 'Cũ', kind: 'deck', slides: SLIDES }
  const store = {
    read: async () => ({ id: 'old-busy', title: 'Mới', kind: 'deck', outside: false, data: {}, content: { design } }),
    outside: async () => false,
    versions: { one: async () => kept, origin: async () => ({ run: null, outside: false, rev: 1 }) },
  }
  for (const busy of [{ fromSlides: async () => design, file: noPlace }, { fromSlides: noPlace }]) {
    const exportFor = createExporter(store as never, {} as never, {} as never, busy as unknown as DecksHandle, s.platform.clock, s.platform.db, { warn: () => {} })
    await assert.rejects(exportFor({ workspace: accountId, person: accountId }, 'old-busy', { version: 1, format: 'pdf' }), { status: 503, code: 'files_busy' })
    assert.equal((await wordsOf((await exportFor({ workspace: accountId, person: accountId }, 'old-busy', { version: 1 }))!.bytes)).slides, SLIDES.length)
  }
})

const titles = async (id: string) => (await slidesOf(id)).slides.map(({ title }) => title)
const designs = async (id: string) => (await s.platform.db.query<{ n: number; design: string }>("select n, content->>'design' as design from documents_versions where account_id = $1 and document_id = $2 and content ? 'design' order by n", [accountId, id])).rows
const restore = (id: string, n: number, requestId = `restore-${id}-${n}`) => s.post<{ status: string; rev: number; version: { n: number; reason: string; restoredFrom: number } }>(`/api/documents/${id}/versions/${n}/restore`, { requestId })
const oneDesign = async () => (await s.platform.db.query<{ design: string }>('select $1::jsonb::text as design', [JSON.stringify(newer)])).rows[0]!.design

test('restoring an old version shows its slides, and the newer design stays in the history as it was', async () => {
  await older('old-back', SLIDES)
  await s.records.mutate(accountId, 'browser', [{ mutationId: 'rename-old-back', collection: 'documents', id: 'old-back', op: 'patch', data: { title: 'Mới' } }])
  assert.deepEqual(await titles('old-back'), ['Nine', '2'])
  const said = await restore('old-back', 1)
  assert.deepEqual([said.status, said.version.n, said.version.reason, said.version.restoredFrom], ['restored', 3, 'restore', 1])
  assert.deepEqual(await titles('old-back'), SLIDES.map(({ title }) => title))
  assert.equal((await s.records.get(accountId, 'documents', 'old-back'))?.data?.['title'], 'Cũ')
  assert.match((await wordsOf((await s.documents.exportFor(accountId, 'old-back'))!.bytes)).words, /Quý 2/)
  const [before, now] = await designs('old-back')
  assert.deepEqual([before!.n, before!.design, now!.n], [2, await oneDesign(), 3])

  const after = await stored('old-back')
  assert.deepEqual(await restore('old-back', 1), said)
  assert.equal(await stored('old-back'), after)

  const title = (await slidesOf('old-back')).slides[0]?.texts?.find(text => text.title)
  assert.equal((await edit('old-back', { kind: 'text', node: title!.node, was: title!.text, text: 'Mới' })).body.status, 'saved')
  await restore('old-back', 2)
  assert.deepEqual(await titles('old-back'), ['Nine', '2'])
  assert.equal((await s.records.get(accountId, 'documents', 'old-back'))?.data?.['title'], 'Mới')
})

test('slides that cannot be kept whole are restored as they are stored, and the newer design can be restored again', async () => {
  await older('old-back-many', MANY)
  assert.equal((await restore('old-back-many', 1)).status, 'restored')
  const { data } = (await s.records.get(accountId, 'documents', 'old-back-many'))!
  assert.deepEqual(['design' in data!, (data!['slides'] as object[]).length], [false, MANY.length])
  assert.equal((await wordsOf((await s.documents.exportFor(accountId, 'old-back-many'))!.bytes)).slides, MANY.length)
  assert.deepEqual(await designs('old-back-many'), [{ n: 2, design: await oneDesign() }])
  await restore('old-back-many', 2)
  assert.deepEqual(await titles('old-back-many'), ['Nine', '2'])
})

test('a table with a cell taller than a slide keeps every word of its version and its notes, as they are stored', async () => {
  const tall = [{ ...blank, id: 'tall', layout: 'table', title: 'Giá', notes: 'Nói về giá', table: { columns: ['Mục', 'Ghi chú'], rows: [['Bánh', 'Giao mỗi sáng. '.repeat(300).trim()], ['Trà', '- 35']] } }]
  await older('old-tall', tall)
  const before = await stored('old-tall')
  const told = s.platform.logs.length
  assert.equal((await s.get('/api/documents/old-tall/versions/1/slides')).status, 404)
  assert.match((await wordsOf((await s.documents.exportFor(accountId, 'old-tall', 1))!.bytes)).words, /Nói về giá/)
  assert.equal(await stored('old-tall'), before)
  assert.ok(s.platform.logs.slice(told).some(log => log['event'] === 'decks.stays_old' && log['reason'] === 'not_whole'))
  const { version } = (await (await s.get('/api/documents/old-tall/versions/1')).json()) as { version: { slides: object[] } }
  assert.equal((await restore('old-tall', 1)).status, 'restored')
  const { data } = (await s.records.get(accountId, 'documents', 'old-tall'))!
  assert.deepEqual([data!['slides'], 'design' in data!], [version.slides, false])
  for (const said of ['Nói về giá', 'Giao mỗi sáng. Giao mỗi sáng.', '- 35']) assert.ok(JSON.stringify(data!['slides']).includes(said), said)
  assert.deepEqual(await designs('old-tall'), [{ n: 2, design: await oneDesign() }])
})

test('restoring a version of a deck that is still old keeps it old', async () => {
  await older('old-back-still', SLIDES, { designed: false })
  const { rev } = (await s.records.get(accountId, 'documents', 'old-back-still'))!
  await s.post('/api/documents/old-back-still/save', { requestId: 'still-two', baseRev: rev, slides: SLIDES.slice(0, 2), newVersion: true })
  await restore('old-back-still', 1)
  const { data } = (await s.records.get(accountId, 'documents', 'old-back-still'))!
  assert.deepEqual([(data!['slides'] as object[]).length, 'design' in data!], [SLIDES.length, false])
})

const heldStore = (answer: () => Promise<unknown>) => {
  const [started, released] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()]
  const held = { fromSlides: async () => { started.resolve(); await released.promise; return answer() } } as unknown as DecksHandle
  const pictures = { settle: async (_account: unknown, content: unknown) => ({ content, outside: false }), outside: async () => false }
  return { started, released, store: createStore(s.platform, s.records, async () => false, async () => [], pictures as never, s.files, (account, version) => designOf(held, account, version)) }
}

for (const [id, what, answer] of [
  ['old-held', 'a design', async () => newer],
  ['old-held-null', 'no design', async () => null],
  ['old-held-lost', 'an error', () => Promise.reject(new DeckEngineError('stopped'))],
] as const) test(`a deck edited while its old version is read is not restored over, when the engine answers with ${what}`, async () => {
  await older(id, SLIDES)
  const { store, started, released } = heldStore(answer)
  const restoring = store.restore({ workspace: accountId, person: accountId }, id, 1, `held-1-${id}`)
  const refused = assert.rejects(restoring, { status: 409, code: 'document_changed' })
  await started.promise
  const title = (await slidesOf(id)).slides[0]?.texts?.find(text => text.title)
  assert.equal((await edit(id, { kind: 'text', node: title!.node, was: title!.text, text: 'Ten' })).body.status, 'saved')
  const after = await stored(id)
  released.resolve()
  await refused
  assert.equal(await stored(id), after)
  assert.deepEqual(await titles(id), ['Ten', '2'])
  assert.equal((await store.restore({ workspace: accountId, person: accountId }, id, 1, `held-2-${id}`)).status, 'restored')
  assert.equal((await designs(id)).filter(({ design }) => design.includes('Ten')).length, 1)
})

test('a deck that nobody edits while its old version is read is restored', async () => {
  await older('old-held-still', SLIDES)
  const { store, started, released } = heldStore(async () => null)
  const restoring = store.restore({ workspace: accountId, person: accountId }, 'old-held-still', 1, 'held-still')
  await started.promise
  released.resolve()
  assert.equal((await restoring).status, 'restored')
})

test('a deck opened through the slide tools carries its web mark into the work', async () => {
  const doc = await twoSlides('ses-web-source')
  const run = await s.start('Change it', { sessionId: 'ses-web-copy', documentId: doc })
  await s.platform.db.query('update documents_versions set used_web = true where document_id = $1', [doc])
  const spec = await s.claim()
  assert.ok(spec.tools)
  await s.platform.db.query('update documents_versions set used_web = false where document_id = $1', [doc])
  await s.report(spec, { type: 'done', text: 'Done.', usedWeb: false })
  assert.equal((await s.runs.usedWeb(accountId, [run.id])).get(run.id), true)
})
