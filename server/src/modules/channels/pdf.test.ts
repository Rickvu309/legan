import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { FileId } from '../../platform/index.ts'
import type { RunSpec } from '../machines/index.ts'
import { MAIL_RAW_BUDGET } from './email/adapter.ts'
import { asksForPdf, NO_PDF, PDF_WAIT_MS, pdfBeside } from './pdf.ts'
import { askedFor } from './store.ts'
import { an, history, onTelegram, settleAll, texts } from './testing/chatting.ts'
import { account, postUpdate, privateMessage, runner, sendEmail, setup, signIn, type Runner, type Setup } from './testing/support.ts'

const REPORT = '# Báo cáo rà soát\n\nHợp đồng có ba điểm cần sửa.\n'
const WORD = 'Báo cáo rà soát.docx'
const PDF = 'Báo cáo rà soát.pdf'
const DECK = JSON.stringify({ slides: [{ layout: 'title', title: 'Kế hoạch' }] })
const SAID = `Legan could not make the PDF, so the Word file is attached without it.`

const mail = (text: string, { id = 'm1', subject = 'Lease', to = 'task@in.legan.app' } = {}) => [
  'Authentication-Results: mx.cloudflare.net; dkim=pass header.d=khachhang.vn; dmarc=pass header.from=khachhang.vn',
  'From: An Nguyen <an@khachhang.vn>', `To: ${to}`, `Subject: ${subject}`, `Message-ID: <${id}@mail.khachhang.vn>`,
  'MIME-Version: 1.0', 'Content-Type: text/plain; charset=UTF-8', '', text, '',
].join('\r\n')

const forward = (words: string, theirs: string) => `${words}\r\n\r\n---------- Forwarded message ---------\r\nFrom: Mara Quill <mara@northwind-legal.example>\r\nDate: Mon, Dec 14, 2026 at 9:12 AM\r\nSubject: The PDF\r\nTo: An Nguyen <an@khachhang.vn>\r\n\r\n${theirs}`

type Asked = { s: Setup; accountId: Awaited<ReturnType<typeof signIn>>['accountId']; computer: Runner; run: RunSpec; headers: Record<string, string> }

async function byMail(t: TestContext, text: string, subject?: string): Promise<Asked> {
  const s = await setup(t)
  const { accountId, headers } = await signIn(s, 'an@khachhang.vn')
  s.platform.mail.sent.length = 0
  const computer = await runner(s, accountId)
  await computer.claim()
  await sendEmail(s, Buffer.from(mail(text, subject === undefined ? {} : { subject })))
  await settleAll(s)
  const [run] = await computer.claim()
  assert.ok(run)
  return { s, accountId, computer, run, headers }
}

async function finished({ s, computer, run }: Pick<Asked, 's' | 'computer' | 'run'>, files = [{ path: 'report.md', content: REPORT }]) {
  await computer.finish(run, 'Đã rà soát.', files)
  for (let i = 0; i < 3; i++) {
    await s.platform.outbox.drain()
    s.platform.clock.advance(10 * 60_000)
  }
}

const originsOf = async ({ s, headers }: Asked) => (await history(s, headers)).map(({ author, origin }) => [author, origin])
const mailed = (s: Setup) => s.platform.mail.sent.map(m => ({ text: m.text, files: (m.attachments ?? []).map(a => a.filename) }))
const startOf = (bytes: Uint8Array | undefined) => Buffer.from(bytes ?? []).subarray(0, 5).toString('latin1')

test('the word PDF asks for a PDF; a file name, an address or a longer word does not', () => {
  for (const words of ['PDF', 'Send it as a pdf, please.', 'Gửi tôi bản PDF.', '(Pdf)', 'Word/PDF', 'as .pdf', 'Read report.pdf and send a PDF', 'https://example.com/a PDF', '“PDF”', 'PDF-file']) assert.equal(asksForPdf(words), true, words)
  for (const words of ['', 'Read report.pdf', 'Read the Final PDF.docx', 'lease_pdf', 'pdfs', 'https://example.com/pdf', 'see example.com/pdf/lease', 'www.example.com/a-pdf', 'pdf@example.com', 'https://example.com/?as=pdf']) assert.equal(asksForPdf(words), false, words)
})

test('a very long word is passed over quickly, and PDF after it still counts', () => {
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
  assert.equal(SAID, NO_PDF.trim())
})

for (const [what, text, subject] of [
  ['only the forwarded part', forward('Review this lease.', 'Please send me the PDF.'), 'Fwd: The PDF'],
  ['only the quoted part', 'Review this lease.\r\n\r\nOn Mon, Dec 14, 2026 at 9:12 AM Mara Quill <mara@northwind-legal.example> wrote:\r\n\r\n> Please send me the PDF.', 'Re: The PDF'],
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
  assert.deepEqual(mailed(asked.s), [{ text: `Đã rà soát.\n\n${SAID}\n\nAttached: ${WORD}.`, files: [WORD] }])
  assert.ok(asked.s.platform.logs.some(l => l['event'] === 'channels.pdf_not_made'))
})

test('a deck, a reply with no document and a run that was stopped get no PDF and no word about one', async t => {
  const deck = await byMail(t, 'Make a deck and a PDF.')
  await finished(deck, [{ path: 'deck.json', content: DECK }])
  const note = await byMail(t, 'Send a PDF.')
  await finished(note, [{ path: 'ghi-chu.txt', content: 'ghi chú' }])
  const stopped = await byMail(t, 'Send a PDF.')
  await stopped.computer.upload(stopped.run, 'report.md', REPORT, true)
  await stopped.computer.events(stopped.run, [{ seq: 1, type: 'started' }, { seq: 2, type: 'stopped' }])
  await stopped.s.platform.outbox.drain()
  assert.deepEqual([deck, note, stopped].map(a => mailed(a.s).map(m => m.files)), [[['Kế hoạch.pptx']], [['ghi-chu.txt']], [[WORD]]])
  for (const a of [deck, note, stopped]) assert.doesNotMatch(mailed(a.s)[0]?.text ?? '', /could not make the PDF/)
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

test('making a PDF ends after its time limit and never fails the reply', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const warned: unknown[] = []
  const log = { warn: (event: string) => { warned.push(event) } }
  const stored = { put: () => Promise.reject(new Error('no room')) }
  const word = { document: 'doc-1', version: 2, outside: false }
  const late = Promise.withResolvers<never>()
  const slow = pdfBeside({ log, stored, docs: { exportFor: () => late.promise } }, account(), 'run-1', word)
  t.mock.timers.tick(PDF_WAIT_MS)
  assert.equal(await slow, null)
  late.reject(new Error('late'))
  assert.equal(await pdfBeside({ log, stored, docs: { exportFor: async () => ({ fileName: 'a.pdf', contentType: 'application/pdf', bytes: new Uint8Array(), outside: false }) } }, account(), 'run-1', word), null)
  assert.deepEqual(warned, ['channels.pdf_not_made', 'channels.pdf_not_made'])
})

test('a PDF is outside when its document is, or when the PDF is', async () => {
  const put: unknown[] = []
  for (const [word, pdf] of [[false, false], [true, false], [false, true]] as const) {
    await pdfBeside({
      log: { warn: () => {} },
      stored: { put: async (_account, input) => { put.push(input.outside); return { id: 'file-1' as FileId } as never } },
      docs: { exportFor: async () => ({ fileName: 'a.pdf', contentType: 'application/pdf', bytes: new Uint8Array(), outside: pdf }) },
    }, account(), 'run-1', { document: 'doc-1', version: null, outside: word })
  }
  assert.deepEqual(put, [false, true, true])
})

const FILE = { document: { file_id: 'F1', file_unique_id: 'U1', file_name: 'lease.pdf', file_size: 19 } }
const FORWARDED = { forward_origin: { type: 'hidden_user', sender_user_name: 'Mara', date: 1 } }
const QUOTE = 'Send the PDF.'

for (const [what, messages, pdf] of [
  ['a caption that asks for a PDF', [{ caption: 'Review it, as PDF', ...FILE }], true],
  ['typed words that ask for a PDF', [{ text: 'Write a lease memo as a PDF' }], true],
  ['words on one file of an album', [{ ...FILE, media_group_id: 'g' }, { caption: 'Review both, as PDF', ...FILE, media_group_id: 'g' }], true],
  ['a file name alone', [{ caption: 'Review lease.pdf', ...FILE }], false],
  ['a forwarded message that says PDF', [{ text: QUOTE, ...FORWARDED }], false],
  ['a forwarded file whose caption says PDF', [{ caption: QUOTE, ...FILE, ...FORWARDED }], false],
  ['a message that is only a quote that says PDF', [{ text: QUOTE, entities: [{ type: 'blockquote', offset: 0, length: QUOTE.length }] }], false],
  ['the person’s own PDF beside a quote', [{ text: `${QUOTE}\nMake a PDF of this`, entities: [{ type: 'blockquote', offset: 0, length: QUOTE.length }] }], true],
  ['a quoted line that says PDF above the person’s words', [{ text: `${QUOTE}\nAnswer this`, entities: [{ type: 'blockquote', offset: 0, length: QUOTE.length }] }], false],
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
    const sent = s.telegramCalls.filter(c => c.method === 'sendDocument').map(c => /filename="([^"]+)"/.exec(c.raw.toString('utf8'))?.[1])
    assert.deepEqual(sent, pdf ? [WORD, PDF] : [WORD])
  })
}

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
  assert.equal((await s.app.request(`/api/bot/entries/${entry?.id}`, { method: 'DELETE', headers })).status, 204)
  assert.doesNotMatch(await kept(), /apples|"own"/)
})

test('only the messages of the run’s own account can ask for its PDF', async t => {
  const { s, accountId, run } = await byMail(t, 'Send me the report as a PDF.')
  assert.equal((await askedFor(s.platform.db, accountId, run.id)).length, 1)
  assert.deepEqual(await askedFor(s.platform.db, account(), run.id), [])
})
