import assert from 'node:assert/strict'
import { test } from 'node:test'
import JSZip from 'jszip'
import type { AccountId } from '../../platform/index.ts'
import { inThisOrder, secondIn } from '../../platform/testing/index.ts'
import { testSignIn } from '../identity/index.ts'
import { type RunView } from '../runs/index.ts'
import { WORKSPACE_LIMITS } from '../workspace/index.ts'
import { readPdf } from './fixtures.testkit.ts'
import type { VersionSummary } from './versions.ts'
import { BODY, everyPart, p, pdfText, sessionOf, setup, SLIDES, startWork, TAB_A, TAB_B } from './testing/documents.ts'

test('the sync routes keep body and slides strict: two saves from the same base, the second is a conflict and nothing is written over', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  await s.newDocument(browser, 'doc-1', { title: 'Báo cáo', body: BODY })
  await s.newDocument(browser, 'deck-1', { kind: 'deck', title: 'Kế hoạch', body: [], slides: SLIDES })

  const [first] = await s.sync(browser, [{ mutationId: 'a-1', collection: 'documents', id: 'doc-1', op: 'patch', baseRev: 1, data: { body: TAB_A } }])
  const [second] = await s.sync(browser, [{ mutationId: 'b-1', collection: 'documents', id: 'doc-1', op: 'patch', baseRev: 1, data: { body: TAB_B } }])
  assert.equal(first?.status, 'applied')
  assert.equal(second?.status, 'conflict')
  const [blind] = await s.sync(browser, [{ mutationId: 'c-1', collection: 'documents', id: 'doc-1', op: 'patch', data: { body: TAB_B } }])
  assert.equal(blind?.status, 'conflict')
  const [titleOnly] = await s.sync(browser, [{ mutationId: 'd-1', collection: 'documents', id: 'doc-1', op: 'patch', data: { title: 'Báo cáo mới' } }])
  assert.equal(titleOnly?.status, 'applied')
  assert.deepEqual((await s.doc(browser.accountId, 'doc-1')).data['body'], TAB_A)

  const moved = [{ ...SLIDES[0], title: 'Đổi tên' }]
  const [deckA] = await s.sync(browser, [{ mutationId: 'a-2', collection: 'documents', id: 'deck-1', op: 'patch', baseRev: 1, data: { slides: moved } }])
  const [deckB] = await s.sync(browser, [{ mutationId: 'b-2', collection: 'documents', id: 'deck-1', op: 'patch', baseRev: 1, data: { slides: [] } }])
  assert.deepEqual([deckA?.status, deckB?.status], ['applied', 'conflict'])
  assert.deepEqual((await s.doc(browser.accountId, 'deck-1')).data['slides'], moved)

  const [forged] = await s.sync(browser, [{ mutationId: 'v-1', collection: 'documentVersions', id: 'x', op: 'put', data: { n: 1 } }])
  assert.equal(forged?.status, 'refused')
})

test('two tabs save from the same base: the first wins, the second is kept as a conflict version, and a resent save changes nothing', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  await s.newDocument(browser, 'doc-1', { title: 'Báo cáo', body: BODY })

  const a = await s.save(browser, 'doc-1', { requestId: 'tab-a-1', baseRev: 1, body: TAB_A })
  const b = await s.save(browser, 'doc-1', { requestId: 'tab-b-1', baseRev: 1, body: TAB_B })
  assert.equal(a.status, 'saved')
  assert.equal(a.rev, 2)
  assert.equal(b.status, 'conflict')
  assert.equal(b.rev, 2)
  assert.deepEqual([b.version.reason, b.version.applied, b.version.rev, b.version.by], ['conflict', false, 1, browser.accountId])
  const now = await s.doc(browser.accountId, 'doc-1')
  assert.deepEqual(now.data['body'], TAB_A)
  assert.equal(now.data['updatedBy'], browser.accountId)
  assert.equal(now.data['updatedAt'], s.platform.clock.now().toISOString())

  assert.deepEqual((await s.versions(browser, 'doc-1')).map(v => [v.n, v.reason, v.rev, v.applied]), [[3, 'conflict', 1, false], [2, 'saved', 2, true], [1, 'saved', 1, true]])
  assert.deepEqual((await s.version(browser, 'doc-1', 3)).body, TAB_B)
  assert.deepEqual((await s.version(browser, 'doc-1', 1)).body, BODY)

  assert.deepEqual(await s.save(browser, 'doc-1', { requestId: 'tab-b-1', baseRev: 1, body: TAB_B }), b)
  assert.deepEqual(await s.save(browser, 'doc-1', { requestId: 'tab-a-1', baseRev: 1, body: TAB_A }), a)
  assert.equal((await s.versions(browser, 'doc-1')).length, 3)
  assert.equal((await s.doc(browser.accountId, 'doc-1')).rev, 2)
  const mirrored = (await s.records.list(browser.accountId, 'documentVersions')).map(r => r.data?.['n']).toSorted()
  assert.deepEqual(mirrored, [1, 2, 3])
  assert.equal((await s.records.list<string>(browser.accountId, 'documentVersions'))[0]?.data?.['body'], undefined)

  const bad = await s.call(browser, 'POST', '/api/documents/doc-1/save', { requestId: 'tab-a-bad', baseRev: 2, body: [{ type: 'p', id: 'x' }] })
  assert.equal(bad.status, 400)
  const wrongKind = await s.call(browser, 'POST', '/api/documents/doc-1/save', { requestId: 'tab-a-deck', baseRev: 2, slides: SLIDES })
  assert.equal(wrongKind.status, 400)
})

test('a save with a title over the limit stores the text and cuts the repaired title, in the document and its version alike', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  await s.newDocument(browser, 'doc-1', { title: 'Memo', body: BODY })
  const title = `${'a'.repeat(498)}\0😀 and more`
  assert.equal((await s.save(browser, 'doc-1', { requestId: 'long-1', baseRev: 1, title, body: TAB_A })).status, 'saved')
  const saved = await s.doc(browser.accountId, 'doc-1')
  assert.deepEqual([saved.data['title'], saved.data['body']], [`${'a'.repeat(498)}😀`, TAB_A])
  assert.equal((await s.versions(browser, 'doc-1'))[0]?.title, saved.data['title'])
  const count = (await s.versions(browser, 'doc-1')).length
  await s.save(browser, 'doc-1', { requestId: 'long-2', baseRev: saved.rev, title, body: TAB_A, newVersion: true })
  assert.deepEqual([(await s.doc(browser.accountId, 'doc-1')).rev, (await s.versions(browser, 'doc-1')).length], [saved.rev, count])
})

test('a longer title that a document already has stays when its text is saved with it', async t => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const title = 'a'.repeat(620)
  const { titleChars } = WORKSPACE_LIMITS
  t.after(() => void (WORKSPACE_LIMITS.titleChars = titleChars))
  WORKSPACE_LIMITS.titleChars = title.length
  await s.newDocument(browser, 'doc-1', { title, body: BODY })
  WORKSPACE_LIMITS.titleChars = titleChars
  assert.equal((await s.save(browser, 'doc-1', { requestId: 'kept-1', baseRev: 1, title, body: TAB_A })).status, 'saved')
  const saved = await s.doc(browser.accountId, 'doc-1')
  assert.deepEqual([saved.data['title'], saved.data['body']], [title, TAB_A])
  assert.equal((await s.versions(browser, 'doc-1'))[0]?.title, title)
})

test('Save version adds a version when something changed since the last one, answers the last one when nothing did, and later saves never fold into it', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  await s.newDocument(browser, 'doc-1', { title: 'Báo cáo', body: BODY })
  await s.newDocument(browser, 'deck-1', { kind: 'deck', title: 'Slide', slides: SLIDES })

  await s.save(browser, 'doc-1', { requestId: 'auto-1', baseRev: 1, body: TAB_A })
  s.platform.clock.advance(60_000)
  const clicked = await s.save(browser, 'doc-1', { requestId: 'click-1', baseRev: 2, body: [...TAB_A, p('b8', 'Chốt.')], newVersion: true })
  assert.deepEqual([clicked.status, clicked.version.n, clicked.rev], ['saved', 3, 3])
  s.platform.clock.advance(60_000)
  const later = await s.save(browser, 'doc-1', { requestId: 'auto-2', baseRev: 3, body: TAB_B })
  assert.equal(later.version.n, 4)
  s.platform.clock.advance(60_000)
  const grouped = await s.save(browser, 'doc-1', { requestId: 'auto-3', baseRev: 4, body: [...TAB_B, p('b9', 'Thêm.')] })
  assert.equal(grouped.version.n, 4)
  assert.deepEqual((await s.versions(browser, 'doc-1')).map(v => [v.n, v.rev]), [[4, 5], [3, 3], [2, 2], [1, 1]])

  const same = await s.save(browser, 'doc-1', { requestId: 'click-2', baseRev: 5, body: [...TAB_B, p('b9', 'Thêm.')], newVersion: true })
  const twice = await s.save(browser, 'doc-1', { requestId: 'click-3', baseRev: 5, body: [...TAB_B, p('b9', 'Thêm.')], newVersion: true })
  assert.deepEqual([same.status, same.rev, same.version.n, twice.version.n], ['saved', 5, 4, 4])
  assert.deepEqual(await s.save(browser, 'doc-1', { requestId: 'click-2', baseRev: 5, body: [...TAB_B, p('b9', 'Thêm.')], newVersion: true }), same)
  s.platform.clock.advance(60_000)
  const changedLater = await s.save(browser, 'doc-1', { requestId: 'auto-4', baseRev: 5, body: [p('z', 'Khác hẳn.')] })
  assert.equal(changedLater.version.n, 5)
  assert.deepEqual((await s.version(browser, 'doc-1', 4)).body, [...TAB_B, p('b9', 'Thêm.')])
  assert.equal((await s.versions(browser, 'doc-1')).length, 5)

  const slides = [{ ...SLIDES[0], title: 'Kế hoạch quý 2' }]
  await s.save(browser, 'deck-1', { requestId: 'deck-auto', baseRev: 1, slides })
  const first = await s.save(browser, 'deck-1', { requestId: 'deck-click-1', baseRev: 2, slides, newVersion: true })
  const second = await s.save(browser, 'deck-1', { requestId: 'deck-click-2', baseRev: 2, slides, newVersion: true })
  assert.deepEqual([first.version.n, second.version.n, second.rev], [2, 2, 2])
  assert.equal((await s.versions(browser, 'deck-1')).length, 2)
  assert.equal((await s.call(browser, 'POST', '/api/documents/deck-1/save', { requestId: 'deck-bad', baseRev: 2, slides, newVersion: 'yes' })).status, 400)
})

test('opening a document or touching it without changing content or title keeps no copy; a title change or a content change does', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  await s.newDocument(browser, 'doc-1', { title: 'Báo cáo', body: BODY })
  const saved = await s.save(browser, 'doc-1', { requestId: 's1', baseRev: 1, body: TAB_A, newVersion: true })
  assert.deepEqual((await s.versions(browser, 'doc-1')).map(v => [v.n, v.reason]), [[2, 'saved'], [1, 'saved']])

  const stamp = async (id: string, data: Record<string, unknown>) => {
    const [result] = await s.sync(browser, [{ mutationId: id, collection: 'documents', id: 'doc-1', op: 'patch', data }])
    assert.equal(result?.status, 'applied')
    return (await s.doc(browser.accountId, 'doc-1')).rev
  }
  await stamp('open-1', { viewed: { [browser.accountId]: s.platform.clock.now().toISOString() } })
  const rev = await stamp('touch-1', { touched: s.platform.clock.now().toISOString() })
  assert.ok(rev > saved.rev)
  s.platform.clock.advance(20 * 60_000)
  const opened = await s.save(browser, 'doc-1', { requestId: 's2', baseRev: rev, body: TAB_A, newVersion: true })
  assert.deepEqual([opened.status, opened.version.n, opened.rev], ['saved', 2, rev])
  const autosave = await s.save(browser, 'doc-1', { requestId: 's3', baseRev: rev, body: TAB_A })
  assert.equal(autosave.version.n, 2)
  assert.equal((await s.versions(browser, 'doc-1')).length, 2)

  const renamed = await s.save(browser, 'doc-1', { requestId: 's4', baseRev: rev, title: 'Báo cáo quý 1', body: TAB_A, newVersion: true })
  assert.deepEqual([renamed.version.n, renamed.version.title], [3, 'Báo cáo quý 1'])
  const syncedRev = await stamp('rename-2', { title: 'Báo cáo cuối' })
  assert.deepEqual((await s.versions(browser, 'doc-1')).map(v => [v.n, v.title]), [[3, 'Báo cáo quý 1'], [2, 'Báo cáo'], [1, 'Báo cáo']])
  const afterRename = await s.save(browser, 'doc-1', { requestId: 's5', baseRev: syncedRev, body: TAB_A, newVersion: true })
  assert.deepEqual([afterRename.version.n, afterRename.version.title], [4, 'Báo cáo cuối'])
  assert.deepEqual((await s.versions(browser, 'doc-1')).map(v => [v.n, v.title]), [[4, 'Báo cáo cuối'], [3, 'Báo cáo quý 1'], [2, 'Báo cáo'], [1, 'Báo cáo']])

  const viewedRev = await stamp('open-2', { viewed: { [browser.accountId]: s.platform.clock.now().toISOString() } })
  const changed = await s.save(browser, 'doc-1', { requestId: 's6', baseRev: viewedRev, body: TAB_B, newVersion: true })
  assert.deepEqual([changed.version.n, changed.rev > viewedRev], [5, true])
  assert.deepEqual((await s.versions(browser, 'doc-1')).map(v => v.reason), ['saved', 'saved', 'saved', 'saved', 'saved'])

  const stale = await s.save(browser, 'doc-1', { requestId: 's7', baseRev: viewedRev, body: TAB_B })
  assert.deepEqual([stale.status, stale.version.n, stale.version.reason, stale.version.applied], ['conflict', 6, 'conflict', false])
  assert.deepEqual((await s.version(browser, 'doc-1', 6)).body, TAB_B)
})

test('saves by one person within ten minutes update one version, later saves add one, and a restore keeps what it replaced', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  await s.newDocument(browser, 'doc-1', { title: 'Báo cáo', body: BODY })

  await s.save(browser, 'doc-1', { requestId: 'r1', baseRev: 1, body: TAB_A })
  s.platform.clock.advance(60_000)
  const second = await s.save(browser, 'doc-1', { requestId: 'r2', baseRev: 2, body: [...TAB_A, p('b5', 'Thêm.')] })
  assert.equal(second.version.n, 2)
  s.platform.clock.advance(10 * 60_000)
  const third = await s.save(browser, 'doc-1', { requestId: 'r3', baseRev: 3, body: TAB_B })
  assert.equal(third.version.n, 3)
  assert.deepEqual((await s.versions(browser, 'doc-1')).map(v => [v.n, v.rev]), [[3, 4], [2, 3], [1, 1]])

  const [typed] = await s.sync(browser, [{ mutationId: 'typed', collection: 'documents', id: 'doc-1', op: 'patch', baseRev: 4, data: { title: 'Báo cáo đã đổi tên', body: [p('t', 'Gõ qua sync.')] } }])
  assert.equal(typed?.status, 'applied')
  const restored = await s.ok<{ status: string; rev: number; version: VersionSummary }>(browser, 'POST', '/api/documents/doc-1/versions/1/restore', { requestId: 'restore-1' })
  assert.deepEqual([restored.status, restored.rev, restored.version.reason, restored.version.restoredFrom, restored.version.n], ['restored', 6, 'restore', 1, 5])
  const current = await s.doc(browser.accountId, 'doc-1')
  assert.deepEqual([current.data['title'], current.data['body'], restored.version.title], ['Báo cáo', BODY, 'Báo cáo'])
  const list = await s.versions(browser, 'doc-1')
  assert.deepEqual(list.map(v => [v.n, v.reason, v.rev]), [[5, 'restore', 6], [4, 'saved', 5], [3, 'saved', 4], [2, 'saved', 3], [1, 'saved', 1]])
  const replaced = await s.version(browser, 'doc-1', 4)
  assert.deepEqual([replaced.title, replaced.body], ['Báo cáo đã đổi tên', [p('t', 'Gõ qua sync.')]])

  const again = await s.ok<{ rev: number }>(browser, 'POST', '/api/documents/doc-1/versions/1/restore', { requestId: 'restore-1' })
  assert.equal(again.rev, 6)
  assert.equal((await s.versions(browser, 'doc-1')).length, 5)
  assert.equal((await s.call(browser, 'POST', '/api/documents/doc-1/versions/99/restore', { requestId: 'restore-2' })).status, 404)
})

test('restore checks the revision of an autosave before restoring it', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  await s.newDocument(browser, 'doc-1', { title: 'Draft', body: BODY })
  const saved = await s.save(browser, 'doc-1', { requestId: 'first', baseRev: 1, body: TAB_A })
  const shown = await s.version(browser, 'doc-1', saved.version.n)
  const later = await s.save(browser, 'doc-1', { requestId: 'second', baseRev: saved.rev, title: 'New title', body: TAB_B })
  assert.equal(later.version.n, shown.n)
  assert.notEqual(later.version.rev, shown.rev)
  const path = `/api/documents/doc-1/versions/${shown.n}/restore`
  const before = await s.doc(browser.accountId, 'doc-1')
  const versions = await s.versions(browser, 'doc-1')
  const refused = await s.call(browser, 'POST', path, { requestId: 'restore-old', rev: shown.rev })
  assert.equal(refused.status, 409)
  assert.equal((await refused.json() as { error: { code: string } }).error.code, 'document_changed')
  assert.deepEqual(await s.doc(browser.accountId, 'doc-1'), before)
  assert.deepEqual(await s.versions(browser, 'doc-1'), versions)
  const restored = await s.ok<{ version: VersionSummary }>(browser, 'POST', path, { requestId: 'restore-shown', rev: later.version.rev })
  assert.deepEqual([restored.version.title, restored.version.restoredFrom], ['New title', shown.n])
  assert.deepEqual((await s.doc(browser.accountId, 'doc-1')).data['body'], TAB_B)
})

test('restoring previous text can keep the title the person gave the document', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  await s.newDocument(browser, 'doc-1', { title: 'Draft', body: BODY })
  await s.save(browser, 'doc-1', { requestId: 'edited', baseRev: 1, body: TAB_A })
  const [rename] = await s.sync(browser, [{ mutationId: 'rename', collection: 'documents', id: 'doc-1', op: 'patch', data: { title: 'Current title' } }])
  assert.equal(rename?.status, 'applied')
  const { version } = await s.ok<{ version: VersionSummary }>(browser, 'POST', '/api/documents/doc-1/versions/1/restore', { requestId: 'previous-text', keepTitle: true })
  const { data } = await s.doc(browser.accountId, 'doc-1')
  assert.deepEqual([version.title, data['title'], data['body']], ['Current title', 'Current title', BODY])
})

test('restore fits historical titles and keeps the current title for an untitled version', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  await s.newDocument(browser, 'doc-1', { title: 'Báo cáo', body: BODY })
  await s.save(browser, 'doc-1', { requestId: 'rename', baseRev: 1, title: 'Báo cáo mới', body: BODY })
  const restore = (requestId: string) => s.ok<{ version: VersionSummary }>(browser, 'POST', '/api/documents/doc-1/versions/1/restore', { requestId })
  const title = 'a'.repeat(WORKSPACE_LIMITS.titleChars)
  for (const [stored, expected] of [['', 'Báo cáo mới'], [`${title} more`, title]] as const) {
    await s.platform.db.query('update documents_versions set title = $1 where account_id = $2 and document_id = $3 and n = 1', [stored, browser.accountId, 'doc-1'])
    assert.equal((await restore(`restore-${stored.length}`)).version.title, expected)
    const [record] = await s.records.list(browser.accountId, 'documents')
    assert.deepEqual([record?.data?.['title'], record?.data?.['body']], [expected, BODY])
  }
})

test('another account gets 404 for every document route', async () => {
  const s = await setup()
  const owner = await testSignIn(s.app, s.platform)
  const other = await testSignIn(s.app, s.platform)
  await s.newDocument(owner, 'doc-1', { title: 'Báo cáo', body: BODY })
  await s.save(owner, 'doc-1', { requestId: 'r1', baseRev: 1, body: TAB_A })
  for (const [method, path, body] of [
    ['POST', '/api/documents/doc-1/save', { requestId: 'x1', baseRev: 2, body: TAB_B }],
    ['GET', '/api/documents/doc-1/versions'],
    ['GET', '/api/documents/doc-1/versions/1'],
    ['POST', '/api/documents/doc-1/versions/1/restore', { requestId: 'x2' }],
    ['POST', '/api/documents/doc-1/ask', { requestId: 'x3', sessionId: 'ses-x', message: 'hi', agent: 'claude' }],
    ['GET', '/api/documents/doc-1/export'],
  ] as const) {
    const res = await s.call(other, method, path, body)
    assert.equal(res.status, 404, `${method} ${path}`)
  }
  assert.equal(await s.documents.exportFor(other.accountId, 'doc-1'), null)
  assert.deepEqual((await s.doc(owner.accountId, 'doc-1')).data['body'], TAB_A)
})

test('asking Legan hands it report.md; a result on an unchanged document is applied and the old text becomes a version', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const runner = s.runner(await s.pair(browser.accountId))
  await s.sync(browser, [{ mutationId: 'issue', collection: 'issues', id: 'MKT-1', op: 'put', data: { title: 'Thuê văn phòng', team: 'mkt' } }])
  await s.newDocument(browser, 'doc-1', { title: 'Báo cáo', body: BODY, issue: 'MKT-1' })

  const { run } = await s.ask(browser, 'doc-1')
  assert.equal(run.issueId, 'MKT-1')
  assert.equal(run.documentId, 'doc-1')
  const spec = await runner.claim()
  assert.deepEqual(spec.inputs.map(i => i.path), ['report.md'])
  const markdown = await runner.input(spec, 'report.md')
  assert.equal(markdown, '# Báo cáo thuê văn phòng\n\nĐoạn mở đầu.\n')
  assert.match(spec.prompt, /Viết thêm phần chi phí\./)
  assert.match(spec.prompt, /Edit that file in place and save it as Markdown/)

  await runner.finish(spec, { 'report.md': `${markdown}\n## Chi phí\n\n- Thuê: **20 triệu**/tháng\n` })
  const now = await s.doc(browser.accountId, 'doc-1')
  assert.equal(now.rev, 2)
  assert.equal(now.data['updatedBy'], 'legan')
  const body = now.data['body'] as Array<{ id: string; type: string; text: string; by?: string }>
  assert.deepEqual(body.map(b => [b.type, b.text]), [['h', 'Báo cáo thuê văn phòng'], ['p', 'Đoạn mở đầu.'], ['h', 'Chi phí'], ['li', 'Thuê: 20 triệu/tháng']])
  assert.deepEqual(body.slice(0, 2).map(b => b.id), ['b1', 'b2'])
  assert.deepEqual((await s.versions(browser, 'doc-1')).map(v => [v.n, v.reason, v.by, v.run]), [[2, 'agent', 'legan', run.id], [1, 'saved', null, null]])
  assert.deepEqual((await s.version(browser, 'doc-1', 1)).body, BODY)
  const said = (await s.activity(browser.accountId)).find(a => a['run'] === run.id && a['document'] === 'doc-1')
  assert.equal(said?.['text'], 'Legan updated “Báo cáo”. The earlier text is kept in the document’s history.')
  assert.equal(said?.['issue'], 'MKT-1')
})

test('a result that arrives after someone edited the document is kept as a version, not applied, and the work item says what to do', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const runner = s.runner(await s.pair(browser.accountId))
  await s.newDocument(browser, 'doc-1', { title: 'Báo cáo', body: BODY, issue: 'MKT-2' })
  const { run } = await s.ask(browser, 'doc-1')
  const spec = await runner.claim()
  const saved = await s.save(browser, 'doc-1', { requestId: 'edit-1', baseRev: 1, body: TAB_A })
  assert.equal(saved.status, 'saved')

  await runner.finish(spec, { 'report.md': '# Báo cáo của Legan\n\nNội dung mới.\n' })
  const now = await s.doc(browser.accountId, 'doc-1')
  assert.equal(now.rev, 2)
  assert.deepEqual(now.data['body'], TAB_A)
  const list = await s.versions(browser, 'doc-1')
  assert.deepEqual(list.map(v => [v.n, v.reason, v.rev, v.applied]), [[3, 'agent_not_applied', 1, false], [2, 'saved', 2, true], [1, 'saved', 1, true]])
  assert.deepEqual((await s.version(browser, 'doc-1', 3)).body?.map(b => ('text' in b ? b.text : '')), ['Báo cáo của Legan', 'Nội dung mới.'])
  const said = (await s.activity(browser.accountId)).find(a => a['run'] === run.id && a['document'] === 'doc-1')
  assert.equal(said?.['text'], '“Báo cáo” was edited while Legan worked, so Legan’s version was not applied and nothing was overwritten. It is saved as version 3 in the document’s history: open the history to compare it with the current text and restore it if you want it.')
  assert.equal(said?.['version'], 3)
  assert.equal(list[0]?.why, '“Báo cáo” was edited while Legan worked, so this version was not applied.')
  assert.equal(list[1]?.why, null)

  const [renamed] = await s.sync(browser, [{ mutationId: 'rename-after-legan', collection: 'documents', id: 'doc-1', op: 'patch', data: { title: 'Báo cáo của tôi' } }])
  assert.equal(renamed?.status, 'applied')
  const restored = await s.ok<{ rev: number }>(browser, 'POST', '/api/documents/doc-1/versions/3/restore', { requestId: 'take-legan' })
  assert.equal(restored.rev, 4)
  const chosen = await s.version(browser, 'doc-1', 3)
  const { data } = await s.doc(browser.accountId, 'doc-1')
  assert.equal(data['issue'], 'MKT-2')
  assert.deepEqual([data['title'], data['body']], [chosen.title, chosen.body])
  assert.equal(chosen.title, 'Báo cáo')
})

test('work on a document that is edited while the work waits gets the text as it was when asked, and its result is kept as a version, not applied', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const runner = s.runner(await s.pair(browser.accountId))
  await s.newDocument(browser, 'doc-1', { title: 'Báo cáo', body: BODY })
  const { run } = await s.ask(browser, 'doc-1')
  assert.equal((await s.save(browser, 'doc-1', { requestId: 'edit-1', baseRev: 1, body: TAB_A })).status, 'saved')
  assert.equal((await s.runs.get(browser.accountId, run.id))?.state, 'queued')

  const spec = await runner.claim()
  assert.equal(spec.id, run.id)
  const given = await runner.input(spec, 'report.md')
  assert.match(given, /Đoạn mở đầu\./)
  assert.doesNotMatch(given, /Tab A viết thêm\./)
  await runner.finish(spec, { 'report.md': '# Báo cáo của Legan\n\nNội dung mới.\n' })
  assert.deepEqual((await s.doc(browser.accountId, 'doc-1')).data['body'], TAB_A)
  assert.deepEqual((await s.versions(browser, 'doc-1')).map(v => [v.n, v.reason, v.applied]), [[3, 'agent_not_applied', false], [2, 'saved', true], [1, 'saved', true]])
})

test('a result is applied when only the record changed while Legan worked: a field value, a link, a viewed stamp or the title', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const runner = s.runner(await s.pair(browser.accountId))
  await s.newDocument(browser, 'doc-1', { title: 'Bản ghi nhớ', body: BODY, template: 'legal-memo', fields: { to: '' } })
  await s.newDocument(browser, 'deck-1', { kind: 'deck', title: 'Kế hoạch', body: [], slides: SLIDES })
  for (const [id, data] of [
    ['doc-1', { fields: { to: 'Công ty Mây Đồng' } }],
    ['doc-1', { issue: 'MKT-9' }],
    ['doc-1', { viewed: { [browser.accountId]: '2026-12-18T08:00:00.000Z' } }],
    ['doc-1', { title: 'Bản ghi nhớ pháp lý' }],
    ['deck-1', { viewed: { [browser.accountId]: '2026-12-18T08:00:00.000Z' } }],
  ] as const) {
    const { run } = await s.ask(browser, id)
    const spec = await runner.claim()
    const before = await s.doc(browser.accountId, id)
    const [touched] = await s.sync(browser, [{ mutationId: `touch-${run.id}`, collection: 'documents', id, op: 'patch', baseRev: before.rev, data }])
    assert.equal(touched?.status, 'applied')
    const result: Record<string, string> = id === 'deck-1'
      ? { 'deck.json': JSON.stringify({ slides: [...SLIDES, { layout: 'section', title: `Phần ${run.id}` }] }) }
      : { 'report.md': `${await runner.input(spec, 'report.md')}\nĐoạn ${run.id}.\n` }
    await runner.finish(spec, result)
    const now = await s.doc(browser.accountId, id)
    assert.equal(now.data['updatedBy'], 'legan', JSON.stringify(data))
    for (const [key, value] of Object.entries(data)) assert.deepEqual(now.data[key], value)
    const [latest] = await s.versions(browser, id)
    assert.deepEqual([latest?.reason, latest?.run, latest?.applied, latest?.why], ['agent', run.id, true, null])
  }
  const body = (await s.doc(browser.accountId, 'doc-1')).data['body'] as Array<{ text: string }>
  assert.equal(body.filter(b => b.text.startsWith('Đoạn run_')).length, 4)
})

test('a broken deck.json applies nothing and the work item lists its problems; delivering the result twice changes nothing more', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const runner = s.runner(await s.pair(browser.accountId))
  await s.newDocument(browser, 'deck-1', { kind: 'deck', title: 'Kế hoạch quý 1', body: [], slides: SLIDES })
  const { run } = await s.ask(browser, 'deck-1', { issueId: 'MKT-3' })
  const spec = await runner.claim()
  assert.deepEqual(spec.inputs.map(i => i.path), ['deck.json'])
  assert.deepEqual(JSON.parse(await runner.input(spec, 'deck.json')), { slides: SLIDES })
  assert.match(spec.prompt, /The slide deck is the file deck\.json/)

  const broken = { slides: [...SLIDES, { layout: 'chart', title: 'Doanh thu', chart: { label: 'Doanh thu', unit: 'tỷ', series: [] } }, { layout: 'twoColumn' }] }
  await runner.finish(spec, { 'deck.json': JSON.stringify(broken) })
  const now = await s.doc(browser.accountId, 'deck-1')
  assert.equal(now.rev, 1)
  assert.deepEqual(now.data['slides'], SLIDES)
  assert.deepEqual(await s.ok(browser, 'GET', '/api/documents/deck-1/versions'), { versions: [] })
  const said = (await s.activity(browser.accountId)).filter(a => a['run'] === run.id && a['document'] === 'deck-1')
  assert.equal(said.length, 1)
  assert.equal(said[0]?.['text'], [
    'Legan’s changes to “Kế hoạch quý 1” were not applied, because deck.json has problems:',
    '- slide 2: chart series needs at least one point',
    '- slide 3: columns must hold exactly two columns, not 0',
    'Ask Legan to fix deck.json, or make the change yourself. The file is attached.',
  ].join('\n'))
  assert.deepEqual((said[0]?.['attach'] as Array<{ path: string }> | undefined)?.map(f => f.path), ['deck.json'])

  const seq = async () => (await s.records.changesSince(browser.accountId, 0)).resync ? -1 : ((await s.records.changesSince(browser.accountId, 0)) as { seq: number }).seq
  const before = await seq()
  assert.equal(await s.redeliver(browser.accountId, run), 1)
  assert.equal(await seq(), before)
})

type Told = { id: string; runId?: string; type: string; body?: string; attach?: { fileId: string; name: string }[] }
const toldIn = async (s: Awaited<ReturnType<typeof setup>>, accountId: AccountId, sessionId: string, runId: string) =>
  ((await sessionOf(s, accountId, sessionId))['activities'] as Told[]).filter(a => a.runId === runId && a.type === 'response' && a.id.startsWith(`${runId}-document`))
const BROKEN = JSON.stringify({ slides: [...SLIDES, { layout: 'twoColumn' }] })
const BROKEN_WORDS = [
  'Legan’s changes to “Kế hoạch quý 1” were not applied, because deck.json has a problem:',
  '- slide 2: columns must hold exactly two columns, not 0',
  'Ask Legan to fix deck.json, or make the change yourself.',
].join('\n')

async function withDeck() {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const runner = s.runner(await s.pair(browser.accountId))
  await s.newDocument(browser, 'deck-1', { kind: 'deck', title: 'Kế hoạch quý 1', body: [], slides: SLIDES })
  return { s, browser, runner }
}

test('without a work item, the conversation says why a deck was not changed and carries the file, once for each run', async () => {
  const { s, browser, runner } = await withDeck()
  const { run } = await s.ask(browser, 'deck-1', { sessionId: 'ses-why' })
  await runner.finish(await runner.claim(), { 'deck.json': BROKEN })
  const told = await toldIn(s, browser.accountId, 'ses-why', run.id)
  assert.deepEqual(told.map(a => [a.body, a.attach?.map(f => f.name)]), [[`${BROKEN_WORDS} The file is attached.`, ['deck.json']]])
  const file = await s.app.request(`/api/files/${told[0]?.attach?.[0]?.fileId}`, { headers: browser.headers })
  assert.equal(await file.text(), BROKEN)
  assert.deepEqual((await s.activity(browser.accountId)).filter(a => a['run'] === run.id), [])

  await s.redeliver(browser.accountId, run)
  assert.deepEqual(await toldIn(s, browser.accountId, 'ses-why', run.id), told)

  const again = (await s.ok<{ run: RunView }>(browser, 'POST', `/api/runs/${run.id}/rerun`, { requestId: 'why-again' })).run
  await runner.finish(await runner.claim(), { 'deck.json': BROKEN })
  assert.deepEqual(await toldIn(s, browser.accountId, 'ses-why', run.id), told)
  assert.equal((await toldIn(s, browser.accountId, 'ses-why', again.id)).length, 1)
})

test('what Legan says about a result is not part of the next prompt', async () => {
  const { s, browser, runner } = await withDeck()
  const { run } = await s.ask(browser, 'deck-1', { sessionId: 'ses-next' })
  await runner.finish(await runner.claim(), { 'deck.json': BROKEN })
  assert.equal((await toldIn(s, browser.accountId, 'ses-next', run.id)).length, 1)
  await s.sync(browser, [{ mutationId: 'gone', collection: 'documents', id: 'deck-1', op: 'delete' }])
  await startWork(s, browser, { sessionId: 'ses-next', message: 'Còn gì nữa không?' })
  const { prompt } = await runner.claim()
  assert.match(prompt, /Viết thêm phần chi phí\.[\s\S]*Xong\.[\s\S]*Còn gì nữa không\?/)
  assert.doesNotMatch(prompt, /were not applied|must hold exactly two columns|Kế hoạch quý 1/)
})

test('without a work item, the conversation says why a new deck did not appear', async () => {
  const { s, browser, runner } = await withDeck()
  const run = await startWork(s, browser, { sessionId: 'ses-new', message: 'Tóm tắt kế hoạch' })
  await runner.finish(await runner.claim(), { 'deck.json': BROKEN })
  assert.deepEqual((await toldIn(s, browser.accountId, 'ses-new', run.id)).map(a => [a.body?.split('\n')[0], a.attach?.length]), [['Legan’s deck was not created, because deck.json has a problem:', 1]])
})

test('the conversation says that a file is attached only when the file is still there', async () => {
  const { s, browser, runner } = await withDeck()
  const { run } = await s.ask(browser, 'deck-1', { sessionId: 'ses-gone' })
  await runner.finish(await runner.claim(), { 'deck.json': BROKEN }, false)
  const [file] = (await s.runs.get(browser.accountId, run.id))?.files ?? []
  assert.ok(file)
  await s.files.remove(browser.accountId, file.fileId)
  await s.platform.outbox.drain()
  assert.deepEqual((await toldIn(s, browser.accountId, 'ses-gone', run.id)).map(a => [a.body, a.attach]), [[[
    'Legan’s changes to “Kế hoạch quý 1” were not applied, because deck.json has a problem:',
    '- deck.json: is gone from the file store',
    'Ask Legan to fix deck.json, or make the change yourself.',
  ].join('\n'), undefined]])
})

test('without a work item, the files a conversation gets are looked up on the connection that writes there', async () => {
  const { s, browser, runner } = await withDeck()
  for (const [sessionId, gone, file] of [['ses-one-broken', false, BROKEN], ['ses-one-deleted', true, JSON.stringify({ slides: SLIDES })]] as const) {
    const { run } = await s.ask(browser, 'deck-1', { sessionId })
    const spec = await runner.claim()
    if (gone) await s.sync(browser, [{ mutationId: 'gone', collection: 'documents', id: 'deck-1', op: 'delete' }])
    await runner.finish(spec, { 'deck.json': file }, false)
    assert.deepEqual(await secondIn(s, () => s.platform.outbox.drain()), [])
    assert.deepEqual((await toldIn(s, browser.accountId, sessionId, run.id)).map(a => a.attach?.map(f => f.name)), [['deck.json']])
  }
})

test('without a work item, the conversation says when a text was edited or deleted while Legan worked', async () => {
  const { s, browser, runner } = await withDeck()
  await s.newDocument(browser, 'doc-1', { title: 'Báo cáo', body: BODY })
  const edited = (await s.ask(browser, 'doc-1', { sessionId: 'ses-edited' })).run
  const spec = await runner.claim()
  await s.save(browser, 'doc-1', { requestId: 'person', baseRev: 1, body: TAB_A })
  await runner.finish(spec, { 'report.md': '# Khác\n\nLegan viết lại.\n' })
  const kept = (await s.versions(browser, 'doc-1')).find(v => v.reason === 'agent_not_applied')
  assert.deepEqual((await toldIn(s, browser.accountId, 'ses-edited', edited.id)).map(a => [a.body, a.attach]), [[
    `“Báo cáo” was edited while Legan worked, so Legan’s version was not applied and nothing was overwritten. It is saved as version ${kept?.n} in the document’s history: open the history to compare it with the current text and restore it if you want it.`, undefined,
  ]])

  const deleted = (await s.ask(browser, 'doc-1', { sessionId: 'ses-deleted' })).run
  const last = await runner.claim()
  await s.sync(browser, [{ mutationId: 'gone', collection: 'documents', id: 'doc-1', op: 'delete' }])
  await runner.finish(last, { 'report.md': '# Khác\n' })
  assert.deepEqual((await toldIn(s, browser.accountId, 'ses-deleted', deleted.id)).map(a => [a.body, a.attach?.map(f => f.name)]), [[
    'Legan finished, but the document was deleted while it worked, so its changes were not applied. The file is attached.', ['report.md'],
  ]])
})

test('with a work item, the comment and the conversation both say once why a deck was not changed, and a change that was applied is not explained', async () => {
  const { s, browser, runner } = await withDeck()
  const { run } = await s.ask(browser, 'deck-1', { issueId: 'MKT-3', sessionId: 'ses-issue' })
  await runner.finish(await runner.claim(), { 'deck.json': BROKEN })
  const comments = (await s.activity(browser.accountId)).filter(a => a['run'] === run.id && a['document'] === 'deck-1')
  assert.deepEqual(comments.map(a => [a['text'], (a['attach'] as { path: string }[]).map(f => f.path)]), [[`${BROKEN_WORDS} The file is attached.`, ['deck.json']]])
  const told = await toldIn(s, browser.accountId, 'ses-issue', run.id)
  assert.deepEqual(told.map(a => [a.body, a.attach?.map(f => f.name)]), [[`${BROKEN_WORDS} The file is attached.`, ['deck.json']]])
  await s.redeliver(browser.accountId, run)
  assert.deepEqual(await toldIn(s, browser.accountId, 'ses-issue', run.id), told)
  const onItem = (await s.ask(browser, 'deck-1', { issueId: 'MKT-3', sessionId: 'ses-issue' })).run
  await runner.finish(await runner.claim(), { 'deck.json': JSON.stringify({ slides: [{ ...SLIDES[0], title: 'Khác' }] }) })
  assert.deepEqual(await toldIn(s, browser.accountId, 'ses-issue', onItem.id), [])
  const fine = (await s.ask(browser, 'deck-1', { sessionId: 'ses-fine' })).run
  await runner.finish(await runner.claim(), { 'deck.json': JSON.stringify({ slides: [{ ...SLIDES[0], title: 'Mới' }] }) })
  assert.deepEqual(await toldIn(s, browser.accountId, 'ses-fine', fine.id), [])
})

test('with a work item, why a deck was not changed is kept when something else about the same run is written at the same moment', async () => {
  const { s, browser, runner } = await withDeck()
  const { run } = await s.ask(browser, 'deck-1', { issueId: 'MKT-3', sessionId: 'ses-same-moment' })
  await runner.finish(await runner.claim(), { 'deck.json': BROKEN }, false)
  const [, written] = await inThisOrder(s.platform, tx => s.records.mutate(browser.accountId, 'browser', [], { tx }), [
    () => s.platform.outbox.drain(),
    () => s.platform.db.tx(async tx => {
      await s.runs.holdRunning(tx, browser.accountId, run.id)
      await s.records.mutate(browser.accountId, 'browser', [], { tx })
    }).then(() => 'written', (error: { code: string }) => error.code),
  ])
  assert.equal(written, 'written')
  assert.deepEqual(s.platform.logs.filter(entry => entry['event'] === 'outbox.handler_failed'), [])
  assert.equal((await toldIn(s, browser.accountId, 'ses-same-moment', run.id)).length, 1)
})

test('with a work item, the conversation says when a text was edited or deleted while Legan worked', async () => {
  const { s, browser, runner } = await withDeck()
  await s.sync(browser, [{ mutationId: 'i-41', collection: 'issues', id: 'MKT-41', op: 'put', data: { title: 'Báo cáo', team: 'mkt' } }])
  await s.newDocument(browser, 'doc-1', { title: 'Báo cáo', body: BODY, issue: 'MKT-41' })
  const commentOf = async (runId: string) => (await s.records.get<string>(browser.accountId, 'activity', `act-${runId}-document`))?.data
  const edited = (await s.ask(browser, 'doc-1', { sessionId: 'ses-edited' })).run
  assert.equal(edited.issueId, 'MKT-41')
  const spec = await runner.claim()
  await s.save(browser, 'doc-1', { requestId: 'person', baseRev: 1, body: TAB_A })
  await runner.finish(spec, { 'report.md': '# Khác\n\nLegan viết lại.\n' })
  const [line, ...more] = await toldIn(s, browser.accountId, 'ses-edited', edited.id)
  assert.match(line?.body ?? '', /^“Báo cáo” was edited while Legan worked, so Legan’s version was not applied/)
  assert.deepEqual([(await commentOf(edited.id))?.['text'], more], [line?.body, []])

  const deleted = (await s.ask(browser, 'doc-1', { sessionId: 'ses-deleted' })).run
  const last = await runner.claim()
  await s.sync(browser, [{ mutationId: 'gone', collection: 'documents', id: 'doc-1', op: 'delete' }])
  await runner.finish(last, { 'report.md': '# Khác\n' })
  const words = 'Legan finished, but the document was deleted while it worked, so its changes were not applied. The file is attached.'
  assert.deepEqual((await toldIn(s, browser.accountId, 'ses-deleted', deleted.id)).map(a => [a.body, a.attach?.map(f => f.name)]), [[words, ['report.md']]])
  assert.equal((await commentOf(deleted.id))?.['text'], words)
})

const REPORT_MD = 'Giá thuê tăng.\n'
const SAVED_DECK = JSON.stringify({ slides: [{ layout: 'title', title: 'Giá thuê' }] })

async function withBoth(titles: { report: string; deck: string }) {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const runner = s.runner(await s.pair(browser.accountId))
  await s.sync(browser, [{ mutationId: 'i-42', collection: 'issues', id: 'MKT-42', op: 'put', data: { title: 'Quý 1', team: 'mkt', document: 'doc-both' } }])
  await s.newDocument(browser, 'doc-both', { title: titles.report, body: BODY, issue: 'MKT-42' })
  await s.newDocument(browser, 'deck-both', { kind: 'deck', title: titles.deck, body: [], slides: SLIDES, issue: 'MKT-42' })
  const talk = async (on: 'doc-both' | 'deck-both', saved: Record<string, string>, { sessionId = 'ses-both', issueId = 'MKT-42' as string | null } = {}) => {
    const run = await startWork(s, browser, { sessionId, issueId, documentId: on, message: 'Sửa giúp tôi' })
    await runner.finish(await runner.claim(), saved)
    return run
  }
  await talk('doc-both', { 'report.md': 'Bản đầu.\n' })
  await talk('deck-both', { 'deck.json': JSON.stringify({ slides: SLIDES }) })
  assert.deepEqual(((await sessionOf(s, browser.accountId, 'ses-both'))['documents'] as string[]).toSorted(), ['deck-both', 'doc-both'])
  return { s, browser, runner, talk }
}

for (const [saved, on, file, body, words] of [
  ['slides', 'doc-both', 'deck.json', SAVED_DECK, 'Legan saved slides, but could change only “Báo cáo thuê nhà” here. To change “Slide thuê nhà”, open it in Legan and ask there. The file is attached.'],
  ['a report', 'deck-both', 'report.md', REPORT_MD, 'Legan saved a report, but could change only “Slide thuê nhà” here. To change “Báo cáo thuê nhà”, open it in Legan and ask there. The file is attached.'],
] as const) test(`when Legan saved ${saved} but could change only the other document, the work item and the conversation say so, with the file`, async () => {
  const { s, browser, talk } = await withBoth({ report: 'Báo cáo thuê nhà', deck: 'Slide thuê nhà' })
  const before = [await s.doc(browser.accountId, 'doc-both'), await s.doc(browser.accountId, 'deck-both')]
  const run = await talk(on, { [file]: body })
  const comment = (await s.records.get<string>(browser.accountId, 'activity', `act-${run.id}-document`))?.data
  assert.deepEqual([comment?.['text'], comment?.['issue'], (comment?.['attach'] as { path: string }[] | undefined)?.map(f => f.path), comment?.['document']], [words, 'MKT-42', [file], undefined])
  const told = await toldIn(s, browser.accountId, 'ses-both', run.id)
  assert.deepEqual(told.map(a => [a.body, a.attach?.map(f => f.name)]), [[words, [file]]])
  const read = await s.app.request(`/api/files/${told[0]?.attach?.[0]?.fileId}`, { headers: browser.headers })
  assert.equal(await read.text(), body)
  assert.deepEqual([await s.doc(browser.accountId, 'doc-both'), await s.doc(browser.accountId, 'deck-both')], before)
  assert.deepEqual(await s.documents.agentOutcome(browser.accountId, run.id), { document: null, applied: false, results: [{ document: null, version: null, applied: false, file: null, checks: null, why: words }] })

  const all = await s.records.changesSince(browser.accountId, 0)
  await s.redeliver(browser.accountId, run)
  assert.deepEqual(await s.records.changesSince(browser.accountId, 0), all)

  const alone = await talk(on, { [file]: body }, { sessionId: 'ses-both', issueId: null })
  assert.deepEqual((await toldIn(s, browser.accountId, 'ses-both', alone.id)).map(a => a.body), [words])
})

for (const [on, results] of [
  ['doc-both', ['report.md', 'deck.json']],
  ['deck-both', ['deck.json', 'report.md']],
] as const) test(`a run that changes ${on === 'doc-both' ? 'the report' : 'the deck'} and also saves the other file says so beside the change`, async () => {
  const { s, browser, talk } = await withBoth({ report: 'Thuê nhà', deck: 'Thuê nhà' })
  const run = await talk(on, { 'report.md': REPORT_MD, 'deck.json': SAVED_DECK })
  const [first, second] = await Promise.all(['', '-new'].map(async slot => (await s.records.get<string>(browser.accountId, 'activity', `act-${run.id}-document${slot}`))?.data))
  assert.match(String(first?.['text']), /^Legan updated “Thuê nhà”\./)
  const words = on === 'doc-both'
    ? 'Legan saved slides, but could change only the document “Thuê nhà” here. To change the deck “Thuê nhà”, open it in Legan and ask there. The file is attached.'
    : 'Legan saved a report, but could change only the deck “Thuê nhà” here. To change the document “Thuê nhà”, open it in Legan and ask there. The file is attached.'
  assert.equal(second?.['text'], words)
  assert.deepEqual((await toldIn(s, browser.accountId, 'ses-both', run.id)).map(a => [a.body, a.attach?.map(f => f.name)]), [[words, [results[1]]]])
  assert.deepEqual((await s.documents.agentOutcome(browser.accountId, run.id))?.results.map(r => [r.document, r.applied, r.file]), [[on, true, results[0]], [null, false, results[1]]])
})

for (const [gone, words] of [
  ['doc-both', 'Legan saved slides, but the document it worked on was deleted. To change “Slide thuê nhà”, open it in Legan and ask there. The file is attached.'],
  ['deck-both', 'Legan saved slides, but could change only “Báo cáo thuê nhà” here. The file is attached.'],
] as const) test(`slides saved while ${gone === 'doc-both' ? 'the document Legan worked on' : 'the deck'} was deleted name only what is still there`, async () => {
  const { s, browser, runner } = await withBoth({ report: 'Báo cáo thuê nhà', deck: 'Slide thuê nhà' })
  const run = await startWork(s, browser, { sessionId: 'ses-both', issueId: 'MKT-42', documentId: 'doc-both', message: 'Sửa giúp tôi' })
  const spec = await runner.claim()
  await s.sync(browser, [{ mutationId: 'gone', collection: 'documents', id: gone, op: 'delete' }])
  await runner.finish(spec, { 'deck.json': SAVED_DECK })
  assert.deepEqual((await toldIn(s, browser.accountId, 'ses-both', run.id)).map(a => a.body), [words])
})

test('delivering an applied result twice applies it once', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const runner = s.runner(await s.pair(browser.accountId))
  await s.newDocument(browser, 'doc-1', { title: 'Báo cáo', body: BODY })
  const { run } = await s.ask(browser, 'doc-1')
  const spec = await runner.claim()
  await runner.finish(spec, { 'report.md': '# Báo cáo\n\nBản của Legan.\n' })
  assert.equal((await s.doc(browser.accountId, 'doc-1')).rev, 2)
  assert.equal(await s.redeliver(browser.accountId, run), 1)
  assert.equal(await s.redeliver(browser.accountId, run), 1)
  assert.equal((await s.doc(browser.accountId, 'doc-1')).rev, 2)
  assert.equal((await s.versions(browser, 'doc-1')).length, 2)
})

test('a document Legan makes gets the visibility a person’s new document would get in the same place', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const runner = s.runner(await s.pair(browser.accountId))
  await s.sync(browser, [
    { mutationId: 'tm-1', collection: 'teams', id: 'mkt', op: 'put', data: { name: 'Marketing', joined: true } },
    { mutationId: 'tm-2', collection: 'teams', id: 'old', op: 'put', data: { name: 'Old team', joined: true, archived: true } },
    { mutationId: 'p-1', collection: 'projects', id: 'prj-1', op: 'put', data: { name: 'Quý 1', team: 'mkt' } },
    { mutationId: 'p-2', collection: 'projects', id: 'prj-2', op: 'put', data: { name: 'Không nhóm', members: [] } },
    { mutationId: 'p-3', collection: 'projects', id: 'prj-3', op: 'put', data: { name: 'Không nhóm' } },
    { mutationId: 'i-1', collection: 'issues', id: 'MKT-30', op: 'put', data: { title: 'Báo cáo', team: 'mkt' } },
    { mutationId: 'i-2', collection: 'issues', id: 'ME-1', op: 'put', data: { title: 'Ghi chú riêng', assignee: 'mv' } },
  ])
  const made = async (body: Record<string, unknown>) => {
    const run = await startWork(s, browser, { sessionId: `ses-vis-${Math.random().toString(36).slice(2, 8)}`, title: 'Báo cáo', message: 'Viết báo cáo', ...body })
    await runner.finish(await runner.claim(), { 'report.md': '# Báo cáo\n\nNội dung.\n' })
    return (await s.doc(browser.accountId, `doc-${run.id}`)).data
  }
  const setAccess = (access: string) => s.sync(browser, [{ mutationId: `set-${access}`, collection: 'storeValues', id: 'settings', op: 'put', data: { value: { features: { documents: { access } } } } }])

  assert.deepEqual([(await made({}))['visibility'], (await made({}))['draft']], [undefined, false])
  assert.equal((await made({ projectId: 'prj-1' }))['visibility'], 'Marketing')
  assert.equal((await made({ projectId: 'prj-2' }))['visibility'], 'Không nhóm')
  assert.equal((await made({ projectId: 'prj-3' }))['visibility'], 'Restricted')
  assert.equal((await made({ issueId: 'MKT-30' }))['visibility'], 'Marketing')
  const mine = await made({ issueId: 'ME-1' })
  assert.deepEqual([mine['visibility'], mine['owner']], ['Only you', 'mv'])
  await setAccess('Workspace')
  assert.equal((await made({}))['visibility'], 'Workspace')
  await setAccess('Team')
  assert.deepEqual([(await made({}))['visibility'], (await made({}))['team']], ['Marketing', 'mkt'])
})

test('a run on a work item with no document that writes report.md or deck.json makes a document linked to the work item', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const runner = s.runner(await s.pair(browser.accountId))
  await s.sync(browser, [
    { mutationId: 'i-1', collection: 'issues', id: 'MKT-4', op: 'put', data: { title: 'Soạn báo cáo', team: 'mkt', project: 'p-1', assignee: 'mv' } },
    { mutationId: 'i-2', collection: 'issues', id: 'MKT-5', op: 'put', data: { title: 'Làm slide', team: 'mkt' } },
  ])
  const report = await s.runs.start(browser.accountId, { startedBy: browser.accountId, sessionId: 'ses-r', issueId: 'MKT-4', agent: 'claude', message: 'Viết báo cáo' })
  await runner.finish(await runner.claim(), { 'report.md': '# Báo cáo thị trường\n\nNội dung.\n', 'notes.txt': 'x' })
  const made = await s.doc(browser.accountId, `doc-${report.id}`)
  assert.deepEqual([made.data['title'], made.data['issue'], made.data['project'], made.data['team'], made.data['owner'], made.data['createdBy']], ['Báo cáo thị trường', 'MKT-4', 'p-1', 'mkt', 'mv', 'legan'])
  assert.equal((await s.records.get(browser.accountId, 'issues', 'MKT-4'))?.data?.['document'], `doc-${report.id}`)
  assert.deepEqual((await s.versions(browser, `doc-${report.id}`)).map(v => [v.n, v.reason]), [[1, 'agent']])
  const said = (await s.activity(browser.accountId)).find(a => a['run'] === report.id && a['document'])
  assert.equal(said?.['text'], 'Legan made the document “Báo cáo thị trường” for this work item.')

  const deck = await s.runs.start(browser.accountId, { startedBy: browser.accountId, sessionId: 'ses-d', issueId: 'MKT-5', agent: 'claude', message: 'Làm slide' })
  await runner.finish(await runner.claim(), { 'deck.json': JSON.stringify({ slides: [{ layout: 'section', title: '' }] }) })
  const madeDeck = await s.doc(browser.accountId, `deck-${deck.id}`)
  assert.deepEqual([madeDeck.data['kind'], madeDeck.data['title'], (madeDeck.data['slides'] as unknown[]).length], ['deck', 'Làm slide', 1])

  const follow = await s.runs.start(browser.accountId, { startedBy: browser.accountId, sessionId: 'ses-r', issueId: 'MKT-4', agent: 'claude', message: 'Thêm một dòng' })
  await runner.finish(await runner.claim(), { 'report.md': '# Báo cáo thị trường\n\nNội dung.\n\nMột dòng nữa.\n' })
  const updated = await s.doc(browser.accountId, `doc-${report.id}`)
  assert.equal(updated.rev, 2)
  assert.deepEqual((await s.versions(browser, `doc-${report.id}`)).map(v => [v.n, v.reason, v.run]), [[2, 'agent', follow.id], [1, 'agent', report.id]])

})

test('a run on a work item that already has a document, in a new session, edits that document through the same no-overwrite path', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const runner = s.runner(await s.pair(browser.accountId))
  await s.sync(browser, [
    { mutationId: 'i-1', collection: 'issues', id: 'MKT-20', op: 'put', data: { title: 'Thuê văn phòng', team: 'mkt', document: 'doc-20' } },
    { mutationId: 'i-2', collection: 'issues', id: 'MKT-21', op: 'put', data: { title: 'Slide', team: 'mkt', document: 'deck-21' } },
  ])
  await s.newDocument(browser, 'doc-20', { title: 'Báo cáo', body: BODY, issue: 'MKT-20' })
  await s.newDocument(browser, 'deck-21', { kind: 'deck', title: 'Kế hoạch', slides: SLIDES, issue: 'MKT-21' })

  const run = await s.runs.start(browser.accountId, { startedBy: browser.accountId, sessionId: 'ses-a', issueId: 'MKT-20', agent: 'claude', message: 'Thêm phần chi phí' })
  const spec = await runner.claim()
  assert.deepEqual(spec.inputs.map(i => i.path), ['report.md'])
  const markdown = await runner.input(spec, 'report.md')
  assert.equal(markdown, '# Báo cáo thuê văn phòng\n\nĐoạn mở đầu.\n')
  assert.match(spec.prompt, /This work item already has the document “Báo cáo”, and it is the file report\.md in this folder\./)
  assert.match(spec.prompt, /Make only the change the person asks for/)
  assert.ok(spec.prompt.indexOf('already has the document') < spec.prompt.indexOf('---'))
  await runner.finish(spec, { 'report.md': `${markdown}\nChi phí: 20 triệu.\n` })
  const applied = await s.doc(browser.accountId, 'doc-20')
  assert.deepEqual([applied.rev, applied.data['updatedBy']], [2, 'legan'])
  assert.deepEqual((await s.versions(browser, 'doc-20')).map(v => [v.n, v.reason, v.run]), [[2, 'agent', run.id], [1, 'saved', null]])
  assert.equal((await s.activity(browser.accountId)).find(a => a['run'] === run.id && a['document'])?.['text'], 'Legan updated “Báo cáo”. The earlier text is kept in the document’s history.')

  const raced = await s.runs.start(browser.accountId, { startedBy: browser.accountId, sessionId: 'ses-b', issueId: 'MKT-20', agent: 'claude', message: 'Viết lại' })
  const racing = await runner.claim()
  const person = (applied.data['body'] as unknown[]).concat([p('mine', 'Tôi vừa sửa.')])
  assert.equal((await s.save(browser, 'doc-20', { requestId: 'person', baseRev: 2, body: person })).status, 'saved')
  await runner.finish(racing, { 'report.md': '# Khác\n\nLegan viết lại.\n' })
  const kept = await s.doc(browser.accountId, 'doc-20')
  assert.deepEqual([kept.rev, kept.data['body']], [3, person])
  assert.deepEqual((await s.versions(browser, 'doc-20')).slice(0, 2).map(v => [v.reason, v.run, v.applied]), [['agent_not_applied', raced.id, false], ['saved', null, true]])

  await s.runs.start(browser.accountId, { startedBy: browser.accountId, sessionId: 'ses-c', issueId: 'MKT-21', agent: 'claude', message: 'Thêm slide' })
  const deckRun = await runner.claim()
  assert.deepEqual(deckRun.inputs.map(i => i.path), ['deck.json'])
  assert.match(deckRun.prompt, /already has the deck “Kế hoạch”, and it is the file deck\.json/)
  await runner.finish(deckRun, { 'deck.json': JSON.stringify({ slides: [...SLIDES, { layout: 'section', title: 'Phần mới' }] }) })
  assert.equal(((await s.doc(browser.accountId, 'deck-21')).data['slides'] as unknown[]).length, 2)
})

test('a new document drops a first heading that only repeats its title; another first heading stays', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const runner = s.runner(await s.pair(browser.accountId))
  await s.sync(browser, [
    { mutationId: 'i-1', collection: 'issues', id: 'MKT-30', op: 'put', data: { title: 'Báo cáo', team: 'mkt' } },
    { mutationId: 'i-2', collection: 'issues', id: 'MKT-31', op: 'put', data: { title: 'Báo cáo', team: 'mkt' } },
  ])
  const titled = await s.runs.start(browser.accountId, { startedBy: browser.accountId, sessionId: 'ses-t', issueId: 'MKT-30', agent: 'claude', message: 'Viết' })
  await runner.finish(await runner.claim(), { 'report.md': '#   Báo cáo Quý 1  \n\nNội dung.\n\n# Phần hai\n' })
  const made = await s.doc(browser.accountId, `doc-${titled.id}`)
  assert.equal(made.data['title'], 'Báo cáo Quý 1')
  assert.deepEqual((made.data['body'] as Array<{ type: string; text: string }>).map(b => [b.type, b.text]), [['p', 'Nội dung.'], ['h', 'Phần hai']])
  assert.deepEqual((await s.version(browser, `doc-${titled.id}`, 1)).body, made.data['body'])

  const other = await s.runs.start(browser.accountId, { startedBy: browser.accountId, sessionId: 'ses-o', issueId: 'MKT-31', agent: 'claude', message: 'Viết' })
  await runner.finish(await runner.claim(), { 'report.md': '## Tóm tắt\n\nNội dung.\n' })
  const kept = await s.doc(browser.accountId, `doc-${other.id}`)
  assert.deepEqual((kept.data['body'] as Array<{ type: string; text: string }>).map(b => [b.type, b.text]), [['h', 'Tóm tắt'], ['p', 'Nội dung.']])
})

test('a document from an agent whose first heading is over the title limit is made: the title is cut, and the heading stays whole in the text', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const runner = s.runner(await s.pair(browser.accountId))
  await s.sync(browser, [{ mutationId: 'i-1', collection: 'issues', id: 'MKT-40', op: 'put', data: { title: 'Memo', team: 'mkt' } }])
  const heading = `${'a'.repeat(499)}😀 and more`
  const run = await s.runs.start(browser.accountId, { startedBy: browser.accountId, sessionId: 'ses-long', issueId: 'MKT-40', agent: 'claude', message: 'Viết' })
  await runner.finish(await runner.claim(), { 'report.md': `# ${heading}\n\nNội dung.\n` })
  const made = await s.doc(browser.accountId, `doc-${run.id}`)
  assert.equal(made.data['title'], 'a'.repeat(499))
  assert.deepEqual((made.data['body'] as Array<{ text: string }>).map(b => b.text), [heading, 'Nội dung.'])
  assert.equal((await s.versions(browser, `doc-${run.id}`))[0]?.title, 'a'.repeat(499))
})

test('export returns DOCX and PPTX with an encoded Vietnamese file name, the platform date, and linked items by their titles', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  await s.sync(browser, [{ mutationId: 'i-1', collection: 'issues', id: 'MKT-9', op: 'put', data: { title: 'Ký hợp đồng thuê' } }])
  await s.newDocument(browser, 'doc-2', { title: 'Phụ lục giá', body: [p('x', 'Phụ lục')] })
  await s.newDocument(browser, 'doc-1', { title: 'Báo cáo "Quý 1" đầy đủ', body: [...BODY, { type: 'issue', id: 'r1', ref: 'MKT-9' }, { type: 'doc', id: 'r2', ref: 'doc-2' }, { type: 'issue', id: 'r3', ref: 'MKT-404' }] })
  await s.newDocument(browser, 'deck-1', { kind: 'deck', title: 'Kế hoạch quý 1', body: [], slides: SLIDES })

  const res = await s.call(browser, 'GET', '/api/documents/doc-1/export')
  assert.equal(res.status, 200)
  assert.equal(res.headers.get('content-type'), 'application/vnd.openxmlformats-officedocument.wordprocessingml.document')
  assert.equal(res.headers.get('content-disposition'), `attachment; filename="Bao cao -Quy 1- day du.docx"; filename*=UTF-8''${encodeURIComponent('Báo cáo -Quý 1- đầy đủ.docx')}`)
  const zip = await JSZip.loadAsync(new Uint8Array(await res.arrayBuffer()))
  const xml = await zip.file('word/document.xml')?.async('string')
  assert.match(xml ?? '', /MKT-9 Ký hợp đồng thuê/)
  assert.match(xml ?? '', /Phụ lục giá/)
  assert.match(xml ?? '', />MKT-404</)
  assert.match((await zip.file('docProps/core.xml')?.async('string')) ?? '', /<dcterms:created[^>]*>2026-01-01T00:00:00Z</)

  const deck = await s.call(browser, 'GET', '/api/documents/deck-1/export')
  assert.equal(deck.headers.get('content-type'), 'application/vnd.openxmlformats-officedocument.presentationml.presentation')
  assert.match(deck.headers.get('content-disposition') ?? '', /filename="Ke hoach quy 1.pptx"; filename\*=UTF-8''K%E1%BA%BF%20ho%E1%BA%A1ch%20qu%C3%BD%201\.pptx$/)
  const handed = await s.documents.exportFor(browser.accountId, 'deck-1')
  assert.equal(handed?.fileName, 'Kế hoạch quý 1.pptx')
  assert.equal((await s.call(browser, 'GET', '/api/documents/nope/export')).status, 404)
})

test('export reads linked titles once per collection and checks privacy even for deleted links', async t => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  await s.sync(browser, [
    { mutationId: 'i-1', collection: 'issues', id: 'SHUT-1', op: 'put', data: { title: 'Secret', importedPrivate: true, source: { kind: 'mail' } } },
    { mutationId: 'i-2', collection: 'issues', id: 'GONE-1', op: 'put', data: { title: 'Former secret', importedPrivate: true } },
    { mutationId: 'i-3', collection: 'issues', id: 'GONE-1', op: 'delete' },
  ])
  await s.newDocument(browser, 'SHUT-1', { title: 'Public memo', body: BODY })
  await s.newDocument(browser, 'doc-1', { title: 'Index', body: [
    { type: 'issue', id: 'a', ref: 'SHUT-1' },
    { type: 'doc', id: 'b', ref: 'SHUT-1' },
    { type: 'doc', id: 'c', ref: 'missing' },
    { type: 'issue', id: 'd', ref: 'GONE-1' },
    { type: 'doc', id: 'e', ref: 'SHUT-1' },
  ] })
  const reads = t.mock.method(s.records, 'list')
  const file = await s.documents.exportFor(browser.accountId, 'doc-1')
  assert.ok(file)
  assert.deepEqual(reads.mock.calls.map(({ arguments: [, collection, options] }) => [collection, options?.ids]), [
    ['issues', ['SHUT-1', 'GONE-1']],
    ['documents', ['SHUT-1', 'missing']],
  ])
  const xml = await everyPart(file.bytes)
  assert.match(xml, /A private issue in Legan[\s\S]*Public memo[\s\S]*missing[\s\S]*A private issue in Legan[\s\S]*Public memo/)
  assert.doesNotMatch(xml, /SHUT-1|GONE-1|Secret/)
  assert.equal(file.outside, false)
  await s.sync(browser, [{ mutationId: 'i-4', collection: 'issues', id: 'SHUT-1', op: 'patch', data: { importedPrivate: false } }])
  assert.equal((await s.documents.exportFor(browser.accountId, 'doc-1'))?.outside, true)
})

test('the file a person downloads names its project, and the file handed to a reply channel never does', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  await s.sync(browser, [{ mutationId: 'p-1', collection: 'projects', id: 'prj-1', op: 'put', data: { name: 'Dự án Chim Ưng', team: 'mkt' } }])
  await s.newDocument(browser, 'doc-1', { title: 'Báo cáo quý 1', project: 'prj-1', body: [p('x', 'Nội dung.')] })

  const res = await s.call(browser, 'GET', '/api/documents/doc-1/export')
  assert.match(await everyPart(new Uint8Array(await res.arrayBuffer())), /Dự án Chim Ưng/)
  const handed = await everyPart((await s.documents.exportFor(browser.accountId, 'doc-1'))?.bytes ?? new Uint8Array())
  assert.match(handed, /Nội dung\./)
  assert.doesNotMatch(handed, /Chim Ưng/)
})

test('the titles of linked issues do not change the language of a memo, so the file has the labels of the page', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const links = Array.from({ length: 6 }, (_, i) => ({ type: 'issue', id: `x${i}`, ref: `OPS-${i}` }))
  await s.sync(browser, [
    ...links.map(({ ref }) => ({ mutationId: ref, collection: 'issues', id: ref, op: 'put', data: { title: 'Gia hạn hợp đồng thuê văn phòng trước cuối tháng' } })),
    { mutationId: 't-1', collection: 'documentTemplates', id: 'consulting-memo', op: 'put', data: { name: 'Client memo', layout: 'consulting-memo' } },
  ])
  await s.newDocument(browser, 'doc-1', { title: 'Open points', template: 'consulting-memo', body: [p('x', 'Please read these before we meet.'), ...links] })
  const file = await everyPart(new Uint8Array(await (await s.call(browser, 'GET', '/api/documents/doc-1/export')).arrayBuffer()))
  assert.match(file, />MEMO<[\s\S]*>To:<[\s\S]*Gia hạn hợp đồng/)
  assert.match(file, /<w:lang w:val="en-US"/)
  assert.doesNotMatch(file, /GHI NHỚ/)
})

const dated = (at: unknown) => `D:${new Date(String(at)).toISOString().replace(/\D/g, '').slice(0, 14)}Z`

test('the file handed to a reply channel leaves out the number and title of a private issue, and the file a person downloads keeps them', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  await s.sync(browser, [
    { mutationId: 'i-1', collection: 'issues', id: 'SHUT-1', op: 'put', data: { title: 'Salary review', importedPrivate: true } },
    { mutationId: 'i-2', collection: 'issues', id: 'OPEN-1', op: 'put', data: { title: 'Lease' } },
  ])
  await s.newDocument(browser, 'doc-1', { title: 'Memo', body: [{ type: 'issue', id: 'x1', ref: 'SHUT-1' }, { type: 'issue', id: 'x2', ref: 'OPEN-1' }] })
  const handed = async () => everyPart((await s.documents.exportFor(browser.accountId, 'doc-1'))?.bytes ?? new Uint8Array())
  const handedPdf = async () => pdfText((await s.documents.exportFor(browser.accountId, 'doc-1', null, undefined, 'pdf'))?.bytes ?? new Uint8Array())
  const downloadedPdf = async () => pdfText(new Uint8Array(await (await s.call(browser, 'GET', '/api/documents/doc-1/export?format=pdf')).arrayBuffer()))
  assert.match(await handed(), /A private issue in Legan[\s\S]*OPEN-1 Lease/)
  assert.doesNotMatch(await handed(), /SHUT-1|Salary/)
  assert.match(await handedPdf(), /A private issue in Legan[\s\S]*OPEN-1 Lease/)
  assert.doesNotMatch(await handedPdf(), /SHUT-1|Salary/)
  assert.match(await downloadedPdf(), /SHUT-1 Salary review/)
  assert.match(await everyPart(new Uint8Array(await (await s.call(browser, 'GET', '/api/documents/doc-1/export')).arrayBuffer())), /SHUT-1 Salary review/)
  await s.sync(browser, [{ mutationId: 'i-3', collection: 'issues', id: 'SHUT-1', op: 'patch', data: { importedPrivate: false } }])
  assert.match(await handed(), /SHUT-1 Salary review/)
  assert.match(await handedPdf(), /SHUT-1 Salary review/)
})

test('the file handed to a reply channel leaves out the title of a document of a private issue until the issue is shared', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  await s.sync(browser, [{ mutationId: 'i-1', collection: 'issues', id: 'SHUT-1', op: 'put', data: { title: 'Pay', importedPrivate: true } }])
  await s.newDocument(browser, 'doc-9', { title: 'Salary memo', issue: 'SHUT-1', body: [p('x', 'Secret.')] })
  await s.newDocument(browser, 'doc-2', { title: 'Lease memo', body: [p('x', 'May.')] })
  await s.newDocument(browser, 'copy-9', { title: 'Salary memo copy', copiedFor: ['SHUT-1'], body: [p('x', 'Secret.')] })
  await s.newDocument(browser, 'doc-1', { title: 'Memo', body: [{ type: 'doc', id: 'x1', ref: 'doc-9' }, { type: 'doc', id: 'x2', ref: 'doc-2' }, { type: 'doc', id: 'x3', ref: 'copy-9' }, { type: 'issue', id: 'x4', ref: 'NONE-1' }] })
  const handed = async () => everyPart((await s.documents.exportFor(browser.accountId, 'doc-1'))?.bytes ?? new Uint8Array())
  const handedPdf = async () => pdfText((await s.documents.exportFor(browser.accountId, 'doc-1', null, undefined, 'pdf'))?.bytes ?? new Uint8Array())
  const downloadedPdf = async () => pdfText(new Uint8Array(await (await s.call(browser, 'GET', '/api/documents/doc-1/export?format=pdf')).arrayBuffer()))
  assert.match(await handed(), /A private document in Legan[\s\S]*Lease memo[\s\S]*NONE-1/)
  assert.match(await handedPdf(), /A private document in Legan[\s\S]*Lease memo[\s\S]*NONE-1/)
  assert.doesNotMatch(await handed(), /doc-9|copy-9|Salary/)
  assert.doesNotMatch(await handedPdf(), /doc-9|copy-9|Salary/)
  assert.match(await everyPart(new Uint8Array(await (await s.call(browser, 'GET', '/api/documents/doc-1/export')).arrayBuffer())), /Salary memo/)
  assert.match(await downloadedPdf(), /Salary memo/)
  await s.sync(browser, [{ mutationId: 'i-2', collection: 'issues', id: 'SHUT-1', op: 'patch', data: { importedPrivate: false } }])
  assert.match(await handed(), /Salary memo/)
  assert.match(await handedPdf(), /Salary memo/)
  await s.sync(browser, [{ mutationId: 'i-3', collection: 'issues', id: 'SHUT-1', op: 'patch', data: { importedPrivate: true } }, { mutationId: 'i-4', collection: 'issues', id: 'SHUT-1', op: 'delete' }])
  assert.doesNotMatch(await handed(), /doc-9|copy-9|Salary/)
  assert.doesNotMatch(await handedPdf(), /doc-9|copy-9|Salary/)
})

test('a document and an older version of it export as PDF, with their own words, their date and the mark of outside text', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  await s.sync(browser, [
    { mutationId: 'p-1', collection: 'projects', id: 'prj-1', op: 'put', data: { name: 'Dự án Chim Ưng', team: 'mkt' } },
    { mutationId: 'i-1', collection: 'issues', id: 'MKT-9', op: 'put', data: { title: 'Ký hợp đồng thuê' } },
  ])
  await s.newDocument(browser, 'doc-1', { title: 'Báo cáo quý 1', project: 'prj-1', body: [...BODY, { type: 'issue', id: 'r1', ref: 'MKT-9' }] })
  await s.newDocument(browser, 'deck-1', { kind: 'deck', title: 'Kế hoạch', body: [], slides: SLIDES })
  await s.save(browser, 'doc-1', { requestId: 'save-1', baseRev: 1, body: TAB_B, newVersion: true })
  s.platform.clock.advance(60_000)
  await s.save(browser, 'doc-1', { requestId: 'save-2', baseRev: 2, body: TAB_A, newVersion: true })
  s.platform.clock.advance(60_000)

  const res = await s.call(browser, 'GET', '/api/documents/doc-1/export?format=pdf')
  assert.deepEqual([res.status, res.headers.get('content-type'), res.headers.get('x-content-type-options')], [200, 'application/pdf', 'nosniff'])
  assert.match(res.headers.get('content-disposition') ?? '', /filename="Bao cao quy 1\.pdf"/)
  const newest = await readPdf(new Uint8Array(await res.arrayBuffer()))
  const now = newest.text
  assert.equal(newest.info['CreationDate'], dated((await s.doc(browser.accountId, 'doc-1')).data['updatedAt']))
  assert.match(now, /Tab A viết thêm\./)
  assert.match(now, /Dự án Chim Ưng/)

  const older = await s.documents.exportFor(browser.accountId, 'doc-1', 1, undefined, 'pdf')
  const first = await readPdf(older?.bytes.slice() ?? new Uint8Array())
  const was = first.text
  const saved = await s.platform.db.query<{ at: Date }>('select at from documents_versions where document_id = $1 and n = 1', ['doc-1'])
  assert.equal(first.info['CreationDate'], dated(saved.rows[0]?.at.toISOString()))
  assert.equal(new Set([first.info['CreationDate'], newest.info['CreationDate'], dated(s.platform.clock.now().toISOString())]).size, 3, 'each version has the time of its own save')
  assert.match(was, /MKT-9 Ký hợp đồng thuê/)
  assert.doesNotMatch(was, /Tab A viết thêm|Chim Ưng/)
  assert.deepEqual((await s.documents.exportFor(browser.accountId, 'doc-1', 1, undefined, 'pdf'))?.bytes, older?.bytes)
  assert.equal(older?.outside, false)
  await s.platform.db.query('update documents_versions set outside = true where document_id = $1 and n = 1', ['doc-1'])
  assert.equal((await s.documents.exportFor(browser.accountId, 'doc-1', 1, undefined, 'pdf'))?.outside, true)

  assert.equal((await s.call(browser, 'GET', '/api/documents/deck-1/export?format=pdf')).status, 404)
  await s.newDocument(browser, 'doc-2', { title: 'Biên bản', body: [p('x', '会议记录')] })
  const refused = await s.call(browser, 'GET', '/api/documents/doc-2/export?format=pdf')
  assert.deepEqual([refused.status, await refused.json()], [422, { error: { code: 'pdf_letters', message: 'No PDF for Chinese' } }])
  assert.equal((await s.call(browser, 'GET', '/api/documents/doc-2/export')).status, 200)
})

test('an older version with too many table cells is refused as a PDF even after the table is removed', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const rows = Array.from({ length: 401 }, () => Array.from({ length: 50 }, () => '1'))
  await s.newDocument(browser, 'doc-1', { title: 'Báo cáo', body: [{ type: 'table', id: 't', rows }] })
  await s.save(browser, 'doc-1', { requestId: 'save-1', baseRev: 1, body: TAB_A, newVersion: true })
  assert.equal((await s.call(browser, 'GET', '/api/documents/doc-1/export?format=pdf')).status, 200)
  await assert.rejects(s.documents.exportFor(browser.accountId, 'doc-1', 1, undefined, 'pdf'), {
    status: 422, code: 'document_too_large', message: 'This document is too large to download. Split it into two documents.',
  })
})

test('a document with an unusual page or title gives a PDF, and one that is too large is refused in words', { timeout: 60_000 }, async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const two = [{ type: 'table', id: 't', rows: [['Một', 'Hai'], ['Ba', 'Bốn']] }]
  await s.sync(browser, [{ mutationId: 't-1', collection: 'documentTemplates', id: 'low', op: 'put', data: { name: 'Thấp', layout: 'plain', format: { height: 50 }, fields: [] } }])
  await s.newDocument(browser, 'long', { title: 'Tên rất dài '.repeat(750), body: two })
  await s.newDocument(browser, 'low', { title: 'Thử', body: two, template: 'low' })
  const download = async (id: string) => {
    const started = performance.now()
    const res = await s.call(browser, 'GET', `/api/documents/${id}/export?format=pdf`)
    assert.ok(performance.now() - started < 8_000, id)
    return res
  }
  for (const id of ['long', 'low']) {
    const res = await download(id)
    assert.equal(res.status, 200, id)
    assert.match(await pdfText(new Uint8Array(await res.arrayBuffer())), /Ba Bốn/)
  }
  await s.newDocument(browser, 'large', { title: 'Lớn', body: [{ type: 'table', id: 't', rows: Array.from({ length: 1_000 }, () => Array.from({ length: 50 }, () => '1')) }] })
  const refused = await download('large')
  assert.deepEqual([refused.status, await refused.json()], [422, { error: { code: 'document_too_large', message: 'This document is too large to download. Split it into two documents.' } }])
})
