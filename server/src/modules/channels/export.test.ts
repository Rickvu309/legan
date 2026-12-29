import assert from 'node:assert/strict'
import { test } from 'node:test'
import JSZip from 'jszip'
import type { AccountId } from '../../platform/index.ts'
import { holdBack } from '../../platform/testing/index.ts'
import type { RunSpec } from '../machines/index.ts'
import { DOCUMENT_WAIT_ATTEMPTS } from './reply.ts'
import { fixture, neverSaves, runner, sendEmail, setup, signIn, type Setup } from './testing/support.ts'

const NEW = fixture('1-new-request.eml')
const REPORT = '# Báo cáo rà soát hợp đồng\n\nHợp đồng có ba điểm cần sửa.\n'
const DECK = JSON.stringify({ slides: [{ layout: 'title', title: 'Kế hoạch thuê nhà' }, { layout: 'action', body: 'Ký trước thứ Sáu' }] })

async function started(s: Setup) {
  const { accountId } = await signIn(s, 'an@khachhang.vn')
  s.platform.mail.sent.length = 0
  const computer = await runner(s, accountId)
  await computer.claim()
  await sendEmail(s, NEW)
  await s.handle.processNext()
  await s.platform.outbox.drain()
  const [spec] = await computer.claim()
  assert.ok(spec)
  return { accountId, computer, spec }
}

const settleFirst = (s: Setup, accountId: AccountId, spec: RunSpec) =>
  s.platform.db.tx(tx => s.platform.outbox.add(tx, 'runs.settled.channels', `${spec.id}:first`, { runId: spec.id, accountId }))

async function drainUntilSent(s: Setup, rounds = DOCUMENT_WAIT_ATTEMPTS + 1) {
  for (let i = 0; i < rounds && s.platform.mail.sent.length === 0; i++) {
    await s.platform.outbox.drain()
    s.platform.clock.advance(10 * 60_000)
  }
  await s.platform.outbox.drain()
}

const names = (s: Setup) => (s.platform.mail.sent[0]?.attachments ?? []).map(a => a.filename)
const isZip = (bytes: Uint8Array | undefined) => Buffer.from(bytes ?? []).subarray(0, 2).toString() === 'PK'

test('documents first: the reply carries the Word export and the other result files, not report.md', async t => {
  const s = await setup(t)
  const { accountId, computer, spec } = await started(s)
  await computer.finish(spec, 'Đã rà soát.', [{ path: 'report.md', content: REPORT }, { path: 'ghi-chu.txt', content: 'ghi chú' }])
  await drainUntilSent(s)

  const issue = await s.records.get(accountId, 'issues', 'ISS-1')
  assert.equal(issue?.data?.['document'], `doc-${spec.id}`)
  assert.equal(s.platform.mail.sent.length, 1)
  assert.deepEqual(names(s), ['ghi-chu.txt', 'Báo cáo rà soát hợp đồng.docx'])
  assert.ok(isZip(s.platform.mail.sent[0]?.attachments?.[1]?.content))
  const kept = await s.files.put(accountId, { name: 'x', body: Buffer.from('x'), source: 'export', outside: false, idempotencyKey: `channels:export:${spec.id}` })
  const meta = await s.files.meta(accountId, kept.id)
  assert.deepEqual([meta?.name, meta?.outside], ['Báo cáo rà soát hợp đồng.docx', true])
  assert.equal(s.platform.mail.sent[0]?.text, 'Đã rà soát.\n\nAttached: ghi-chu.txt, Báo cáo rà soát hợp đồng.docx.')
})

test('channels first: the reply waits for documents, then carries the export, and is sent once', async t => {
  const s = await setup(t)
  const { accountId, computer, spec } = await started(s)
  await settleFirst(s, accountId, spec)
  await computer.finish(spec, 'Đã rà soát.', [{ path: 'report.md', content: REPORT }])
  await s.platform.outbox.drain()
  assert.equal((await s.platform.outbox.waiting(['runs.settled.channels'])).length, 1, 'the first channels delivery waits for documents')
  await drainUntilSent(s)
  s.platform.clock.advance(60 * 60_000)
  await s.platform.outbox.drain()

  assert.equal(s.platform.mail.sent.length, 1)
  assert.deepEqual(names(s), ['Báo cáo rà soát hợp đồng.docx'])
})

test('a reply never attaches template.json: a templated report goes back as one Word file', async t => {
  const s = await setup(t)
  const { accountId, computer, spec } = await started(s)
  await s.records.mutate<string>(accountId, 'browser', [{ mutationId: 'tpl', collection: 'documentTemplates', id: 'legal-memo', op: 'put', data: { id: 'legal-memo', name: 'Legal memo', fields: [{ id: 'to', label: 'To' }] } }])
  await computer.finish(spec, 'Đã rà soát.', [{ path: 'report.md', content: REPORT }, { path: 'template.json', content: JSON.stringify({ template: 'legal-memo', fields: { to: 'Công ty Mây Đồng' } }) }])
  await drainUntilSent(s)

  assert.equal(s.platform.mail.sent.length, 1)
  assert.deepEqual(names(s), ['Báo cáo rà soát hợp đồng.docx'])
})

test('a deck result goes back as PowerPoint, not deck.json', async t => {
  const s = await setup(t)
  const { computer, spec } = await started(s)
  await computer.finish(spec, 'Xong slide.', [{ path: 'deck.json', content: DECK }])
  await drainUntilSent(s)
  const [file] = s.platform.mail.sent[0]?.attachments ?? []
  assert.match(file?.filename ?? '', /\.pptx$/)
  assert.ok(isZip(file?.content))
})

test('when documents never takes the run, the reply goes after the bound with the working file and says so', async t => {
  const s = await setup(t)
  const { accountId, computer, spec } = await started(s)
  await s.records.mutate<string>(accountId, 'browser', [{ mutationId: 'taken', collection: 'documents', id: `doc-${spec.id}`, op: 'put', data: { title: 'Đã có', body: [] } }])
  await settleFirst(s, accountId, spec)
  await computer.finish(spec, 'Đã rà soát.', [{ path: 'report.md', content: REPORT }])
  await s.platform.outbox.drain()
  assert.equal(s.platform.mail.sent.length, 0)
  await drainUntilSent(s)

  assert.equal(s.platform.mail.sent.length, 1)
  assert.deepEqual(names(s), ['report.md'])
  assert.equal(s.platform.mail.sent[0]?.text, 'Đã rà soát.\n\nLegan could not make the Word or PowerPoint file yet, so its working file is attached instead.\n\nAttached: report.md.')
  assert.ok(s.platform.logs.some(l => l['event'] === 'channels.document_not_ready'))
})

for (const { path, content } of [{ path: 'report.md', content: REPORT }, { path: 'deck.json', content: DECK }]) {
  test(`when ${path} can never be saved as a document, the one reply has the working file and sends nobody to a document that is not there`, async t => {
    const s = await setup(t)
    const { accountId, computer, spec } = await started(s)
    neverSaves(s, 'documents')
    await computer.finish(spec, 'Đã rà soát.', [{ path, content }])
    await drainUntilSent(s)
    for (let i = 0; i < 10; i++) {
      s.platform.clock.advance(10 * 60_000)
      await s.platform.outbox.drain()
    }

    assert.deepEqual(await s.records.list(accountId, 'documents'), [])
    assert.deepEqual(s.platform.mail.sent.map(m => [m.text, m.attachments?.map(a => a.filename)]), [[`Đã rà soát.\n\nLegan could not make the Word or PowerPoint file yet, so its working file is attached instead.\n\nAttached: ${path}.`, [path]]])
  })
}

test('when the linked document was edited while the agent worked, the reply keeps the working file and says why', async t => {
  const s = await setup(t)
  const { accountId, computer, spec } = await started(s)
  await computer.finish(spec, 'Bản một.', [{ path: 'report.md', content: REPORT }])
  await drainUntilSent(s)
  s.platform.mail.sent.length = 0

  const address = await s.handle.replyAddress(accountId, 'ISS-1')
  const reply = fixture('2-reply.eml').replace('task+w-7kq2xz9mpa@in.legan.app', address)
  await sendEmail(s, reply, { to: address })
  await s.handle.processNext()
  await s.platform.outbox.drain()
  const [second] = await computer.claim()
  assert.ok(second)
  s.platform.mail.sent.length = 0
  const doc = await s.records.get(accountId, 'documents', `doc-${spec.id}`)
  await s.records.mutate(accountId, 'browser', [{ mutationId: 'edit', collection: 'documents', id: `doc-${spec.id}`, op: 'patch', baseRev: doc?.rev, data: { body: [{ type: 'p', id: 'hand', text: 'Sửa tay.' }] } }])
  await computer.finish(second, 'Bản hai.', [{ path: 'report.md', content: '# Bản hai\n\nĐã thêm tiền cọc.\n' }])
  await drainUntilSent(s)

  assert.deepEqual(names(s), ['report.md'])
  assert.match(s.platform.mail.sent[0]?.text ?? '', /was edited while Legan worked, so Legan’s version was not applied/)
})

async function secondRun(s: Setup, accountId: AccountId, computer: Awaited<ReturnType<typeof started>>['computer'], { mail, more } = { mail: 'CAF9z8y7x6', more: '' }) {
  const address = await s.handle.replyAddress(accountId, 'ISS-1')
  await sendEmail(s, fixture('2-reply.eml').replace('task+w-7kq2xz9mpa@in.legan.app', address).replace('CAF9z8y7x6', mail).replace('On Tue, ', `${more}On Tue, `), { to: address })
  await s.handle.processNext()
  await s.platform.outbox.drain()
  const [second] = await computer.claim()
  assert.ok(second)
  s.platform.mail.sent.length = 0
  return second
}

test('a run that edits the report and makes a deck replies with the Word file and then the PowerPoint, once', async t => {
  const s = await setup(t)
  const { accountId, computer, spec } = await started(s)
  await computer.finish(spec, 'Bản một.', [{ path: 'report.md', content: REPORT }])
  await drainUntilSent(s)
  const second = await secondRun(s, accountId, computer)
  assert.match(second.prompt, /This work item has no deck yet\./)
  await computer.finish(second, 'Đã sửa báo cáo và làm slide.', [{ path: 'report.md', content: `${REPORT}\n## Tiền cọc\n\nHai tháng.\n` }, { path: 'deck.json', content: DECK }, { path: 'ghi-chu.txt', content: 'ghi chú' }])
  await drainUntilSent(s)

  assert.equal(s.platform.mail.sent.length, 1)
  assert.deepEqual(names(s), ['ghi-chu.txt', 'Báo cáo rà soát hợp đồng.docx', 'Kế hoạch thuê nhà.pptx'])
  assert.ok(isZip(s.platform.mail.sent[0]?.attachments?.[1]?.content))
  assert.ok(isZip(s.platform.mail.sent[0]?.attachments?.[2]?.content))
  assert.equal(s.platform.mail.sent[0]?.text, 'Đã sửa báo cáo và làm slide.\n\nAttached: ghi-chu.txt, Báo cáo rà soát hợp đồng.docx, Kế hoạch thuê nhà.pptx.')

  await s.platform.db.tx(tx => s.platform.outbox.add(tx, 'runs.settled.channels', `${second.id}:again`, { runId: second.id, accountId }))
  await s.platform.outbox.drain()
  assert.equal(s.platform.mail.sent.length, 1)
})

test('slides that Legan could not put into the deck go back as their file, at once, with the reason and no word about an edit', async t => {
  const s = await setup(t)
  const { accountId, computer, spec } = await started(s)
  await computer.finish(spec, 'Bản một.', [{ path: 'report.md', content: REPORT }])
  await drainUntilSent(s)
  const second = await secondRun(s, accountId, computer)
  await computer.finish(second, 'Đã làm slide.', [{ path: 'deck.json', content: DECK }])
  await drainUntilSent(s)
  const third = await secondRun(s, accountId, computer, { mail: 'third', more: 'Slide 2.\n\n' })
  await computer.finish(third, 'Đã sửa slide.', [{ path: 'deck.json', content: DECK }])
  await s.platform.outbox.drain()
  await drainUntilSent(s)
  assert.deepEqual(names(s), ['deck.json'])
  assert.equal(s.platform.mail.sent[0]?.text, 'Đã sửa slide.\n\nLegan saved slides, but could change only “Báo cáo rà soát hợp đồng” here. To change “Kế hoạch thuê nhà”, open it in Legan and ask there. The file is attached.\n\nAttached: deck.json.')
  assert.ok(!s.platform.logs.some(l => l['event'] === 'channels.document_not_ready'))
})

test('when the report was edited while Legan worked, the reply keeps report.md, still carries the new deck, and says why', async t => {
  const s = await setup(t)
  const { accountId, computer, spec } = await started(s)
  await computer.finish(spec, 'Bản một.', [{ path: 'report.md', content: REPORT }])
  await drainUntilSent(s)
  const second = await secondRun(s, accountId, computer)
  const doc = await s.records.get(accountId, 'documents', `doc-${spec.id}`)
  await s.records.mutate(accountId, 'browser', [{ mutationId: 'edit', collection: 'documents', id: `doc-${spec.id}`, op: 'patch', baseRev: doc?.rev, data: { body: [{ type: 'p', id: 'hand', text: 'Sửa tay.' }] } }])
  await computer.finish(second, 'Bản hai.', [{ path: 'report.md', content: '# Bản hai\n\nĐã thêm tiền cọc.\n' }, { path: 'deck.json', content: DECK }])
  await drainUntilSent(s)

  assert.deepEqual(names(s), ['report.md', 'Kế hoạch thuê nhà.pptx'])
  assert.equal(s.platform.mail.sent[0]?.text, 'Bản hai.\n\nThe document was edited while Legan worked, so Legan’s version was not applied. Its working file is attached, and the work item has both versions.\n\nAttached: report.md, Kế hoạch thuê nhà.pptx.')
})

test('a request that came by email and was stopped, failed or cut off during the check still gets its report, and is told it was not checked', async t => {
  for (const [event, opening] of [
    [{ type: 'stopped' }, /^The work on [\s\S]* was stopped, but the file was already written\./],
    [{ type: 'failed', error: 'Agent died.' }, /^Legan could not finish [\s\S]*, but the file was already written\./],
    [{ type: 'done', text: '', unchecked: true }, /^Done: /],
  ] as const) {
    const s = await setup(t)
    const { accountId, computer, spec } = await started(s)
    const fileId = await computer.upload(spec, 'report.md', REPORT, true)
    await computer.events(spec, [{ seq: 1, type: 'started' }, { seq: 2, ...event, ...(event.type === 'done' && { files: [fileId] }) }])
    await settleFirst(s, accountId, spec)
    await drainUntilSent(s)
    assert.deepEqual(names(s), ['Báo cáo rà soát hợp đồng.docx'], event.type)
    const text = s.platform.mail.sent[0]?.text ?? ''
    assert.match(text, opening)
    assert.match(text, /Legan did not finish checking the report against your files/)
  }
})

test('a reply carries the report its own run made, also when the person edited the document before the reply went out', async t => {
  const s = await setup(t)
  const { accountId, computer, spec } = await started(s)
  await computer.upload(spec, 'report.md', REPORT, true)
  await computer.events(spec, [{ seq: 1, type: 'started' }, { seq: 2, type: 'stopped' }])
  const release = await holdBack(s.platform, 'runs.settled.channels', spec.id)
  await s.platform.outbox.drain()
  const id = `doc-${spec.id}`
  const doc = await s.records.get(accountId, 'documents', id)
  await s.records.mutate<string>(accountId, 'browser', [{ mutationId: 'edit', collection: 'documents', id, op: 'patch', baseRev: doc?.rev, data: { title: 'Bản của tôi', body: [{ type: 'p', id: 'mine', text: 'Ghi chú riêng của tôi.' }] } }])
  await release()
  await drainUntilSent(s)
  assert.deepEqual(names(s), ['Báo cáo rà soát hợp đồng.docx'])
  const zip = await JSZip.loadAsync(s.platform.mail.sent[0]?.attachments?.[0]?.content ?? '')
  const xml = await zip.file('word/document.xml')?.async('string')
  assert.match(xml ?? '', /Hợp đồng có ba điểm cần sửa/)
  assert.doesNotMatch(xml ?? '', /Ghi chú riêng/)
})

test('a document that came with work on a mail is not changed, and the reply says why and carries Legan’s text', async t => {
  const s = await setup(t)
  const { accountId, computer, spec } = await started(s)
  await computer.finish(spec, 'Đã rà soát.')
  await drainUntilSent(s)
  await s.records.mutate<string>(accountId, 'browser', [{ mutationId: 'rules', collection: 'documents', id: 'doc-rules', op: 'put', data: { title: 'Shop rules', body: [{ type: 'p', id: 'b1', text: 'Open at eight.' }] } }])
  s.platform.mail.sent.length = 0
  await s.runs.start(accountId, { startedBy: accountId, sessionId: 'ses-rules', issueId: 'ISS-1', agent: 'claude', message: 'Open at nine', sources: ['doc-rules'], chosen: ['doc-rules'] })
  const [next] = await computer.claim()
  assert.ok(next)
  await computer.finish(next, 'Done.', [{ path: 'documents/Shop rules.md', content: 'Open at nine.\n' }])
  await drainUntilSent(s)
  assert.deepEqual(names(s), ['Shop rules.md'])
  assert.match(s.platform.mail.sent[0]?.text ?? '', /^Done\.\n\nLegan does not change “Shop rules” in work that holds text from someone else, so this version was not applied\. Its working file is attached\./)
})

for (const [when, second] of [['new', false], ['changed', true]] as const) test(`a ${when} report that can’t be read comes back as its file, with the reason`, async t => {
  const s = await setup(t)
  const { accountId, computer, spec } = await started(s)
  let run = spec
  if (second) {
    await computer.finish(spec, 'Bản một.', [{ path: 'report.md', content: REPORT }])
    await drainUntilSent(s)
    run = await secondRun(s, accountId, computer)
  }
  await computer.finish(run, 'Done.', [{ path: 'report.md', content: '> '.repeat(200) + 'x' }])
  await drainUntilSent(s)
  assert.deepEqual(names(s), ['report.md'])
  assert.match(s.platform.mail.sent[0]?.text ?? '', second ? /^Done\.\n\nLegan’s changes to “[^”]+” were not applied, because report\.md has a problem:\n- / : /^Done\.\n\nLegan’s document was not created, because report\.md has a problem:\n- /)
})
