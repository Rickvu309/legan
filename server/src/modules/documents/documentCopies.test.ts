import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { testSignIn } from '../identity/index.ts'
import type { RunSpec } from '../machines/index.ts'
import { VERSIONS_COLLECTION, versionRecordId } from './versions.ts'
import { BODY, DECK_JSON, headOf, liveDocuments, p, sessionOf, setup, SLIDES, startWork, TAB_A, TAB_B } from './testing/documents.ts'

test('versions store content_sha256 for fast matching and still match legacy rows with null content_sha256', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  await s.newDocument(browser, 'doc-hash', { title: 'Báo cáo', body: BODY })
  const first = await s.save(browser, 'doc-hash', { requestId: 'h1', baseRev: 1, body: TAB_A, newVersion: true })
  assert.equal(first.status, 'saved')
  const hashed = await s.platform.db.query<{ content_sha256: string | null }>(
    'select content_sha256 from documents_versions where account_id = $1 and document_id = $2 and n = $3',
    [browser.accountId, 'doc-hash', first.version.n],
  )
  assert.match(hashed.rows[0]?.content_sha256 ?? '', /^[0-9a-f]{64}$/)

  const noop = await s.save(browser, 'doc-hash', { requestId: 'h2', baseRev: first.rev, body: TAB_A })
  assert.deepEqual([noop.status, noop.rev, noop.version.n], ['saved', first.rev, first.version.n])

  await s.platform.db.query(
    'update documents_versions set content_sha256 = null where account_id = $1 and document_id = $2 and n = $3',
    [browser.accountId, 'doc-hash', first.version.n],
  )
  const legacyNoop = await s.save(browser, 'doc-hash', { requestId: 'h3', baseRev: first.rev, body: TAB_A })
  assert.deepEqual([legacyNoop.status, legacyNoop.rev, legacyNoop.version.n], ['saved', first.rev, first.version.n])
})

async function deletedWithChat() {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const laptop = s.runner(await s.pair(browser.accountId))
  let n = 0
  const change = async (...changes: object[]) => (await s.sync(browser, changes.map(each => ({ mutationId: `gone-${++n}`, ...each })))).map(({ status }) => status)
  const issue = { collection: 'issues', id: 'MKT-9', op: 'put', data: { title: 'Thị trường', description: 'Viết báo cáo.' } }
  assert.deepEqual(await change(issue), ['applied'])
  const start = (message: string) => startWork(s, browser, { sessionId: 'ses-gone', issueId: 'MKT-9', message })
  const chat = () => sessionOf(s, browser.accountId, 'ses-gone')
  const shown = async () => {
    const { document, documents: all } = await chat()
    return [document, all]
  }
  const remove = async () => {
    const held = await chat()
    assert.deepEqual(await change({ collection: 'issues', id: 'MKT-9', op: 'delete' }, { collection: 'agentSessions', id: 'ses-gone', op: 'delete' }), ['applied', 'applied'])
    return async () => assert.deepEqual(await change(issue, { collection: 'agentSessions', id: 'ses-gone', op: 'put', data: held }), ['applied', 'applied'])
  }
  return { ...s, browser, laptop, change, start, shown, remove }
}

test('Undo shows a document that was made while its issue was deleted, and a follow-up changes that document', async () => {
  const s = await deletedWithChat()
  const first = await s.start('Viết báo cáo thị trường')
  const spec = await s.laptop.claim()
  const undo = await s.remove()
  await s.laptop.finish(spec, { 'report.md': '# Thị trường văn phòng\n\nGiá thuê tăng.\n' })
  const id = `doc-${first.id}`
  assert.deepEqual(await liveDocuments(s, s.browser.accountId), [id])
  await undo()
  assert.deepEqual(await s.shown(), [id, [id]])

  const second = await s.start('Rút gọn')
  const next = await s.laptop.claim()
  assert.deepEqual(next.inputs.map(i => i.path), ['report.md'])
  await s.laptop.finish(next, { 'report.md': 'Giá tăng.\n' })
  assert.deepEqual(await liveDocuments(s, s.browser.accountId), [id])
  assert.deepEqual((await s.versions(s.browser, id)).map(v => v.run), [second.id, first.id])
})

test('Undo puts slides made while the issue was deleted next to the report the chat had, once', async () => {
  const s = await deletedWithChat()
  const first = await s.start('Viết báo cáo thị trường')
  await s.laptop.finish(await s.laptop.claim(), { 'report.md': '# Thị trường văn phòng\n\nGiá thuê tăng.\n' })
  const report = `doc-${first.id}`
  const second = await s.start('Làm slide')
  const spec = await s.laptop.claim()
  const undo = await s.remove()
  await s.laptop.finish(spec, { 'deck.json': DECK_JSON })
  const deck = `deck-${second.id}`
  assert.deepEqual(await liveDocuments(s, s.browser.accountId), [deck, report].toSorted())
  await undo()
  assert.deepEqual(await s.shown(), [deck, [report, deck]])

  const again = await s.remove()
  await again()
  assert.deepEqual(await s.shown(), [deck, [report, deck]])
})

test('Undo leaves out a document that was made while the issue was deleted and then deleted itself', async () => {
  const s = await deletedWithChat()
  const first = await s.start('Viết báo cáo thị trường')
  const spec = await s.laptop.claim()
  const undo = await s.remove()
  await s.laptop.finish(spec, { 'report.md': '# Thị trường văn phòng\n\nGiá thuê tăng.\n' })
  assert.deepEqual(await s.change({ collection: 'documents', id: `doc-${first.id}`, op: 'delete' }), ['applied'])
  await undo()
  assert.deepEqual(await s.shown(), [null, []])
})

const PDF_OF_THE_DOCUMENT = 'If the person wants the document as a PDF, save only report.md and make no PDF of it yourself: Legan makes the PDF from the document. Do not write about that PDF in your reply: not that it is attached or missing, and not how to get one.'
const PDF_OF_ANOTHER_FILE = 'A PDF of something else, such as a filled form, is a file like any other: save it.'
const PDF_WITHOUT_A_CHANGE = 'If they want that PDF and you leave report.md as it is, no file goes out with your reply: tell them that they can download the document as a PDF in Legan.'
const PDF_RULES = [PDF_OF_THE_DOCUMENT, PDF_WITHOUT_A_CHANGE, 'Make no PDF of slides either, and do not promise one.', 'Make no PDF of the slides, and do not promise one.', PDF_OF_ANOTHER_FILE]
const pdfRulesIn = (spec: RunSpec) => headOf(spec).split('\n').filter(line => PDF_RULES.includes(line))

test('work on a new document, on one that is there and on slides is told once who makes the PDF of it', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const runner = s.runner(await s.pair(browser.accountId))
  const first = await startWork(s, browser, { sessionId: 'ses-pdf', title: 'Thị trường', message: 'Viết báo cáo thị trường, bản PDF' })
  const written = await runner.claim()
  assert.deepEqual(pdfRulesIn(written), [PDF_OF_THE_DOCUMENT, 'Make no PDF of slides either, and do not promise one.', PDF_OF_ANOTHER_FILE])
  await runner.finish(written, { 'report.md': '# Thị trường văn phòng\n\nGiá thuê tăng.\n' })

  await startWork(s, browser, { sessionId: 'ses-pdf', documentId: `doc-${first.id}`, message: 'Gửi bản PDF' })
  const changed = await runner.claim()
  assert.deepEqual(pdfRulesIn(changed), [PDF_OF_THE_DOCUMENT, PDF_OF_ANOTHER_FILE, 'Make no PDF of the slides, and do not promise one.'])
  await runner.finish(changed, {})

  const slides = await startWork(s, browser, { sessionId: 'ses-pdf-deck', title: 'Slide', message: 'Làm slide, bản PDF' })
  await runner.finish(await runner.claim(), { 'deck.json': DECK_JSON })
  await startWork(s, browser, { sessionId: 'ses-pdf-deck', documentId: `deck-${slides.id}`, message: 'Gửi bản PDF' })
  const deck = await runner.claim()
  assert.deepEqual(deck.inputs.map(i => i.path), ['deck.json'])
  assert.deepEqual(pdfRulesIn(deck), ['Make no PDF of the slides, and do not promise one.', PDF_OF_ANOTHER_FILE, PDF_OF_THE_DOCUMENT])
})

test('in one conversation a report and then “make slides” makes a deck and keeps the report; each tab then edits its own document with the other to read', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const runner = s.runner(await s.pair(browser.accountId))
  const first = await startWork(s, browser, { sessionId: 'ses-two', title: 'Thị trường', message: 'Viết báo cáo thị trường' })
  await runner.finish(await runner.claim(), { 'report.md': '# Thị trường văn phòng\n\nGiá thuê tăng.\n' })
  const report = `doc-${first.id}`
  assert.deepEqual([(await sessionOf(s, browser.accountId, 'ses-two'))['document'], (await sessionOf(s, browser.accountId, 'ses-two'))['documents']], [report, [report]])
  const reportBefore = await s.doc(browser.accountId, report)

  const slides = await startWork(s, browser, { sessionId: 'ses-two', documentId: report, message: 'Làm slide từ báo cáo này' })
  const asked = await runner.claim()
  assert.deepEqual(asked.inputs.map(i => i.path), ['report.md'])
  const head = headOf(asked)
  assert.match(head, /This request is about the document “Thị trường văn phòng”, and it is the file report\.md in this folder\./)
  assert.match(head, /\nThis work item has no deck yet\. If the person asks for slides, save them as deck\.json in this folder: Legan turns deck\.json into a new deck in this work item, and “Thị trường văn phòng” stays as it is unless you also change report\.md\. Save at most one new deck, and none when they ask for something else\.\n/)
  assert.match(head, /"layout" is one of "title", "action", "chart", "twoColumn", "table", "section"/)
  assert.match(head, /\nIn your reply, call it the slides, never deck\.json\./)
  await runner.finish(asked, { 'deck.json': DECK_JSON })

  const deck = `deck-${slides.id}`
  const made = await s.doc(browser.accountId, deck)
  assert.deepEqual([made.data['kind'], made.data['title'], (made.data['slides'] as unknown[]).length], ['deck', 'Thị trường quý 1', 2])
  assert.deepEqual(await s.doc(browser.accountId, report), reportBefore)
  assert.deepEqual((await s.versions(browser, report)).length, 1)
  assert.deepEqual([(await sessionOf(s, browser.accountId, 'ses-two'))['document'], (await sessionOf(s, browser.accountId, 'ses-two'))['documents']], [deck, [report, deck]])
  assert.deepEqual((await s.runs.session(browser.accountId, 'ses-two'))?.documentIds, [report, deck])

  const before = await s.records.changesSince(browser.accountId, 0)
  assert.equal(await s.redeliver(browser.accountId, slides), 1)
  assert.equal(await s.redeliver(browser.accountId, slides), 1)
  assert.deepEqual(await s.records.changesSince(browser.accountId, 0), before)
  assert.deepEqual(await liveDocuments(s, browser.accountId), [deck, report].toSorted())

  const onDeck = await startWork(s, browser, { sessionId: 'ses-two', documentId: deck, message: 'Thêm slide cảm ơn' })
  const deckSpec = await runner.claim()
  assert.deepEqual(deckSpec.inputs.map(i => i.path), ['deck.json', 'reference/Thị trường văn phòng.md'])
  assert.equal(await runner.input(deckSpec, 'reference/Thị trường văn phòng.md'), 'Giá thuê tăng.\n')
  const deckHead = headOf(deckSpec)
  assert.match(deckHead, /This request is about the deck “Thị trường quý 1”, and it is the file deck\.json in this folder\./)
  assert.match(deckHead, /\nThe folder reference\/ holds the other documents of this work item, to read and not to edit: reference\/Thị trường văn phòng\.md is the document “Thị trường văn phòng”\. Legan never reads them back, so a change there is lost\.\n/)
  assert.match(deckHead, /\nOnly “Thị trường quý 1” can be changed in this turn\. If the person asks for a change to another document of this work item, change nothing and tell them to open its tab in Legan and ask there\./)
  assert.match(deckHead, /Do not save report\.md: this work item already has a document, so Legan makes no second one\./)
  assert.doesNotMatch(deckHead, /has no document yet/)
  const deckNow = JSON.parse(await runner.input(deckSpec, 'deck.json')) as { slides: unknown[] }
  await runner.finish(deckSpec, { 'deck.json': JSON.stringify({ slides: [...deckNow.slides, { layout: 'section', title: 'Cảm ơn' }] }), 'reference/Thị trường văn phòng.md': 'Sửa nhầm.\n' })
  assert.deepEqual((await s.versions(browser, deck)).map(v => [v.n, v.reason, v.run]), [[2, 'agent', onDeck.id], [1, 'agent', slides.id]])
  assert.deepEqual(await s.doc(browser.accountId, report), reportBefore)
  assert.deepEqual([(await sessionOf(s, browser.accountId, 'ses-two'))['document'], (await sessionOf(s, browser.accountId, 'ses-two'))['documents']], [deck, [report, deck]])

  const deckBefore = await s.doc(browser.accountId, deck)
  const onReport = await startWork(s, browser, { sessionId: 'ses-two', documentId: report, message: 'Thêm phần chi phí' })
  const reportSpec = await runner.claim()
  assert.deepEqual(reportSpec.inputs.map(i => i.path), ['report.md', 'reference/Thị trường quý 1.json'])
  assert.deepEqual((JSON.parse(await runner.input(reportSpec, 'reference/Thị trường quý 1.json')) as { slides: Array<{ title: string }> }).slides.map(x => x.title), ['Thị trường quý 1', 'Giá thuê', 'Cảm ơn'])
  const reportHead = headOf(reportSpec)
  assert.match(reportHead, /reference\/Thị trường quý 1\.json is the deck “Thị trường quý 1”/)
  assert.match(reportHead, /Do not save deck\.json: this work item already has a deck, so Legan makes no second one\./)
  assert.doesNotMatch(reportHead, /has no deck yet/)
  await runner.finish(reportSpec, { 'report.md': 'Giá thuê tăng.\n\n## Chi phí\n\n20 triệu.\n', 'deck.json': DECK_JSON })
  assert.deepEqual((await s.versions(browser, report)).map(v => [v.n, v.reason, v.run]), [[2, 'agent', onReport.id], [1, 'agent', first.id]])
  assert.deepEqual(await s.doc(browser.accountId, deck), deckBefore)
  assert.deepEqual(await liveDocuments(s, browser.accountId), [deck, report].toSorted())
  assert.deepEqual([(await sessionOf(s, browser.accountId, 'ses-two'))['document'], (await sessionOf(s, browser.accountId, 'ses-two'))['documents']], [report, [report, deck]])
})

test('on a work item, an edit by the person during the run keeps Legan’s report as not applied and still makes the new deck; each outcome has its own comment and a second delivery makes nothing more', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const runner = s.runner(await s.pair(browser.accountId))
  await s.sync(browser, [{ mutationId: 'i-90', collection: 'issues', id: 'MKT-90', op: 'put', data: { title: 'Báo cáo quý', team: 'mkt', document: 'doc-90', assignee: 'me' } }])
  await s.newDocument(browser, 'doc-90', { title: 'Báo cáo quý', body: BODY, issue: 'MKT-90' })

  const run = await startWork(s, browser, { sessionId: 'ses-90', issueId: 'MKT-90', message: 'Làm slide và sửa phần mở đầu' })
  const spec = await runner.claim()
  assert.deepEqual(spec.inputs.map(i => i.path), ['report.md'])
  assert.match(headOf(spec), /This work item already has the document “Báo cáo quý”[\s\S]*This work item has no deck yet\./)
  const now = await s.doc(browser.accountId, 'doc-90')
  const person = [...BODY, p('mine', 'Tôi vừa sửa.')]
  assert.equal((await s.save(browser, 'doc-90', { requestId: 'person-90', baseRev: now.rev, body: person })).status, 'saved')
  await runner.finish(spec, { 'report.md': '# Báo cáo quý\n\nMở đầu mới.\n', 'deck.json': DECK_JSON })

  assert.deepEqual((await s.doc(browser.accountId, 'doc-90')).data['body'], person)
  const [kept] = await s.versions(browser, 'doc-90')
  assert.deepEqual([kept?.reason, kept?.run, kept?.applied], ['agent_not_applied', run.id, false])
  const deck = `deck-${run.id}`
  const made = await s.doc(browser.accountId, deck)
  assert.deepEqual([made.data['kind'], made.data['issue'], made.data['team'], made.data['owner']], ['deck', 'MKT-90', 'mkt', 'me'])
  assert.equal((await s.records.get(browser.accountId, 'issues', 'MKT-90'))?.data?.['document'], 'doc-90')
  assert.deepEqual([(await sessionOf(s, browser.accountId, 'ses-90'))['document'], (await sessionOf(s, browser.accountId, 'ses-90'))['documents']], [deck, ['doc-90', deck]])
  const said = (await s.activity(browser.accountId)).filter(a => a['run'] === run.id && a['document'])
  assert.deepEqual(said.map(a => a['document']).toSorted(), [deck, 'doc-90'].toSorted())
  assert.ok((await s.records.get<string>(browser.accountId, 'activity', `act-${run.id}-document`))?.data?.['text']?.toString().includes('was edited while Legan worked'))
  assert.equal((await s.records.get<string>(browser.accountId, 'activity', `act-${run.id}-document-new`))?.data?.['text'], 'Legan made the deck “Thị trường quý 1” for this work item.')
  assert.deepEqual(await s.documents.agentOutcome(browser.accountId, run.id), { document: 'doc-90', applied: false, results: [{ document: 'doc-90', version: 3, applied: false, file: 'report.md', checks: null }, { document: deck, version: 1, applied: true, file: 'deck.json', checks: null }] })

  const before = await s.records.changesSince(browser.accountId, 0)
  assert.equal(await s.redeliver(browser.accountId, run), 1)
  assert.deepEqual(await s.records.changesSince(browser.accountId, 0), before)
  assert.deepEqual(await liveDocuments(s, browser.accountId), [deck, 'doc-90'].toSorted())
})

test('a deck made while the report stays untouched is the run’s outcome, so a channel reply finds the deck', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const runner = s.runner(await s.pair(browser.accountId))
  await s.sync(browser, [{ mutationId: 'i-91', collection: 'issues', id: 'MKT-91', op: 'put', data: { title: 'Báo cáo', team: 'mkt', document: 'doc-91' } }])
  await s.newDocument(browser, 'doc-91', { title: 'Báo cáo', body: BODY, issue: 'MKT-91' })
  const run = await startWork(s, browser, { sessionId: 'ses-91', issueId: 'MKT-91', message: 'Làm slide' })
  await runner.finish(await runner.claim(), { 'deck.json': DECK_JSON })
  assert.deepEqual(await s.documents.agentOutcome(browser.accountId, run.id), { document: `deck-${run.id}`, applied: true, results: [{ document: `deck-${run.id}`, version: 1, applied: true, file: null, checks: null }] })
  assert.equal(await s.records.get(browser.accountId, 'activity', `act-${run.id}-document-new`), null)
})

test('a new document follows the private issues of what came with any message of its chat, also one that is private only later', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const runner = s.runner(await s.pair(browser.accountId))
  await s.sync(browser, [...['SHUT-1', 'SHUT-2'].map(id => ({ mutationId: id, collection: 'issues', id, op: 'put' as const, data: { title: 'Pay', importedPrivate: true, project: 'p-1' } })), { mutationId: 'p-1', collection: 'projects', id: 'p-1', op: 'put', data: { name: 'Audit' } }])
  await s.newDocument(browser, 'doc-shut', { title: 'Salary memo', issue: 'SHUT-1', body: [p('x', 'Secret.')] })
  const place = (project: string | null) => s.sync(browser, ['SHUT-1', 'SHUT-2'].map(id => ({ mutationId: crypto.randomUUID(), collection: 'issues', id, op: 'patch' as const, data: { project } })))
  const start = (sessionId: string, message: string, more: object = {}) => s.runs.start(browser.accountId, { startedBy: browser.accountId, sessionId, agent: 'claude', message, ...more })
  const closes = async (runId: string) => {
    await runner.finish(await runner.claim(), { 'report.md': '# Memo\n\nText.\n' })
    const before = await s.isClosed(browser.accountId, `doc-${runId}`)
    await place(null)
    const after = await s.isClosed(browser.accountId, `doc-${runId}`)
    await place('p-1')
    return [before, after]
  }

  const asked = await start('ses-asked', 'Write a memo of it', { sources: ['doc-shut'] })
  await runner.end(await runner.claim(), { type: 'question', text: 'How long?' })
  const answered = await s.app.request(`/api/runs/${asked.id}/answer`, { method: 'POST', headers: browser.headers, body: JSON.stringify({ requestId: 'answer-1', text: 'One page' }) })
  assert.deepEqual(await closes(((await answered.json()) as { run: { id: string } }).run.id), [false, true], 'the answer to a question')

  await start('ses-next', 'What does it say?', { sources: ['doc-shut'] })
  await runner.finish(await runner.claim(), {})
  assert.deepEqual(await closes((await start('ses-next', 'Write a memo of it')).id), [false, true], 'the next message')

  assert.deepEqual(await closes((await start('ses-issue', 'Write a memo of it', { sources: ['SHUT-2'] })).id), [false, true], 'an issue that came along')
  assert.deepEqual(await closes((await start('ses-plain', 'Write a memo')).id), [false, false], 'nothing came along')

  const before = await start('ses-deck', 'What do the slides say?')
  await runner.finish(await runner.claim(), {})
  await s.platform.db.query("insert into documents_runs (account_id, run_id, session_id, document_id, kind, base_rev, base_sha256, created_at) values ($1, $2, 'ses-deck', 'doc-shut', 'deck', 1, '', now())", [browser.accountId, before.id])
  const ofSlides = await start('ses-deck', 'Write a memo of the slides')
  assert.deepEqual(await closes(ofSlides.id), [false, true], 'slides that were handed over earlier')
  assert.deepEqual(((await s.doc(browser.accountId, `doc-${ofSlides.id}`)).data['copiedFor'] as string[]).toSorted(), ['SHUT-1', 'doc-shut'], 'with what stands behind them')
})

test('a document that was rewritten or restored from something follows it too, and one that was shared by a move is open', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const runner = s.runner(await s.pair(browser.accountId))
  const change = async (collection: string, id: string, op: 'put' | 'patch' | 'delete', data?: object) => {
    const [result] = await s.sync(browser, [{ mutationId: crypto.randomUUID(), collection, id, op, ...(data && { data }) }])
    assert.equal(result?.status, 'applied')
  }
  const behind = async (id: string) => (await s.doc(browser.accountId, id)).data['copiedFor']
  const isClosed = (id: string) => s.isClosed(browser.accountId, id)
  await change('projects', 'p-1', 'put', { name: 'Audit' })
  await change('issues', 'SHUT-1', 'put', { title: 'Pay', importedPrivate: true, project: 'p-1' })
  await change('issues', 'OPEN-1', 'put', { title: 'Lease' })
  await s.newDocument(browser, 'doc-1', { title: 'Lease memo', issue: 'OPEN-1', body: [p('x', 'May.')] })
  const run = await s.runs.start(browser.accountId, { startedBy: browser.accountId, sessionId: 'ses-1', issueId: 'OPEN-1', documentId: 'doc-1', agent: 'claude', message: 'Add the wage', sources: ['SHUT-1'] })
  await runner.finish(await runner.claim(), { 'report.md': '# Lease memo\n\nMay, nine.\n' })
  assert.deepEqual([await behind('doc-1'), await isClosed('doc-1')], [['SHUT-1'], false])
  await change('issues', 'SHUT-1', 'patch', { project: null })
  assert.equal(await isClosed('doc-1'), true, 'rewritten')

  await change('documents', 'doc-1', 'patch', { copiedFor: [], issue: 'OPEN-1' })
  const { copiedFor: _list, ...plain } = (await s.doc(browser.accountId, 'doc-1')).data
  await change('documents', 'doc-1', 'put', { ...plain })
  assert.deepEqual(await behind('doc-1'), ['SHUT-1'], 'an old tab does not clear the list')
  await change('documents', 'doc-1', 'patch', { issue: null })
  assert.deepEqual(await behind('doc-1'), ['SHUT-1', 'OPEN-1'], 'off every issue')
  await change('issues', 'SHUT-2', 'put', { title: 'Bonus', importedPrivate: true })
  await change('documents', 'doc-1', 'patch', { issue: 'SHUT-2' })
  assert.deepEqual(await behind('doc-1'), ['SHUT-1', 'OPEN-1'], 'moved into another private issue')
  await change('documents', 'doc-1', 'patch', { issue: 'NONE-1' })
  await change('documents', 'doc-1', 'patch', { issue: null, project: null })
  assert.equal(await isClosed('doc-1'), true, 'no place that is open')
  await change('documents', 'doc-1', 'delete')
  await change('documents', 'doc-1', 'put', { ...plain, issue: null })
  assert.equal(await isClosed('doc-1'), true, 'deleted and brought back')
  await change('documents', 'doc-1', 'patch', { issue: 'OPEN-1' })
  assert.equal(await isClosed('doc-1'), true, 'back in the issue it came from')
  await change('issues', 'OPEN-2', 'put', { title: 'Office' })
  await change('documents', 'doc-1', 'patch', { issue: 'OPEN-2', copiedFor: ['SHUT-1'] })
  assert.deepEqual([await behind('doc-1'), await isClosed('doc-1')], [undefined, false], 'moved into an open issue')

  const made = (await s.versions(browser, 'doc-1')).find(version => version.run === run.id)
  await s.ok(browser, 'POST', `/api/documents/doc-1/versions/${made?.n}/restore`, { requestId: 'back-1' })
  assert.equal(await isClosed('doc-1'), true, 'restored')
  await change('documents', 'doc-1', 'patch', { project: 'p-1' })
  assert.equal(await isClosed('doc-1'), false, 'moved into a project')
  await change('documents', 'doc-1', 'patch', { issue: 'SHUT-1' })
  await change('projects', 'p-2', 'put', { name: 'Lunch' })
  await change('documents', 'doc-1', 'patch', { project: 'p-2' })
  assert.equal(await isClosed('doc-1'), true, 'its issue is private, whatever its project')

  await change('documents', 'many', 'put', { title: 'Many', body: [], copiedFor: Array.from({ length: 201 }, () => 'OPEN-1') })
  assert.equal(await isClosed('many'), false)
  await s.records.mutate(browser.accountId, 'browser', Array.from({ length: 201 }, (_, i) => ({ mutationId: `many-${i}`, collection: 'issues', id: `MANY-${i}`, op: 'put', data: { title: 'Lunch' } as never })))
  await change('documents', 'many', 'patch', { copiedFor: Array.from({ length: 201 }, (_, i) => `MANY-${i}`) })
  assert.deepEqual([((await behind('many')) as string[]).length, await isClosed('many')], [201, true], 'more than the list holds')
})

type Change = [collection: string, id: string, op: 'put' | 'patch' | 'delete', data?: object]

const movedTo = (id: string, data: object): Change => ['documents', id, 'patch', data]

for (const closing of ['becomes private', 'is deleted']) test(`what Legan made from a document stays closed when only the document is moved after its issue ${closing}`, async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const runner = s.runner(await s.pair(browser.accountId))
  const change = async (...[collection, id, op, data]: Change) => {
    const [result] = await s.sync(browser, [{ mutationId: crypto.randomUUID(), collection, id, op, ...(data && { data }) }])
    assert.equal(result?.status, 'applied')
  }
  const makes = async (sessionId: string, about: object) => {
    const run = await s.runs.start(browser.accountId, { startedBy: browser.accountId, sessionId, agent: 'claude', message: 'Write a report', ...about })
    await runner.finish(await runner.claim(), { 'report.md': '# Report\n\nNine.\n' })
    return { run: run.id, document: `doc-${run.id}` }
  }
  const [memo, cut] = ['memo-1', 'memo-2']
  await change('projects', 'p-1', 'put', { name: 'Audit' })
  await change('issues', 'SHUT-1', 'put', { title: 'Pay', importedPrivate: true, project: 'p-1' })
  await change('issues', 'OPEN-1', 'put', { title: 'Lease' })
  for (const id of [memo, cut]) await s.newDocument(browser, id, { title: 'Pay memo', issue: 'SHUT-1', body: [p('x', 'Nine.')] })
  const made = [await makes('ses-1', { sources: [memo] }), await makes('ses-2', { sources: [cut] })]
  const second = await makes('ses-3', { sources: [made[0]?.document] })
  const all = [...made, second]
  const closed = async () => [await Promise.all(all.map(one => s.isClosed(browser.accountId, one.document))), all.map(one => one.run).filter(run => closedRuns.has(run)).length]
  let closedRuns = await s.runs.closedRuns(browser.accountId, all.map(one => one.run))
  assert.deepEqual(await closed(), [[false, false, false], 0], 'while its issue is shared')

  await change('issues', 'SHUT-1', 'patch', { project: null })
  assert.deepEqual(await Promise.all(all.map(one => s.isClosed(browser.accountId, one.document))), [true, true, true])
  await change('issues', 'SHUT-1', 'patch', { project: 'p-1' })
  assert.deepEqual(await Promise.all(all.map(one => s.isClosed(browser.accountId, one.document))), [false, false, false], 'shared again')

  await makes('ses-4', { documentId: cut })
  await change('issues', 'SHUT-1', 'patch', { project: null })
  if (closing === 'is deleted') await change('issues', 'SHUT-1', 'delete')
  for (const id of [memo, cut]) await change('documents', id, 'patch', { issue: 'OPEN-1' })
  assert.deepEqual(await Promise.all([memo, cut].map(id => s.isClosed(browser.accountId, id))), [false, false], 'the documents that were moved')
  closedRuns = await s.runs.closedRuns(browser.accountId, all.map(one => one.run))
  assert.deepEqual(await closed(), [[true, true, true], 3], 'what was made from them, and what was said there')

  await change('documents', second.document, 'patch', { issue: 'OPEN-1' })
  assert.deepEqual(await Promise.all(all.map(one => s.isClosed(browser.accountId, one.document))), [true, true, false], 'the report that was moved itself')
})

for (const when of ['after', 'before']) test(`slides that are made on the page of a document of a private issue keep the whole list of that document, which is moved ${when} they are done`, async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const runner = s.runner(await s.pair(browser.accountId))
  const change = (collection: string, id: string, data: object) => s.sync(browser, [{ mutationId: crypto.randomUUID(), collection, id, op: id === 'memo-1' ? 'patch' : 'put', data }])
  await change('issues', 'SHUT-1', { title: 'Pay', importedPrivate: true })
  await change('issues', 'SHUT-2', { title: 'Bonus', importedPrivate: true })
  await change('issues', 'OPEN-1', { title: 'Lease' })
  await s.newDocument(browser, 'memo-1', { title: 'Pay memo', issue: 'SHUT-1', copiedFor: ['SHUT-2', 'unknown'], body: [p('x', 'Nine.')] })
  await s.runs.start(browser.accountId, { startedBy: browser.accountId, sessionId: 'ses-1', documentId: 'memo-1', agent: 'claude', message: 'Make slides of it' })
  const run = await runner.claim()
  if (when === 'before') await change('documents', 'memo-1', { issue: 'OPEN-1' })
  await runner.finish(run, { 'deck.json': DECK_JSON })
  const slides = `deck-${run.id}`
  assert.deepEqual(((await s.doc(browser.accountId, slides)).data['copiedFor'] as string[]).toSorted(), [...(when === 'before' ? ['OPEN-1'] : []), 'SHUT-1', 'SHUT-2', 'memo-1', 'unknown'])
  if (when === 'after') await change('documents', 'memo-1', { issue: 'OPEN-1' })
  assert.deepEqual([await s.isClosed(browser.accountId, 'memo-1'), await s.isClosed(browser.accountId, slides)], [false, true])
})

test('a document that goes back to where it was keeps the list it had there, however it goes back', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const batch = async (...changes: Change[]) => {
    const results = await s.sync(browser, changes.map(([collection, id, op, data]) => ({ mutationId: crypto.randomUUID(), collection, id, op, ...(data && { data }) })))
    assert.deepEqual(results.map(result => result.status), changes.map(() => 'applied'))
  }
  const change = (...one: Change) => batch(one)
  const behind = async (id: string) => (await s.doc(browser.accountId, id)).data['copiedFor']
  const isClosed = (id: string) => s.isClosed(browser.accountId, id)
  await batch(['projects', 'p-1', 'put', { name: 'Audit' }], ['projects', 'p-2', 'put', { name: 'Lunch' }], ['issues', 'SHUT-1', 'put', { title: 'Pay', importedPrivate: true, project: null }], ['issues', 'OPEN-1', 'put', { title: 'Lease' }], ['issues', 'OPEN-2', 'put', { title: 'Office' }])
  const memo = async (id: string, where: object) => {
    await s.newDocument(browser, id, { title: 'Pay memo', copiedFor: ['SHUT-1'], ...where, body: [p('x', 'Nine.')] })
    assert.equal(await isClosed(id), true, id)
  }

  await memo('project-back', { project: 'p-1' })
  await batch(['projects', 'p-1', 'delete'], movedTo('project-back', { project: null }))
  await change('projects', 'p-1', 'put', { name: 'Audit' })
  await change(...movedTo('project-back', { project: 'p-1' }))
  assert.deepEqual([await behind('project-back'), await isClosed('project-back')], [['SHUT-1'], true], 'the project was deleted and brought back')

  await memo('issue-back', { issue: 'OPEN-1' })
  await change('issues', 'OPEN-1', 'delete')
  assert.equal(await isClosed('issue-back'), true, 'its issue was deleted')
  await change('issues', 'OPEN-1', 'put', { title: 'Lease' })
  assert.equal(await isClosed('issue-back'), true, 'its issue was brought back')

  await memo('moved-back', {})
  await change(...movedTo('moved-back', { project: 'p-2' }))
  assert.deepEqual([await behind('moved-back'), await isClosed('moved-back')], [undefined, false], 'moved into a project')
  await change(...movedTo('moved-back', { project: null }))
  assert.deepEqual([await behind('moved-back'), await isClosed('moved-back')], [['SHUT-1'], true], 'the move was undone')
  await change(...movedTo('moved-back', { project: 'p-2' }))
  assert.equal(await isClosed('moved-back'), true, 'back in the project by hand')
  await change(...movedTo('moved-back', { issue: 'OPEN-2' }))
  assert.equal(await isClosed('moved-back'), false, 'moved to a place that is new to it')

  await memo('own-issue', { issue: 'SHUT-1', copiedFor: [] })
  await change(...movedTo('own-issue', { issue: 'OPEN-2' }))
  assert.equal(await isClosed('own-issue'), false, 'moved from its private issue into an open one')
  await change(...movedTo('own-issue', { issue: 'SHUT-1' }))
  await change(...movedTo('own-issue', { issue: null }))
  assert.deepEqual([await behind('own-issue'), await isClosed('own-issue')], [['OPEN-2', 'SHUT-1'], true], 'that move was undone, and then it left the private issue')

  await memo('late', { project: 'p-1' })
  await change(...movedTo('late', { project: null }))
  await change(...movedTo('late', { project: 'p-1', title: 'Pay memo 2' }))
  assert.equal(await isClosed('late'), true, 'a device that was offline sends an old place')

  await batch(['documents', 'batch', 'put', { title: 'Pay memo', project: 'p-1', copiedFor: ['SHUT-1'], body: [] }], movedTo('batch', { project: null }), movedTo('batch', { project: 'p-1' }))
  assert.deepEqual([await behind('batch'), await isClosed('batch')], [['SHUT-1'], true], 'out and in with one request')
  await batch(movedTo('batch', { project: 'p-2' }), movedTo('batch', { project: 'p-1' }), movedTo('batch', { project: 'p-2' }))
  assert.equal(await isClosed('batch'), true, 'there and back with one request')
  await batch(['documents', 'batch', 'delete'], ['documents', 'batch', 'put', { title: 'Pay memo', project: 'p-1', body: [] }])
  assert.equal(await isClosed('batch'), true, 'deleted and brought back with one request')

  await batch(['documents', 'quick', 'put', { title: 'Pay memo', copiedFor: ['SHUT-1'], body: [] }], ['documents', 'quick', 'delete'], ['documents', 'quick', 'put', { title: 'Pay memo', body: [] }])
  assert.deepEqual([await behind('quick'), await isClosed('quick')], [['SHUT-1'], true], 'made, deleted and brought back with one request')

  await s.newDocument(browser, 'restored', { title: 'Pay memo', copiedFor: ['SHUT-1'], body: [p('x', 'Nine.')] })
  const { rev } = await s.doc(browser.accountId, 'restored')
  await s.save(browser, 'restored', { requestId: 'mine-1', baseRev: rev, body: [p('x', 'Nine, by hand.')] })
  await change(...movedTo('restored', { project: 'p-2' }))
  await s.save(browser, 'restored', { requestId: 'mine-2', baseRev: rev + 2, body: [p('x', 'Lunch.')], newVersion: true })
  assert.equal(await isClosed('restored'), false, 'shared, with other words')
  const own = (await s.versions(browser, 'restored')).toSorted((a, b) => a.n - b.n)
  assert.deepEqual(own.map(version => version.run), own.map(() => null))
  await s.ok(browser, 'POST', `/api/documents/restored/versions/${own.at(-1)?.n}/restore`, { requestId: 'mine-3' })
  assert.equal(await isClosed('restored'), false, 'a version from after it was shared')
  await s.ok(browser, 'POST', `/api/documents/restored/versions/${own[0]?.n}/restore`, { requestId: 'mine-4' })
  assert.equal(await isClosed('restored'), true, 'a version that the person saved before it was shared')

  await memo('nowhere', {})
  await change(...movedTo('nowhere', { project: 'p-none' }))
  assert.equal(await isClosed('nowhere'), true, 'a project that is not there')
  await s.newDocument(browser, 'held', { title: 'Lunch', project: 'p-1', body: [] })
  await change('issues', 'SHUT-2', 'put', { title: 'Pay', importedPrivate: true, document: 'held' })
  assert.equal(await isClosed('held'), false, 'its project is its place, whichever issue points at it')
  await change(...movedTo('held', { project: null }))
  assert.equal(await isClosed('held'), true, 'without a place it follows the issue that points at it')
})

test('a document or slides of a private issue that an open issue holds are not handed over, and the person hears that one was left out', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const runner = s.runner(await s.pair(browser.accountId))
  const note = 'Legan left out a private document. To work on it, ask on its own page.'
  await s.sync(browser, [
    { mutationId: 'i-1', collection: 'issues', id: 'SHUT-1', op: 'put', data: { title: 'Salary review', importedPrivate: true } },
    ...['doc-shut', 'deck-shut'].map(id => ({ mutationId: `i-${id}`, collection: 'issues', id: `OPEN-${id}`, op: 'put' as const, data: { title: 'Lease', document: id } })),
  ])
  await s.newDocument(browser, 'doc-shut', { title: 'Salary memo', issue: 'SHUT-1', body: [p('x', 'Secret.')] })
  await s.newDocument(browser, 'deck-shut', { kind: 'deck', title: 'Salary deck', issue: 'SHUT-1', slides: [] })
  for (const id of ['doc-shut', 'deck-shut']) {
    for (const [message, isTold] of [['Write a memo', true], ['And shorter', false]] as const) {
      const run = await s.runs.start(browser.accountId, { startedBy: browser.accountId, sessionId: `ses-${id}`, issueId: `OPEN-${id}`, agent: 'claude', message })
      const spec = await runner.claim()
      assert.doesNotMatch(JSON.stringify(spec), /Salary|Secret|SHUT-1/)
      assert.match(spec.prompt, /One document here is private and was left out/)
      await runner.finish(spec, {})
      assert.equal((await s.runs.get(browser.accountId, run.id))?.text?.includes(note), isTold, message)
    }
    const before = (await s.doc(browser.accountId, id)).rev
    const made = await s.runs.start(browser.accountId, { startedBy: browser.accountId, sessionId: `ses-${id}`, issueId: `OPEN-${id}`, agent: 'claude', message: 'Now write it' })
    await runner.finish(await runner.claim(), { 'report.md': '# Lease\n\nMay.\n' })
    assert.deepEqual([(await s.doc(browser.accountId, id)).rev, await s.isClosed(browser.accountId, `doc-${made.id}`)], [before, false], 'a result becomes a document of its own')
  }
  const { run } = await s.ask(browser, 'doc-shut')
  const spec = await runner.claim()
  assert.deepEqual([spec.id, spec.inputs.map(i => i.path)], [run.id, ['report.md']], 'on its own page')
  await runner.finish(spec, {})
  await s.ask(browser, 'doc-shut', { sessionId: run.sessionId })
  assert.doesNotMatch((await runner.claim()).prompt, /left out/)
})

const WAITING_WORK = {
  'a message in an open issue that holds it': { lands: true },
  'a request on its own page': { lands: true, own: true },
  'a change sent by “Start again”': { lands: true, again: 'done' },
  'a change sent by “Try again”': { lands: true, again: 'failed' },
  'a request for slides with a list of slides': { lands: true, deck: true },
  'a tool that makes a new document': { lands: false, tool: { id: 'client-memo' } },
} as const satisfies Record<string, { lands: boolean; own?: true; again?: 'done' | 'failed'; deck?: true; tool?: { id: string } }>

const DELETED_DOCUMENT = 'Its document was deleted before the work started. Restore it, then send the work again.'
const CLOSED_ORIGIN = 'Its document comes from an issue that became private before the work started. Share that issue with Legan, then try again.'
const DELETED_ORIGIN = 'Its document comes from an issue that was deleted, so Legan can’t work on it.'
const OMITTED = 'Something attached to this work has since been deleted or closed to Legan, so it isn’t here. If your answer may depend on it, say so.'

for (const [kind, how] of Object.entries(WAITING_WORK)) for (const waiting of [true, false]) {
  const outcome = !waiting ? 'finishes when its source closes or comes back during work'
    : 'tool' in how ? 'continues without a reference that closes or is deleted while it waits'
    : 'own' in how ? 'continues through closure and ends if the document is deleted before work starts'
    : 'ends when the selected document closes or is deleted before work starts'
  test(`${kind} ${outcome}`, async () => {
    const s = await setup()
    const browser = await testSignIn(s.app, s.platform)
    const runner = s.runner(await s.pair(browser.accountId))
    const { lands, own = false, again = null, deck = false, tool = null } = how as { lands: boolean; own?: boolean; again?: string | null; deck?: boolean; tool?: { id: string } | null }
    const name = deck ? 'deck.json' : 'report.md'
    for (const closing of ['nothing', 'private', 'deleted', 'taken away and back'] as const) {
      if (!waiting && closing === 'nothing') continue
      const id = closing.split(' ')[0]
      const [shut, open, doc] = [`SHUT-${id}`, `OPEN-${id}`, `doc-${id}`]
      await s.sync(browser, [
        { mutationId: `${id}-1`, collection: 'issues', id: shut, op: 'put', data: { title: 'Pay', importedPrivate: true, project: 'p-1' } },
        { mutationId: `${id}-2`, collection: 'issues', id: open, op: 'put', data: { title: 'Lease', document: doc } },
      ])
      await s.newDocument(browser, doc, { title: 'Pay list', issue: shut, ...(deck ? { kind: 'deck', body: [], slides: [{ id: 'one', layout: 'title', title: 'Nine', body: '', notes: '' }] } : { body: [p('x', 'Nine.')] }) })
      const kept = (await s.doc(browser.accountId, doc)).data
      let run = await s.runs.start(browser.accountId, { startedBy: browser.accountId, sessionId: `ses-${id}`, ...(own ? { documentId: doc } : { issueId: open }), agent: 'claude', message: 'Add ten', ...(tool && { tool }) })
      if (again) {
        const first = await runner.claim()
        await runner.end(first, again === 'done' ? { type: 'done', text: 'Done.', files: [] } : { type: 'failed', error: 'It broke.' })
        run = await s.runs.rerun(browser.accountId, run.id, { startedBy: browser.accountId })
      }
      const running = waiting ? null : await runner.claim()
      if (closing === 'private' || closing === 'deleted') await s.sync(browser, [{ mutationId: `${id}-3`, collection: 'issues', id: shut, op: 'patch', data: { project: null } }])
      if (closing === 'deleted') await s.sync(browser, [{ mutationId: `${id}-4`, collection: 'issues', id: shut, op: 'delete' }])
      if (closing === 'taken away and back') await s.sync(browser, [{ mutationId: `${id}-5`, collection: 'documents', id: doc, op: 'delete' }])
      const restore = async () => {
        const [result] = await s.sync(browser, [closing === 'taken away and back'
          ? { mutationId: `${id}-6`, collection: 'documents', id: doc, op: 'put', data: kept }
          : { mutationId: `${id}-6`, collection: 'issues', id: shut, op: 'put', data: { title: 'Pay', importedPrivate: true, project: 'p-1' } }])
        assert.equal(result?.status, 'applied')
      }
      const changed = waiting && closing !== 'nothing'
      if (changed && !tool && (!own || closing === 'taken away and back')) {
        assert.deepEqual(await runner.poll(), [])
        await s.platform.outbox.drain()
        const ended = await s.runs.get(browser.accountId, run.id)
        const error = closing === 'taken away and back' ? DELETED_DOCUMENT : closing === 'private' ? CLOSED_ORIGIN : DELETED_ORIGIN
        assert.deepEqual([ended?.state, ended?.error, ended?.files], ['failed', error, []])
        await restore()
        assert.deepEqual(await runner.poll(), [])
        assert.deepEqual((await s.doc(browser.accountId, doc)).data['body'], kept['body'])
        if (deck) assert.deepEqual((await s.doc(browser.accountId, doc)).data['slides'], kept['slides'])
        assert.equal((await s.doc(browser.accountId, `doc-${run.id}`)).rev, 0)
        assert.equal((await s.doc(browser.accountId, `deck-${run.id}`)).rev, 0)
        continue
      }
      if (changed && tool) assert.deepEqual(await runner.poll(), [])
      const spec = running ?? await runner.claim()
      assert.equal(spec.id, run.id)
      if (changed && tool) {
        assert.deepEqual(spec.inputs, [])
        assert.doesNotMatch(spec.prompt, /Pay list|Nine|reference\//)
        assert.ok(spec.prompt.includes(OMITTED))
      }
      if (closing === 'taken away and back') await restore()
      const given = spec.inputs.some(input => input.path === name) ? await runner.input(spec, name) : null
      const result = deck
        ? JSON.stringify({ slides: [...(given ? (JSON.parse(given) as { slides: object[] }).slides : []), { layout: 'section', title: 'Ten' }] })
        : `${given ?? '# New\n'}\nTen.\n`
      await runner.finish(spec, { [name]: result })
      const now = JSON.stringify((await s.doc(browser.accountId, doc)).data)
      if (!waiting && closing === 'taken away and back' && own) {
        const version = (await s.versions(browser, doc)).find(item => item.run === run.id)
        assert.deepEqual([version?.reason, version?.applied], ['agent', true])
      }
      assert.match(now, /Nine/, closing)
      assert.equal(now.includes('Ten'), lands, closing)
      assert.equal(JSON.stringify((await s.doc(browser.accountId, `doc-${run.id}`)).data).includes('Ten'), !lands, closing)
    }
  })
}

test('a request on a missing document’s page ends at the take and the restored text stays as it was', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const runner = s.runner(await s.pair(browser.accountId))
  await s.newDocument(browser, 'doc-1', { title: 'Pay list', body: [p('x', 'Nine.')] })
  const start = { sessionId: 'ses-1', documentId: 'doc-1', agent: 'claude' as const, message: 'Add ten' }
  await s.runs.start(browser.accountId, { startedBy: browser.accountId, ...start })
  const first = await runner.claim()
  await runner.finish(first, { 'report.md': `${await runner.input(first, 'report.md')}\nTen.\n` })
  const { data } = await s.doc(browser.accountId, 'doc-1')
  await s.sync(browser, [{ mutationId: 'gone', collection: 'documents', id: 'doc-1', op: 'delete' }])
  const run = await s.runs.start(browser.accountId, { startedBy: browser.accountId, ...start })
  assert.equal(run.state, 'queued')
  assert.deepEqual(await runner.poll(), [])
  await s.platform.outbox.drain()
  const ended = await s.runs.get(browser.accountId, run.id)
  assert.deepEqual([ended?.state, ended?.error, ended?.files], ['failed', DELETED_DOCUMENT, []])
  await s.sync(browser, [{ mutationId: 'back', collection: 'documents', id: 'doc-1', op: 'put', data }])
  assert.deepEqual(await runner.poll(), [])
  const restored = (await s.doc(browser.accountId, 'doc-1')).data
  assert.deepEqual(restored['body'], data['body'])
  assert.match(JSON.stringify(restored), /Nine.*Ten/)
  assert.equal((await s.doc(browser.accountId, `doc-${run.id}`)).rev, 0)
})

test('a document restored with different words during work keeps them and saves the proposed change as a version', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const runner = s.runner(await s.pair(browser.accountId))
  await s.newDocument(browser, 'doc-1', { title: 'Plan', body: [p('x', 'Nine.')] })
  const { run } = await s.ask(browser, 'doc-1')
  const spec = await runner.claim()
  const original = await runner.input(spec, 'report.md')
  assert.match(original, /Nine/)
  const [gone] = await s.sync(browser, [{ mutationId: 'gone', collection: 'documents', id: 'doc-1', op: 'delete' }])
  assert.equal(gone?.status, 'applied')
  const [back] = await s.sync(browser, [{ mutationId: 'back', collection: 'documents', id: 'doc-1', op: 'put', data: { title: 'Plan', body: [p('x', 'Eleven.')] } }])
  assert.equal(back?.status, 'applied')
  await runner.finish(spec, { 'report.md': `${original}\nTen.\n` })
  const now = JSON.stringify((await s.doc(browser.accountId, 'doc-1')).data['body'])
  assert.match(now, /Eleven/)
  assert.doesNotMatch(now, /Nine|Ten/)
  const kept = (await s.versions(browser, 'doc-1')).find(version => version.run === run.id)
  assert.ok(kept)
  assert.deepEqual([kept.reason, kept.applied], ['agent_not_applied', false])
  assert.match(JSON.stringify((await s.version(browser, 'doc-1', kept.n)).body), /Nine.*Ten/)
})

test('starting again hands over only the documents that may be read now', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const runner = s.runner(await s.pair(browser.accountId))
  const place = (project: string | null) => s.sync(browser, [{ mutationId: crypto.randomUUID(), collection: 'issues', id: 'SHUT-1', op: 'patch', data: { project } }])
  await s.sync(browser, [
    { mutationId: 'i-1', collection: 'issues', id: 'SHUT-1', op: 'put', data: { title: 'Pay', importedPrivate: true, project: 'p-1' } },
    { mutationId: 'i-2', collection: 'issues', id: 'OPEN-1', op: 'put', data: { title: 'Lease', document: 'doc-open' } },
  ])
  await s.newDocument(browser, 'doc-open', { title: 'Lease memo', issue: 'OPEN-1', body: [p('x', 'May.')] })
  await s.newDocument(browser, 'doc-shut', { title: 'Paylist', issue: 'SHUT-1', body: [p('x', 'Nine.')] })
  const start = { sessionId: 'ses-1', issueId: 'OPEN-1', agent: 'claude' as const, message: 'Compare them' }
  await s.runs.start(browser.accountId, { startedBy: browser.accountId, ...start })
  await runner.finish(await runner.claim(), {})
  await s.runs.linkDocument(browser.accountId, 'ses-1', 'doc-shut')
  const mine = await s.files.put(browser.accountId, { name: 'mine.txt', body: Buffer.from('Mine'), source: 'upload' })
  let run = await s.runs.start(browser.accountId, { startedBy: browser.accountId, ...start, inputs: [{ path: 'mine.txt', fileId: mine.id }] })
  const handed = async () => {
    const spec = await runner.claim()
    await runner.finish(spec, {})
    return { spec, paths: spec.inputs.map(input => input.path).toSorted() }
  }
  const all = ['mine.txt', 'reference/Paylist.md', 'report.md']
  assert.deepEqual((await handed()).paths, all)
  run = await s.runs.rerun(browser.accountId, run.id, { startedBy: browser.accountId })
  assert.deepEqual((await handed()).paths, all)
  await place(null)
  assert.equal((await s.runs.closedRuns(browser.accountId, [run.id])).size, 1, 'a file that was handed over counts as given')
  run = await s.runs.rerun(browser.accountId, run.id, { startedBy: browser.accountId })
  const shut = await handed()
  assert.deepEqual(shut.paths, ['mine.txt', 'report.md'])
  assert.doesNotMatch(JSON.stringify(shut.spec), /Paylist|Nine/)
  assert.equal(await s.runs.closedRuns(browser.accountId, [run.id]).then(closed => closed.size), 0)
})

for (const ends of ['finishes', 'is lost']) test(`what work on a deleted private issue writes belongs to neither when it ${ends} after its number was given to another issue`, async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const runner = s.runner(await s.pair(browser.accountId))
  const issue = (op: 'put' | 'patch' | 'delete', data?: object) => s.sync(browser, [{ mutationId: crypto.randomUUID(), collection: 'issues', id: 'USED-1', op, ...(data && { data }) }])
  await issue('put', { title: 'Pay' })
  const run = await s.runs.start(browser.accountId, { startedBy: browser.accountId, sessionId: 'ses-1', issueId: 'USED-1', agent: 'claude', message: 'Write a memo' })
  const spec = await runner.claim()
  await issue('patch', { importedPrivate: true })
  await issue('delete')
  s.platform.clock.advance(1000)
  await issue('put', { title: 'Lunch' })
  if (ends === 'finishes') await runner.finish(spec, { 'report.md': '# Memo\n\nNine.\n' })
  else {
    await runner.upload(spec, { 'report.md': '# Memo\n\nNine.\n' }, true)
    s.platform.clock.advance(61_000)
    await s.runs.sweep()
    await s.platform.outbox.drain()
  }
  assert.match(JSON.stringify((await s.doc(browser.accountId, `doc-${run.id}`)).data), /Nine/)
  const { issue: place } = (await s.doc(browser.accountId, `doc-${run.id}`)).data
  assert.deepEqual([place, await s.isClosed(browser.accountId, `doc-${run.id}`)], [null, true])
  assert.equal((await s.records.issue(browser.accountId, 'USED-1'))?.document ?? null, null)
  assert.deepEqual((await s.activity(browser.accountId)).filter(a => a['run'] === run.id && a['issue'] === 'USED-1'), [])
  assert.deepEqual((await s.records.list(browser.accountId, 'inbox')).filter(({ data }) => data?.['run'] === run.id).map(({ data }) => data?.['issue'] ?? null), [null])
  await s.runs.start(browser.accountId, { startedBy: browser.accountId, sessionId: 'ses-2', issueId: 'USED-1', agent: 'claude', message: 'Write a menu' })
  assert.doesNotMatch(JSON.stringify(await runner.claim()), /Nine|# Memo|doc-run/)
})

test('a document made for a private issue is not among the other documents, also after that issue is deleted', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const runner = s.runner(await s.pair(browser.accountId))
  const issue = (id: string, op: 'put' | 'delete') => s.sync(browser, [{ mutationId: `${op}-${id}`, collection: 'issues', id, op, ...(op === 'put' && { data: { title: 'Lương', importedPrivate: true, project: null } }) }])
  await issue('SHUT-1', 'put')
  await issue('GONE-1', 'put')
  await s.newDocument(browser, 'doc-main', { title: 'Báo cáo chính', body: BODY })
  await s.newDocument(browser, 'doc-open', { title: 'Thư', body: BODY })
  await s.newDocument(browser, 'doc-shut', { title: 'Lương 1', body: BODY, issue: 'SHUT-1' })
  await s.newDocument(browser, 'doc-gone', { title: 'Lương 2', body: BODY, issue: 'GONE-1' })
  await issue('GONE-1', 'delete')
  await s.sync(browser, [{ mutationId: 'ses-ref', collection: 'agentSessions', id: 'ses-ref', op: 'put', data: { title: 'Tham khảo', document: 'doc-open' } }])
  for (const id of ['doc-open', 'doc-shut', 'doc-gone']) await s.runs.linkDocument(browser.accountId, 'ses-ref', id)
  await startWork(s, browser, { sessionId: 'ses-ref', documentId: 'doc-main', message: 'Tóm tắt' })
  const spec = await runner.claim()
  assert.deepEqual(spec.inputs.map(i => i.path), ['report.md', 'reference/Thư.md'])
  assert.doesNotMatch(spec.prompt, /Lương/)
})

test('slides that are asked for beside slides of a private issue are made as new ones', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const runner = s.runner(await s.pair(browser.accountId))
  await s.sync(browser, [{ mutationId: 'put-SHUT-1', collection: 'issues', id: 'SHUT-1', op: 'put', data: { title: 'Lương', importedPrivate: true, project: null } }])
  await s.newDocument(browser, 'doc-main', { title: 'Báo cáo chính', body: BODY })
  await s.newDocument(browser, 'deck-shut', { kind: 'deck', title: 'Lương 1', body: [], slides: SLIDES, issue: 'SHUT-1' })
  await s.sync(browser, [{ mutationId: 'ses-ref', collection: 'agentSessions', id: 'ses-ref', op: 'put', data: { title: 'Tham khảo', document: 'deck-shut' } }])
  const run = await startWork(s, browser, { sessionId: 'ses-ref', documentId: 'doc-main', message: 'Làm slide' })
  const spec = await runner.claim()
  assert.doesNotMatch(spec.prompt, /Lương/)
  await runner.finish(spec, { 'deck.json': DECK_JSON })
  assert.equal((await s.doc(browser.accountId, `deck-${run.id}`)).data['kind'], 'deck')
})

test('other documents of the work item go to reference/ under safe distinct names, most recent first and at most five, and the rules say when some were left out', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const runner = s.runner(await s.pair(browser.accountId))
  await s.newDocument(browser, 'doc-main', { title: 'Báo cáo chính', body: BODY })
  const titles = ['Ghi chú', '../Ghi chú', 'Ghi chú', 'Kế hoạch: quý 2?', 'Thư', 'Biên bản']
  for (const [i, title] of titles.entries()) await s.newDocument(browser, `doc-ref-${i}`, { title, body: [p(`r${i}`, `Nội dung ${i}.`)] })
  await s.newDocument(browser, 'doc-gone', { title: 'Đã xoá', body: BODY })
  await s.sync(browser, [{ mutationId: 'ses-ref', collection: 'agentSessions', id: 'ses-ref', op: 'put', data: { title: 'Tham khảo', document: 'doc-ref-0' } }])
  assert.deepEqual((await s.runs.session(browser.accountId, 'ses-ref'))?.documentIds, ['doc-ref-0'])
  for (const id of ['doc-ref-0', 'doc-gone', 'doc-ref-1', 'doc-ref-2', 'doc-ref-3', 'doc-ref-4', 'doc-ref-5']) await s.runs.linkDocument(browser.accountId, 'ses-ref', id)
  await s.runs.linkDocument(browser.accountId, 'ses-ref', 'doc-ref-0')
  assert.deepEqual((await sessionOf(s, browser.accountId, 'ses-ref'))['documents'], ['doc-ref-0', 'doc-gone', 'doc-ref-1', 'doc-ref-2', 'doc-ref-3', 'doc-ref-4', 'doc-ref-5'])
  const [refused] = await s.sync(browser, [{ mutationId: 'ses-ref-2', collection: 'agentSessions', id: 'ses-ref', op: 'patch', data: { documents: [] } }])
  assert.equal(refused?.status, 'refused')
  await s.sync(browser, [{ mutationId: 'gone', collection: 'documents', id: 'doc-gone', op: 'delete' }])
  await s.runs.linkDocument(browser.accountId, 'ses-ref', 'doc-ref-5', { live: async id => id !== 'doc-gone' })
  assert.deepEqual((await sessionOf(s, browser.accountId, 'ses-ref'))['documents'], ['doc-ref-0', 'doc-ref-1', 'doc-ref-2', 'doc-ref-3', 'doc-ref-4', 'doc-ref-5'])

  await startWork(s, browser, { sessionId: 'ses-ref', documentId: 'doc-main', message: 'Tóm tắt' })
  const spec = await runner.claim()
  assert.deepEqual(spec.inputs.map(i => i.path), ['report.md', 'reference/Biên bản.md', 'reference/Thư.md', 'reference/Kế hoạch quý 2.md', 'reference/Ghi chú.md', 'reference/Ghi chú (2).md'])
  assert.equal(await runner.input(spec, 'reference/Biên bản.md'), 'Nội dung 5.\n')
  assert.match(headOf(spec), /\n1 older document of this work item was left out of reference\/ to keep the folder small\.\n/)
  assert.match(headOf(spec), /This work item has no deck yet\./)
})

test('a finished run says it is still saving its results until its document is made and linked, so no screen shows it done with nothing to open', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const runner = s.runner(await s.pair(browser.accountId))
  const run = await startWork(s, browser, { sessionId: 'ses-saving', title: 'Báo cáo', message: 'Viết báo cáo' })
  const summary = async () => ((await sessionOf(s, browser.accountId, 'ses-saving'))['runs'] as Array<Record<string, unknown>>).find(r => r['id'] === run.id)
  const record = async () => (await s.records.get<string>(browser.accountId, 'agentRuns', run.id))?.data ?? {}
  await runner.finish(await runner.claim(), { 'report.md': '# Báo cáo\n\nNội dung.\n' }, false)
  assert.deepEqual([(await record())['state'], (await record())['saving'], (await summary())?.['saving']], ['done', true, true])
  assert.equal((await s.runs.get(browser.accountId, run.id))?.saving, true)
  assert.equal((await sessionOf(s, browser.accountId, 'ses-saving'))['document'], null)

  await s.platform.outbox.drain()
  assert.equal((await sessionOf(s, browser.accountId, 'ses-saving'))['document'], `doc-${run.id}`)
  assert.deepEqual([(await record())['saving'], 'saving' in ((await summary()) ?? {})], [false, false])

  const plain = await startWork(s, browser, { sessionId: 'ses-plain-answer', title: 'Hỏi', message: 'Trả lời ngắn' })
  const spec = await runner.claim()
  await runner.finish(spec, {}, false)
  assert.equal((await s.runs.get(browser.accountId, plain.id))?.saving, false)
})

test('a run whose results are never confirmed stops saying it is saving after five minutes', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const runner = s.runner(await s.pair(browser.accountId))
  const run = await startWork(s, browser, { sessionId: 'ses-stuck', title: 'Báo cáo', message: 'Viết báo cáo' })
  await runner.finish(await runner.claim(), { 'notes.txt': 'x' }, false)
  assert.equal((await s.runs.get(browser.accountId, run.id))?.saving, true)
  s.platform.clock.advance(5 * 60_000 - 1000)
  for (let i = 0; i < 5; i++) await s.runs.sweep()
  assert.equal((await s.runs.get(browser.accountId, run.id))?.saving, true)
  s.platform.clock.advance(2000)
  for (let i = 0; i < 5; i++) await s.runs.sweep()
  assert.equal((await s.runs.get(browser.accountId, run.id))?.saving, false)
})

const keptShape = (v: { n?: unknown; reason?: unknown; kept?: unknown }) => [v.n, v.reason, v.kept]

test('every version summary says whether someone chose to keep it, in the save result, the list and the synced record', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  await s.newDocument(browser, 'doc-k', { title: 'Báo cáo', body: BODY })
  const synced = async (n: number) => (await s.records.get(browser.accountId, VERSIONS_COLLECTION, versionRecordId('doc-k', n)))?.data ?? {}

  const auto = await s.save(browser, 'doc-k', { requestId: 'k-auto', baseRev: 1, body: TAB_A })
  s.platform.clock.advance(60_000)
  const chosen = await s.save(browser, 'doc-k', { requestId: 'k-click', baseRev: 2, body: TAB_B, newVersion: true })
  assert.deepEqual(keptShape(auto.version), [2, 'saved', false])
  assert.deepEqual(keptShape(chosen.version), [3, 'saved', true])
  const listed = await s.versions(browser, 'doc-k')
  assert.deepEqual(listed.map(keptShape), [[3, 'saved', true], [2, 'saved', false], [1, 'saved', false]])
  assert.deepEqual(keptShape(await s.version(browser, 'doc-k', 3)), [3, 'saved', true])
  assert.deepEqual(keptShape(await synced(2)), [2, 'saved', false])
  assert.deepEqual(keptShape(await synced(3)), [3, 'saved', true])
})

test('Save version on an autosave that already holds every edit keeps that version and the synced record says so at once', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  await s.newDocument(browser, 'doc-m', { title: 'Báo cáo', body: BODY })
  const auto = await s.save(browser, 'doc-m', { requestId: 'm-auto', baseRev: 1, body: TAB_A })
  assert.deepEqual([auto.version.n, auto.version.kept], [2, false])
  const unkept = await s.records.get(browser.accountId, VERSIONS_COLLECTION, versionRecordId('doc-m', 2))
  assert.equal(unkept?.data?.['kept'], false)

  s.platform.clock.advance(60_000)
  const chosen = await s.save(browser, 'doc-m', { requestId: 'm-click', baseRev: 2, body: TAB_A, newVersion: true })
  assert.deepEqual([chosen.status, chosen.rev, chosen.version.n, chosen.version.reason, chosen.version.kept], ['saved', 2, 2, 'saved', true])
  const nowKept = await s.records.get(browser.accountId, VERSIONS_COLLECTION, versionRecordId('doc-m', 2))
  assert.deepEqual([nowKept?.data?.['n'], nowKept?.data?.['reason'], nowKept?.data?.['kept']], [2, 'saved', true])
  assert.deepEqual((await s.versions(browser, 'doc-m')).map(v => [v.n, v.kept]), [[2, true], [1, false]])
  assert.equal((await s.doc(browser.accountId, 'doc-m')).rev, 2)
})

test('a person can save a chart that has no data yet, and the deck keeps it', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  await s.newDocument(browser, 'deck-empty', { kind: 'deck', title: 'Slide', slides: SLIDES })
  const empty = { id: 's2', layout: 'chart', title: 'Doanh thu', body: '', notes: '', source: '', chart: { label: '', unit: '', series: [] } }
  const saved = await s.save(browser, 'deck-empty', { requestId: 'empty-chart', baseRev: 1, slides: [...SLIDES, empty] })
  assert.equal(saved.status, 'saved')
  assert.deepEqual((await s.doc(browser.accountId, 'deck-empty')).data['slides'], [...SLIDES, empty])
})

test('Legan can edit a deck that holds a person’s empty chart, but cannot hand back a new or changed empty chart', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const runner = s.runner(await s.pair(browser.accountId))
  const empty = { id: 's2', layout: 'chart', title: 'Doanh thu', body: '', notes: '', source: '', chart: { label: 'Doanh thu', unit: 'tỷ', series: [] } }
  await s.newDocument(browser, 'deck-empty', { kind: 'deck', title: 'Kế hoạch', body: [], slides: [...SLIDES, empty] })

  await s.ask(browser, 'deck-empty')
  const kept = await runner.claim()
  const given = JSON.parse(await runner.input(kept, 'deck.json')) as { slides: unknown[] }
  await runner.finish(kept, { 'deck.json': JSON.stringify({ slides: [...given.slides, { layout: 'section', title: 'Phần mới' }] }) })
  const now = await s.doc(browser.accountId, 'deck-empty')
  assert.equal(now.data['updatedBy'], 'legan')
  assert.deepEqual((now.data['slides'] as Array<{ id: string }>).slice(0, 2), [...SLIDES, empty])

  for (const slides of [
    [...SLIDES, empty, { layout: 'chart', title: 'Mới', chart: { label: 'x', unit: '', series: [] } }],
    [...SLIDES, { ...empty, chart: { label: 'Lợi nhuận', unit: 'tỷ', series: [] } }],
  ]) {
    const rev = (await s.doc(browser.accountId, 'deck-empty')).rev
    await s.ask(browser, 'deck-empty')
    await runner.finish(await runner.claim(), { 'deck.json': JSON.stringify({ slides }) })
    assert.equal((await s.doc(browser.accountId, 'deck-empty')).rev, rev)
  }
})

test('the server takes a copy of a deck as the page makes it, and none that brings the permission or the date of the original', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const { id, ...copy } = JSON.parse(readFileSync(new URL('./testing/deckCopy.json', import.meta.url), 'utf8')) as { id: string }
  const put = async (name: string, more: object = {}) => (await s.sync(browser, [{ mutationId: `m-${name}`, collection: 'documents', id: name, op: 'put', data: { ...copy, team: undefined, owner: browser.accountId, updatedBy: browser.accountId, ...more } }]))[0]?.status
  assert.equal(await put(id), 'applied')
  assert.equal(await put('with-date', { agentWords: '2027-01-15T09:00:00.000Z' }), 'refused')
  assert.equal(await put('with-web', { web: { by: browser.accountId, at: '2027-01-15T09:00:00.000Z' } }), 'refused')
})
