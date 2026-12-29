import assert from 'node:assert/strict'
import { test } from 'node:test'
import { HttpError } from '../../platform/index.ts'
import { MAIL_RAW_BUDGET } from './email/adapter.ts'
import { asksForPdf } from './pdf.ts'
import { byMail, documentsSent, drawing, finished, mailed, PDF, REPORT, WORD, type Asked } from './testing/asking.ts'
import { an, history, onTelegram, settleAll, texts } from './testing/chatting.ts'
import { account, postUpdate, privateMessage, runner, setup, signIn } from './testing/support.ts'

const without = (why: string) => `The PDF ${why}. The Word file is attached.`

const forward = (words: string, theirs: string) => `${words}\r\n\r\n---------- Forwarded message ---------\r\nFrom: Mara Quill <mara@northwind-legal.example>\r\nDate: Mon, Dec 14, 2026 at 9:12 AM\r\nSubject: The PDF\r\nTo: An Nguyen <an@khachhang.vn>\r\n\r\n${theirs}`

const originsOf = async ({ s, headers }: Asked) => (await history(s, headers)).map(({ author, origin }) => [author, origin])
const startOf = (bytes: Uint8Array | undefined) => Buffer.from(bytes ?? []).subarray(0, 5).toString('latin1')

test('the word PDF asks for a PDF; a file name, an address or a longer word does not', () => {
  for (const words of ['PDF', 'Send it as a pdf, please.', 'Gửi tôi bản PDF.', '(Pdf)', 'Word/PDF', 'as .pdf', 'Read report.pdf and send a PDF', 'https://example.com/a PDF', '“PDF”', 'PDF-file']) assert.equal(asksForPdf(words), true, words)
  for (const words of ['', 'Read report.pdf', 'Read the Final PDF.docx', 'lease_pdf', 'pdfs', 'https://example.com/pdf', 'see example.com/pdf/lease', 'www.example.com/a-pdf', 'pdf@example.com', 'https://example.com/?as=pdf']) assert.equal(asksForPdf(words), false, words)
})

test('a very long word does not ask for a PDF, and the word PDF after it still does', () => {
  for (const shape of ['a', 'a.', '+/']) {
    const long = shape.repeat(200_000 / shape.length)
    const from = performance.now()
    assert.deepEqual([asksForPdf(long), asksForPdf(`${long} PDF`), asksForPdf(`${long}pdf`)], [false, true, false], shape)
    assert.ok(performance.now() - from < 2000, shape)
  }
})

test('a request by mail that says PDF gets the Word file and then the PDF, once, and nothing else about the run changes', async t => {
  const plain = await byMail(t, 'Review the lease and send me the report.')
  const asked = await byMail(t, 'Review the lease and send me the report as a PDF.\r\nAn Nguyen')
  const { s, accountId, run } = asked
  assert.deepEqual([run.mode, run.agent, run.inputs, Object.keys(run)], [plain.run.mode, plain.run.agent, plain.run.inputs, Object.keys(plain.run)])
  assert.deepEqual(await originsOf(plain), [['person', 'outside']])
  assert.deepEqual(await originsOf(asked), await originsOf(plain))
  await finished(plain)
  await finished(asked)
  assert.deepEqual(mailed(plain.s).map(m => m.files), [[WORD]])
  assert.deepEqual(mailed(s), [{ text: `Đã rà soát.\n\nAttached: ${WORD}, ${PDF}.`, files: [WORD, PDF] }])
  const [word, pdf] = s.platform.mail.sent[0]?.attachments ?? []
  assert.deepEqual([startOf(word?.content).slice(0, 2), startOf(pdf?.content)], ['PK', '%PDF-'])

  await s.platform.db.tx(tx => s.platform.outbox.add(tx, 'runs.settled.channels', `${run.id}:again`, { runId: run.id, accountId }))
  await s.platform.outbox.drain()
  assert.equal(s.platform.mail.sent.length, 1)
  const kept = await s.files.put(accountId, { name: 'x', body: Buffer.from('x'), source: 'export', outside: false, idempotencyKey: `channels:export:${run.id}:pdf` })
  const meta = await s.files.meta(accountId, kept.id)
  assert.deepEqual([meta?.name, meta?.outside], [PDF, true])
})

for (const [what, text, subject] of [
  ['only the forwarded part', forward('Review this lease.', 'Please send me the PDF.'), 'Fwd: The PDF'],
  ['only the quoted part', 'Review this lease.\r\n\r\nOn Mon, Dec 14, 2026 at 9:12 AM Mara Quill <mara@northwind-legal.example> wrote:\r\n\r\n> Please send me the PDF.', 'Re: The PDF'],
  ['only a part forwarded with Hungarian headers', 'Review this lease.\r\n\r\nFeladó: Mara Quill <mara@northwind-legal.example>\r\nDátum: 2026. december 14.\r\nTárgy: Lease\r\nCímzett: An Nguyen <an@khachhang.vn>\r\n\r\nPlease send me the PDF.', 'Fwd: Lease'],
  ['only a file name', 'Review lease.pdf.', 'lease.pdf'],
  ['only the signature', 'Review this lease.\r\n\r\n-- \r\nAn Nguyen, PDF Services', 'Lease'],
] as const) {
  test(`when ${what} of a mail says PDF, the reply carries the Word file alone`, async t => {
    const asked = await byMail(t, text, subject)
    await finished(asked)
    assert.deepEqual(mailed(asked.s).map(m => m.files), [[WORD]])
  })
}

test('the subject the person wrote, and their words above a forward, ask for a PDF', async t => {
  for (const [text, subject] of [['Review this lease.', 'Lease review, as PDF'], [forward('Review this and send a PDF.', 'Dear An, see the lease.'), 'Fwd: Lease']] as const) {
    const asked = await byMail(t, text, subject)
    await finished(asked)
    assert.deepEqual(mailed(asked.s).map(m => m.files), [[WORD, PDF]], subject)
  }
})

test('a PDF that cannot be made leaves the reply with its Word file and says so', async t => {
  const asked = await byMail(t, 'Send me the report as a PDF.')
  await finished(asked, [{ path: 'report.md', content: '# Báo cáo rà soát\n\n合同有三点需要修改。\n' }])
  assert.deepEqual(mailed(asked.s), [{ text: `Đã rà soát.\n\nA PDF can’t show all letters in this document. The Word file is attached.\n\nAttached: ${WORD}.`, files: [WORD] }])
  assert.ok(asked.s.platform.logs.some(l => l['event'] === 'channels.pdf_not_sent'))
})

test('a reply with no document and a run that was stopped get no PDF and no word about one', async t => {
  const note = await byMail(t, 'Send a PDF.')
  await finished(note, [{ path: 'ghi-chu.txt', content: 'ghi chú' }])
  const stopped = await byMail(t, 'Send a PDF.')
  await stopped.computer.upload(stopped.run, 'report.md', REPORT, true)
  await stopped.computer.events(stopped.run, [{ seq: 1, type: 'started' }, { seq: 2, type: 'stopped' }])
  await stopped.s.platform.outbox.drain()
  assert.deepEqual([note, stopped].map(a => mailed(a.s).map(m => m.files)), [[['ghi-chu.txt']], [[WORD]]])
  for (const a of [note, stopped]) assert.doesNotMatch(mailed(a.s)[0]?.text ?? '', /\bPDF /)
})

test('a PDF that no longer fits in the mail is left out and named, and the Word file still goes', async t => {
  const asked = await byMail(t, 'Send me the report as a PDF.')
  const { s } = asked
  const room = 20 * 1024
  await finished(asked, [{ path: 'report.md', content: REPORT }, { path: 'data.txt', content: 'x'.repeat(MAIL_RAW_BUDGET - room) }])
  const word = s.platform.mail.sent[0]?.attachments?.[1]?.content.byteLength ?? 0
  assert.ok(word > 0 && word < room, String(word))
  assert.deepEqual(mailed(s).map(m => m.files), [['data.txt', WORD]])
  assert.ok(mailed(s)[0]?.text.includes(PDF))
})

for (const [what, refusal, tries, why] of [
  ['is too large', new HttpError(422, 'document_too_large', 'internal words'), 1, 'is too large to send'],
  ['takes too long', new HttpError(422, 'document_too_slow', 'internal words'), 1, 'took too long to make'],
  ['waits for its turn again and again', new HttpError(503, 'files_busy', 'internal words'), 10, 'could not be made just now'],
  ['fails again and again', new HttpError(503, 'file_not_made', 'internal words'), 3, 'could not be made just now'],
  ['meets a fault nobody expected', new Error('internal words'), 3, 'could not be made just now'],
] as const) {
  test(`when a PDF ${what}, the reply goes out once with its Word file after ${tries} ${tries === 1 ? 'try' : 'tries'} and says why`, async t => {
    const drawn = drawing(t, format => (format === 'pdf' ? refusal : null))
    const asked = await byMail(t, 'Send me the report as a PDF.')
    await asked.computer.finish(asked.run, 'Đã rà soát.', [{ path: 'report.md', content: REPORT }])
    for (let i = 0; i < 25; i++) {
      await asked.s.platform.outbox.drain()
      asked.s.platform.clock.advance(60_000)
    }
    assert.deepEqual(mailed(asked.s), [{ text: `Đã rà soát.\n\n${without(why)}\n\nAttached: ${WORD}.`, files: [WORD] }])
    assert.equal(drawn.pdfs(), tries)
  })
}

test('a PDF that gets its turn later goes out with the Word file, and both keep to one deadline', async t => {
  const drawn = drawing(t, (format, tries) => (format === 'pdf' && tries < 3 ? new HttpError(503, 'files_busy', 'internal words') : null))
  const asked = await byMail(t, 'Send me the report as a PDF.')
  await finished(asked)
  assert.deepEqual(mailed(asked.s).map(m => m.files), [[WORD, PDF]])
  assert.equal(drawn.pdfs(), 3)
  for (let i = 0; i < drawn.asked.length; i += 2) assert.ok(drawn.asked[i]?.until !== undefined && drawn.asked[i]?.until === drawn.asked[i + 1]?.until)
})

test('when the Word file cannot be made, no PDF is made and the line is about the Word file', async t => {
  const drawn = drawing(t, format => (format === 'pdf' ? null : new HttpError(422, 'document_too_large', 'internal words')))
  const asked = await byMail(t, 'Send me the report as a PDF.')
  await finished(asked)
  assert.deepEqual(mailed(asked.s), [{ text: 'Đã rà soát.\n\nThe Word or PowerPoint file is too large to send. Open the work item in Legan for the document.\n\nAttached: report.md.', files: ['report.md'] }])
  assert.equal(drawn.pdfs(), 0)
})

const FILE = { document: { file_id: 'F1', file_unique_id: 'U1', file_name: 'lease.pdf', file_size: 19 } }
const FORWARDED = { forward_origin: { type: 'hidden_user', sender_user_name: 'Mara', date: 1 } }
const QUOTE = 'Send the PDF.'

for (const [what, messages, pdf] of [
  ['a caption that asks for a PDF', [{ caption: 'Review it, as PDF', ...FILE }], true],
  ['typed words that ask for a PDF', [{ text: 'Write a lease memo as a PDF' }], true],
  ['words on one file of an album', [{ ...FILE, media_group_id: 'g' }, { caption: 'Review both, as PDF', ...FILE, media_group_id: 'g' }], true],
  ['a file name alone', [{ caption: 'Review lease.pdf', ...FILE }], false],
  ['a forwarded message that says PDF', [{ text: QUOTE, ...FORWARDED }, { text: 'Summarise it' }], false],
  ['a forwarded file whose caption says PDF', [{ caption: QUOTE, ...FILE, ...FORWARDED }, { text: 'Summarise it' }], false],
  ['a comment that asks for a PDF of the message forwarded before it', [{ text: 'See the lease.', ...FORWARDED }, { text: 'Make a PDF of this' }], true],
  ['a message that is only a quote that says PDF', [{ text: QUOTE, entities: [{ type: 'blockquote', offset: 0, length: QUOTE.length }] }, { text: 'Summarise it' }], false],
  ['the person’s own PDF beside a quote', [{ text: `${QUOTE}\nMake a PDF of this`, entities: [{ type: 'blockquote', offset: 0, length: QUOTE.length }] }], true],
  ['a quoted line that says PDF above the person’s words', [{ text: `${QUOTE}\nAnswer this`, entities: [{ type: 'blockquote', offset: 0, length: QUOTE.length }] }], false],
  ['a message written through another bot that says PDF', [{ text: 'Make a PDF', via_bot: { id: 5, is_bot: true, first_name: 'Helper' } }], false],
  ['words that quote another message', [{ text: 'Answer this', quote: { text: QUOTE, position: 0 } }], false],
] as ReadonlyArray<[string, Array<Record<string, unknown>>, boolean]>) {
  test(`on Telegram, ${what} ${pdf ? 'brings the PDF after the Word file' : 'brings the Word file alone'}`, async t => {
    const s = await setup(t)
    const accountId = account()
    await onTelegram(s, accountId)
    const computer = await runner(s, accountId)
    await computer.claim()
    let date = 1797400000
    for (const fields of messages) {
      if (!fields['media_group_id']) date += 60
      await postUpdate(s, privateMessage(an, { date, ...fields }))
      if (!fields['media_group_id']) await settleAll(s)
    }
    s.platform.clock.advance(60_000)
    await settleAll(s)
    const [run] = await computer.claim()
    assert.ok(run, texts(s).join('\n'))
    s.telegramCalls.length = 0
    await finished({ s, computer, run })
    assert.deepEqual(documentsSent(s), pdf ? [WORD, PDF] : [WORD])
  })
}

test('on Telegram, a PDF that cannot be made is told in the message, and the Word file follows alone', async t => {
  drawing(t, format => (format === 'pdf' ? new HttpError(422, 'document_too_slow', 'internal words') : null))
  const s = await setup(t)
  const accountId = account()
  await onTelegram(s, accountId)
  const computer = await runner(s, accountId)
  await computer.claim()
  await postUpdate(s, privateMessage(an, { text: 'Write a lease memo as a PDF' }))
  await settleAll(s)
  const [run] = await computer.claim()
  assert.ok(run)
  s.telegramCalls.length = 0
  await finished({ s, computer, run })
  assert.deepEqual(texts(s), [`Đã rà soát.\n\n${without('took too long to make')}\n\nAttached: ${WORD}.`])
  assert.deepEqual(documentsSent(s), [WORD])
})

test('a request whose text was already cleared gets the Word file alone', async t => {
  const asked = await byMail(t, 'Send me the report as a PDF.')
  await asked.s.platform.db.query("update channels_inbound set payload = '{}'")
  await finished(asked)
  assert.deepEqual(mailed(asked.s).map(m => m.files), [[WORD]])
})

test('a deleted Telegram message takes the words kept beside its quote with it', async t => {
  const s = await setup(t, { thread: 'on' })
  const { accountId, headers } = await signIn(s, 'an@khachhang.vn')
  await onTelegram(s, accountId)
  await postUpdate(s, privateMessage(an, { text: `${QUOTE}\nWrite about apples`, entities: [{ type: 'blockquote', offset: 0, length: QUOTE.length }] }))
  await settleAll(s)
  const kept = async () => JSON.stringify((await s.platform.db.query("select payload from channels_inbound where kind <> 'start'")).rows)
  assert.match(await kept(), /"own":"Write about apples"/)
  const entry = (await history(s, headers)).find(e => e.text?.includes('apples'))
  assert.equal((await s.app.request(`/api/bot/entries/${entry?.id}`, { method: 'DELETE', headers })).status, 200)
  assert.doesNotMatch(await kept(), /apples|"own"/)
})
