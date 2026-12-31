import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { ToolRefused } from '../../platform/index.ts'
import { testSignIn } from '../identity/index.ts'
import { EDITOR, EVERY_BLOCK, LETTER, MEMO, para, REPORT, STEPS } from './fixtures.testkit.ts'
import { markdownOf } from './markdownText.ts'
import type { Block, DocumentBody } from './model.ts'
import { createJudging, judgeOf } from './outside.ts'
import { png } from './pictures.testkit.ts'
import { setup } from './testing/documents.ts'
import { createVersions, type VersionSummary } from './versions.ts'

const AGENT = { id: 'grant-1', name: 'Codex' }
const CHART: Block = { id: 'chart', type: 'table', chartKind: 'column', rows: [['', 'Doanh thu'], ['Quý 1', '12'], ['Quý 2', '15.5']] }
const NOTED: Block = { id: 'noted', type: 'p', text: 'Màu đỏ và chữ to', html: 'Màu <span style="color:red">đỏ</span> và chữ to' }
const LINKS: DocumentBody = [para('one', 'Mở đầu'), { id: 'shut', type: 'issue', ref: 'SHUT-1' }, para('two', 'Ở giữa'), { id: 'open', type: 'doc', ref: 'doc-open' }, { id: 'md1', type: 'doc', ref: 'doc-shut' }]

const isOpen = (ref: string) => !/shut/i.test(ref)
const said = ({ n, by, agent, reason, kept, title }: VersionSummary) => [n, by, agent, reason, kept, title]

type Asked = { title?: string; text?: string; edits?: { find: string; replace: string }[] }

async function own() {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const reader = { workspace: browser.accountId, person: browser.accountId }
  const { db } = s.platform
  const { forAgents } = s.documents
  const make = async (id: string, body: DocumentBody) => {
    await s.newDocument(browser, id, { title: 'Bản nháp', body })
    return (await s.doc(browser.accountId, id)).rev
  }
  const open = async (id: string, revision: number, may: (ref: string) => boolean = () => true) =>
    db.tx(tx => forAgents.open(tx, reader, id, revision, async links => links.filter(({ ref }) => may(ref))))
  const readOf = async ({ shown }: Awaited<ReturnType<typeof open>>) => (await markdownOf(browser.accountId, [shown])).join('')
  const put = async (seen: Awaited<ReturnType<typeof open>>, asked: Asked, agent = AGENT) => {
    const draft = await forAgents.draft(reader, seen, asked)
    return db.tx(async tx => {
      await forAgents.hold(tx, reader, seen.doc.id)
      return forAgents.change(tx, reader, agent, seen, draft)
    })
  }
  const bodyOf = async (id: string) => (await s.doc(browser.accountId, id)).data['body']
  return { ...s, browser, reader, make, open, readOf, put, bodyOf }
}

const refused = (work: Promise<unknown>, words: RegExp) => assert.rejects(work, (error: unknown) => {
  assert.ok(error instanceof ToolRefused, String(error))
  assert.match(error.message, words)
  return true
})

test('reading a document and saving what was read changes nothing in it, for every kind of block', async () => {
  const s = await own()
  const { id: file } = await s.files.put(s.browser.accountId, { name: 'kho.png', source: 'upload', uploader: s.browser.accountId, body: png(40, 30) })
  const pictures: DocumentBody = [para('a', 'Trước'), { id: 'p1', type: 'picture', file, alt: 'Kho [mới], *nhìn* từ cửa', width: 40, height: 30 }, para('b', ''), { id: 'p2', type: 'picture', file, alt: 'Kho [mới], *nhìn* từ cửa', width: 40, height: 30 }]
  const loose = para('nfd', 'Tiếng Việt có dấu'.normalize('NFD'))
  const bodies: Record<string, DocumentBody> = {
    editor: EDITOR, every: EVERY_BLOCK, steps: STEPS, letter: LETTER.body, memo: MEMO.body, report: REPORT.body, pictures, links: LINKS,
    chart: [para('x', 'Doanh thu'), CHART], noted: [NOTED, loose],
    empty: [],
    started: [{ id: 's1', type: 'ol', start: 4, text: 'Bốn' }, { id: 's2', type: 'ol', start: 9, text: 'Năm' }, { id: 's3', type: 'code', text: '' }, { id: 's4', type: 'h', text: '' }],
    twins: [para('t1', 'Như nhau'), para('t2', 'Như nhau'), { id: 't3', type: 'li', text: 'Như nhau', by: 'legan' }],
  }
  for (const [id, body] of Object.entries(bodies)) {
    const rev = await s.make(id, body)
    const seen = await s.open(id, rev, isOpen)
    const text = await s.readOf(seen)
    assert.doesNotMatch(text, /shut/i)
    assert.deepEqual(await s.put(seen, { text }), { change: 'unchanged', before: rev, after: rev, version: null }, id)
    assert.deepEqual(await s.doc(s.browser.accountId, id).then(({ data, rev: now }) => [now, data['body'], data['outside']]), [rev, body, undefined], id)
    assert.deepEqual(await s.versions(s.browser, id), [], id)
    const more = await s.put(seen, { text: `${text}\nThêm một dòng.` })
    assert.equal(more.change, 'changed')
    const next = await s.bodyOf(id) as DocumentBody
    assert.deepEqual(next.filter(block => body.some(one => one.id === block.id && one.type === block.type)), body, id)
    assert.deepEqual(next.filter(block => !body.some(one => one.id === block.id)).map(block => 'text' in block && block.text), ['Thêm một dòng.'], id)
  }
})

test('an exact find and replace changes one block, and the others keep their id and every field', async () => {
  const s = await own()
  const seen = await s.open('doc', await s.make('doc', EDITOR))
  await s.put(seen, { edits: [{ find: 'tăng 18%', replace: 'tăng **20%**' }, { find: 'tăng **20%**.', replace: 'tăng **21%**.' }] })
  const next = await s.bodyOf('doc') as DocumentBody
  assert.deepEqual(next.filter(({ id }) => id !== 'md1'), EDITOR.filter(({ id }) => id !== 'b4'))
  assert.deepEqual(next[3], { id: 'md1', type: 'p', text: 'Doanh thu đạt 1.250 tỷ đồng, tăng 21%.', html: 'Doanh thu đạt 1.250 tỷ đồng, tăng <b>21%</b>.' })
  const again = await s.open('doc', (await s.doc(s.browser.accountId, 'doc')).rev)
  await refused(s.put(again, { edits: [{ find: 'tăng 18%', replace: 'x' }] }), /^“tăng 18%” is not in the text, so nothing was saved/)
  await refused(s.put(again, { edits: [{ find: 'Bước', replace: 'x' }] }), /^“Bước” occurs more than once, so nothing was saved/)
  assert.deepEqual(await s.bodyOf('doc'), next)
})

test('a list can begin at another number, and that alone is a change', async () => {
  const s = await own()
  const rev = await s.make('doc', [{ id: 'a', type: 'ol', start: 3, text: 'Ba' }, { id: 'b', type: 'ol', text: 'Bốn' }])
  await s.put(await s.open('doc', rev), { edits: [{ find: '3. Ba', replace: '7. Ba' }] })
  assert.deepEqual(await s.bodyOf('doc'), [{ id: 'a', type: 'ol', start: 7, text: 'Ba' }, { id: 'b', type: 'ol', text: 'Bốn' }])
})

test('a chart is read and changed as a chart', async () => {
  const s = await own()
  const seen = await s.open('doc', await s.make('doc', [para('x', 'Doanh thu'), CHART]))
  await s.put(seen, { edits: [{ find: '15.5', replace: '18' }] })
  assert.deepEqual((await s.bodyOf('doc') as DocumentBody)[1], { ...CHART, id: 'md1', rows: [['', 'Doanh thu'], ['Quý 1', '12'], ['Quý 2', '18']] })
})

test('what Markdown can’t hold stays while other text changes, a change that would lose it is refused, and taking the part out is allowed', async () => {
  const s = await own()
  const table: Block = { id: 'cells', type: 'table', rows: [['Việc'], ['Gọi khách']], cellHtml: [[null], ['<span style="color:red">Gọi</span> khách']] }
  const rev = await s.make('doc', [para('one', 'Đầu'), NOTED, para('two', 'Cuối'), table])
  const seen = await s.open('doc', rev)
  await refused(s.put(seen, { edits: [{ find: 'chữ to', replace: 'chữ nhỏ' }] }), /^“Màu đỏ và chữ to” has formatting that Markdown can’t hold.* nothing was saved/)
  await refused(s.put(seen, { edits: [{ find: 'Gọi khách', replace: 'Gọi lại' }] }), /^“\| Việc \| \| --- \| \| Gọi khách \|” has formatting/)
  await refused(s.put(seen, { edits: [{ find: 'Màu đỏ và chữ to\n\n', replace: '' }, { find: 'Cuối', replace: 'Cuối\n\nMàu đỏ và chữ nhỏ' }] }), /^“Màu đỏ và chữ to” has formatting/)
  await refused(s.put(seen, { text: 'Viết lại từ đầu.' }), /has formatting/)
  await s.put(seen, { edits: [{ find: 'Cuối', replace: 'Hết' }] })
  assert.deepEqual((await s.bodyOf('doc') as DocumentBody).map(block => (block.id === 'md1' ? 'new' : block)), [para('one', 'Đầu'), NOTED, 'new', table])
  const now = await s.open('doc', (await s.doc(s.browser.accountId, 'doc')).rev)
  await s.put(now, { edits: [{ find: 'Màu đỏ và chữ to\n\n', replace: '' }] })
  assert.deepEqual((await s.bodyOf('doc') as DocumentBody).map(({ id }) => id), ['one', 'md1', 'cells'])
})

test('text with formatting that Markdown can’t hold is replaced in the two saves that the refusal asks for', async () => {
  const s = await own()
  const seen = await s.open('doc', await s.make('doc', [para('one', 'Đầu'), NOTED, para('two', 'Cuối')]))
  await refused(s.put(seen, { edits: [{ find: 'Màu đỏ và chữ to', replace: 'Màu xanh' }] }), /^“Màu đỏ và chữ to” .* To replace it, first save the text without that part and with nothing new, then add your new words in a second save\.$/)
  const without = await s.put(seen, { edits: [{ find: 'Màu đỏ và chữ to\n\n', replace: '' }] })
  assert.deepEqual(await s.bodyOf('doc'), [para('one', 'Đầu'), para('two', 'Cuối')])
  await s.put(await s.open('doc', without.after), { edits: [{ find: 'Cuối', replace: 'Màu xanh\n\nCuối' }] })
  assert.deepEqual(await s.bodyOf('doc'), [para('one', 'Đầu'), para('md1', 'Màu xanh'), para('two', 'Cuối')])
})

test('a document from which an agent takes everything keeps one empty line for the person to write in', async () => {
  const s = await own()
  await s.put(await s.open('doc', await s.make('doc', [para('one', 'Một')])), { text: '' })
  assert.deepEqual(await s.bodyOf('doc'), [para('md1', '')])
})

test('a document that Legan can’t read as text is left to a person', async () => {
  const s = await own()
  const strange = [para('one', 'Một'), { ...para('two', 'Hai'), begin: 2 }] as DocumentBody
  const seen = await s.open('doc', await s.make('doc', [para('one', 'Một')]))
  await refused(s.documents.forAgents.draft(s.reader, { ...seen, body: strange, shown: strange }, { edits: [{ find: 'Một', replace: 'Ba' }] }), /^This document holds something Legan can’t read as text, so an agent can’t change it\./)
})

test('the words of the Factory come back as they are stored, and it may rewrite text with a colour', async () => {
  const s = await own()
  const place = s.browser.accountId
  const body: DocumentBody = [{ ...NOTED, id: 'r1' }, para('p1', 'Màu đỏ và chữ to'), para('lines', 'Mục:\n   thụt vào'), { id: 'l1', type: 'doc', ref: 'plan' }, para('p2', 'Cuối')]
  const text = (await s.documents.markdown(place, [body])).join('')
  const next = async (words: string) => { const read = await s.documents.blocks(place, words, body); assert.ok(read.ok); return read.body }
  assert.deepEqual(await next(text), body)
  assert.deepEqual(await next(text.replace('Cuối', 'Hết')), body.with(4, para('md1', 'Hết')))
  assert.deepEqual(await next(text.replace('Màu đỏ và chữ to', 'Màu xanh')), body.with(0, para('md1', 'Màu xanh')))
})

test('a link that this connection can’t open is not told, and stays in the document whatever the agent writes', async () => {
  const s = await own()
  const seen = await s.open('doc', await s.make('doc', LINKS), isOpen)
  assert.doesNotMatch(await s.readOf(seen), /shut/i)
  await s.put(seen, { edits: [{ find: 'Ở giữa', replace: 'Phần giữa' }] })
  const next = await s.bodyOf('doc') as DocumentBody
  assert.deepEqual(next.map(({ id }) => id), ['one', 'shut', 'md2', 'open', 'md1'])
  await s.put(await s.open('doc', (await s.doc(s.browser.accountId, 'doc')).rev, isOpen), { text: 'Viết lại hết.' })
  assert.deepEqual((await s.bodyOf('doc') as DocumentBody).filter(({ type }) => type !== 'p').map(({ id }) => id), ['shut', 'md1'])
})

test('a link to a record that the document did not hold is told, so that it can be asked about, also when it stands there unseen', async () => {
  const s = await own()
  const seen = await s.open('doc', await s.make('doc', LINKS), isOpen)
  const draft = await s.documents.forAgents.draft(s.reader, seen, { text: `${await s.readOf(seen)}\n[x](legan:issue/SHUT-1)\n\n[y](legan:doc/doc-new)\n\nSee [z](legan:issue/Z-1) here.` })
  assert.deepEqual(draft.links, { issues: ['SHUT-1'], documents: ['doc-new'] })
  assert.deepEqual(draft.body.at(-1), { id: 'md3', type: 'p', text: 'See z here.' })
})

test('each save is a version of the agent for the person, which can be read, compared and restored', async () => {
  const s = await own()
  const rev = await s.make('doc', [para('one', 'Của người')])
  await s.put(await s.open('doc', rev), { text: 'Của máy', title: 'Tên mới' })
  await s.put(await s.open('doc', rev + 1), { text: 'Của máy, lần hai' }, { ...AGENT, name: ' Cla\u202eude ' })
  const person = s.browser.accountId
  assert.deepEqual((await s.versions(s.browser, 'doc')).map(said), [
    [3, person, { id: 'grant-1', name: 'Cla ude' }, 'saved', true, 'Tên mới'],
    [2, person, AGENT, 'saved', true, 'Tên mới'],
    [1, null, undefined, 'saved', false, 'Bản nháp'],
  ])
  const mirrored = (await s.records.list<string>(person, 'documentVersions')).flatMap(({ data }) => (data?.['document'] === 'doc' ? [[data['n'], data['agent']]] : []))
  assert.deepEqual(mirrored.toSorted(), [[1, undefined], [2, AGENT], [3, { id: 'grant-1', name: 'Cla ude' }]])
  const { rows: marks } = await s.platform.db.query<{ outside: boolean | null }>('select outside from documents_versions where account_id = $1 order by n', [person])
  assert.deepEqual(marks.map(({ outside }) => outside), [false, true, true])
  assert.deepEqual((await s.version(s.browser, 'doc', 2)).body, [{ id: 'md1', type: 'p', text: 'Của máy' }])
  await s.ok(s.browser, 'POST', '/api/documents/doc/versions/1/restore', { requestId: 'back' })
  assert.deepEqual(await s.bodyOf('doc'), [para('one', 'Của người')])
  const [restored] = await s.versions(s.browser, 'doc')
  assert.deepEqual([restored?.reason, restored?.agent], ['restore', undefined])
})

test('a picture that came from outside marks the version that an agent’s save keeps of the text before it', async () => {
  const s = await own()
  const { id: file } = await s.files.put(s.browser.accountId, { name: 'plan.png', body: png(20, 20), source: 'channel' })
  const rev = await s.make('doc', [para('one', 'Một'), { id: 'p1', type: 'picture', file, alt: '', width: 20, height: 20 }])
  assert.equal((await s.doc(s.browser.accountId, 'doc')).data['outside'], undefined)
  await s.put(await s.open('doc', rev), { edits: [{ find: 'Một', replace: 'Hai' }] })
  const { rows } = await s.platform.db.query<{ outside: boolean | null }>('select outside from documents_versions where account_id = $1 order by n', [s.browser.accountId])
  assert.deepEqual(rows.map(({ outside }) => outside), [true, true])
})

test('the first version of a document that an agent makes is marked as from outside', async () => {
  const s = await own()
  const { db } = s.platform
  const draft = await s.documents.forAgents.draft(s.reader, null, { title: 'Mới', text: 'Máy viết' })
  await db.tx(tx => s.documents.forAgents.create(tx, s.reader, AGENT, 'made', { project: null, issue: null, team: null }, draft))
  const { rows } = await db.query<{ outside: boolean | null }>('select outside from documents_versions where account_id = $1', [s.browser.accountId])
  assert.deepEqual(rows, [{ outside: true }])
})

test('a version that is written over names the agent of its new text only', async () => {
  const s = await own()
  const place = s.browser.accountId
  await s.make('doc', [para('one', 'Một')])
  const versions = createVersions(s.records, () => new Date())
  const body = [para('one', 'Một')]
  const text = { kind: 'document' as const, reason: 'saved' as const, by: place, rev: 1, title: 'Bản nháp', content: { body }, outside: false }
  const made = await s.platform.db.tx(tx => versions.add(tx, place, 'doc', { ...text, agent: AGENT }))
  assert.deepEqual(made.agent, AGENT)
  assert.equal((await s.platform.db.tx(tx => versions.replace(tx, place, 'doc', made.n, text))).agent, undefined)
})

test('a save of a person right after an agent’s is a version of its own, and so is the agent’s after the person’s', async () => {
  const s = await own()
  await s.make('doc', [para('one', 'Một')])
  const revOf = async () => (await s.doc(s.browser.accountId, 'doc')).rev
  const type = async (text: string) => s.save(s.browser, 'doc', { requestId: randomUUID(), baseRev: await revOf(), body: [para('one', text)] })
  await type('Hai')
  await s.put(await s.open('doc', await revOf()), { text: 'Ba' })
  await type('Bốn')
  await type('Năm')
  await s.put(await s.open('doc', await revOf()), { text: 'Sáu' })
  const texts = await Promise.all((await s.versions(s.browser, 'doc')).map(async ({ n, agent }) => {
    const [block] = (await s.version(s.browser, 'doc', n)).body ?? []
    return [block && 'text' in block && block.text, agent?.name]
  }))
  assert.deepEqual(texts, [['Sáu', 'Codex'], ['Năm', undefined], ['Ba', 'Codex'], ['Hai', undefined], ['Một', undefined]])
})

test('a document that has moved on is refused with the revision it has now, before the text is read and again when it is saved', async () => {
  const s = await own()
  const rev = await s.make('doc', [para('one', 'Một')])
  const seen = await s.open('doc', rev)
  await s.save(s.browser, 'doc', { requestId: 'typed', baseRev: rev, body: [para('one', 'Người đang viết')] })
  const words = new RegExp(`it is at revision ${rev + 1} now, and you read revision ${rev}\\. Nothing was saved`)
  await refused(s.put(seen, { text: 'Máy viết' }), words)
  await refused(s.open('doc', rev), words)
  assert.deepEqual(await s.bodyOf('doc'), [para('one', 'Người đang viết')])
})

test('at most 200 KB of Markdown is taken, whole or after the edits, and more is refused with its size', async () => {
  const s = await own()
  const line = `${'a'.repeat(98)}\n\n`
  const seen = await s.open('doc', await s.make('doc', [para('one', 'Một')]))
  await refused(s.put(seen, { text: `${line.repeat(2_000)}ắ` }), /^This text is 201 KB\. A document can take at most 200 KB/)
  await refused(s.put(seen, { edits: [{ find: 'Một', replace: 'a'.repeat(200_000) }] }), /^This text is 201 KB/)
  assert.equal((await s.put(seen, { text: line.repeat(2_000) })).change, 'changed')
})

test('an agent’s words stay marked as from outside when a person edits after it and the older versions are judged to be the workspace’s own', async () => {
  const s = await own()
  const { db } = s.platform
  const { accountId } = s.browser
  const markOf = async (id: string) => (await s.doc(accountId, id)).data['outside']
  await s.make('doc', [para('one', 'Một')])
  await s.make('clean', [para('one', 'Một')])
  const revOf = async (id: string) => (await s.doc(accountId, id)).rev
  for (const id of ['doc', 'clean']) await s.save(s.browser, id, { requestId: `typed-${id}`, baseRev: await revOf(id), body: [para('one', 'Hai')], newVersion: true })
  await db.query('update documents_versions set outside = null where account_id = $1', [accountId])
  await db.tx(tx => s.records.markInPlace(tx, accountId, 'documents', ['doc', 'clean']))
  await s.put(await s.open('doc', await revOf('doc')), { edits: [{ find: 'Hai', replace: 'Hai\n\nMáy viết' }] })
  const body = await s.bodyOf('doc') as DocumentBody
  await s.save(s.browser, 'doc', { requestId: 'after', baseRev: await revOf('doc'), body: [...body, para('mine', 'Người viết')] })
  await db.query('update documents_versions set outside = null where account_id = $1 and agent is null', [accountId])
  await createJudging(s.platform, s.records, async () => false).judgeAll()
  assert.deepEqual([await markOf('clean'), await markOf('doc')], [undefined, true])
  await createJudging(s.platform, s.records, judgeOf(s.platform, s.records, s.files, s.runs)).judgeAll()
  assert.equal(await markOf('doc'), true)
})

test('a person who allows the web for text they have read is asked to read again when an agent has saved since', async () => {
  const s = await own()
  await s.make('doc', [para('one', 'Một')])
  const revOf = async () => (await s.doc(s.browser.accountId, 'doc')).rev
  await s.put(await s.open('doc', await revOf()), { text: 'Hai' })
  const [{ n: seen } = { n: 0 }] = await s.versions(s.browser, 'doc')
  await s.put(await s.open('doc', await revOf()), { text: 'Ba' })
  const early = await s.call(s.browser, 'POST', '/api/documents/doc/web', { requestId: 'web-1', allowed: true, seen })
  assert.deepEqual([early.status, ((await early.json()) as { error: { code: string } }).error.code], [409, 'document_changed'])
  await s.ok(s.browser, 'POST', '/api/documents/doc/web', { requestId: 'web-2', allowed: true, seen: seen + 1 })
  assert.ok((await s.doc(s.browser.accountId, 'doc')).data['web'])
  await s.put(await s.open('doc', await revOf()), { text: 'Bốn' })
  assert.equal((await s.doc(s.browser.accountId, 'doc')).data['web'], null)
})
