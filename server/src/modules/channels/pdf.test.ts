import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { DatabaseTimeout, HttpError, type AccountId } from '../../platform/index.ts'
import { documents } from '../documents/index.ts'
import type { RunSpec } from '../machines/index.ts'
import { email, MAIL_RAW_BUDGET } from './email/adapter.ts'
import { asksForPdf } from './pdf.ts'
import { ASK_LIMITS, askedFor } from './store.ts'
import { an, history, onTelegram, settleAll, texts } from './testing/chatting.ts'
import { account, postUpdate, privateMessage, runner, sendEmail, setup, signIn, type Runner, type Setup } from './testing/support.ts'

const REPORT = '# Báo cáo rà soát\n\nHợp đồng có ba điểm cần sửa.\n'
const WORD = 'Báo cáo rà soát.docx'
const PDF = 'Báo cáo rà soát.pdf'
const DECK = JSON.stringify({ slides: [{ layout: 'title', title: 'Kế hoạch' }] })
const without = (why: string) => `The PDF ${why}. The Word file is attached.`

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
const documentsSent = (s: Setup) => s.telegramCalls.filter(c => c.method === 'sendDocument').map(c => /filename="([^"]+)"/.exec(c.raw.toString('utf8'))?.[1])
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
  for (const a of [deck, note, stopped]) assert.doesNotMatch(mailed(a.s)[0]?.text ?? '', /\bPDF /)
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

type Ask = { format: string | undefined; until: number | undefined }

type Refusal = (format: string | undefined, tries: number) => Error | null | Promise<Error | null>

function drawing(t: TestContext, refusal: Refusal = () => null, newest = false) {
  const asked: Ask[] = []
  const { start } = documents
  t.mock.method(documents, 'start', (...args: Parameters<typeof start>) => {
    const made = start(...args)
    const { exportFor } = made
    made.exportFor = async (accountId, documentId, version, until, format) => {
      asked.push({ format, until })
      const error = await refusal(format, asked.filter(ask => ask.format === format).length)
      if (error) throw error
      return exportFor(accountId, documentId, newest ? null : version, until, format)
    }
    return made
  })
  return { asked, pdfs: () => asked.filter(({ format }) => format === 'pdf').length }
}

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

test('only the messages of the run’s own account can ask for its PDF', async t => {
  const { s, accountId, run } = await byMail(t, 'Send me the report as a PDF.')
  assert.equal((await askedFor(s.platform.db, accountId, { id: run.id, issueId: 'ISS-1' })).length, 1)
  assert.deepEqual(await askedFor(s.platform.db, account(), { id: run.id, issueId: 'ISS-1' }), [])
})

async function writesAgain({ s, accountId, computer }: Asked, id: string, text: string): Promise<RunSpec> {
  const to = await s.handle.replyAddress(accountId, 'ISS-1')
  s.platform.clock.advance(60_000)
  await sendEmail(s, Buffer.from(mail(text, { id, to, subject: 'Re: Lease' })), { to })
  await settleAll(s)
  const [run] = await computer.claim()
  assert.ok(run)
  s.platform.mail.sent.length = 0
  return run
}

const LEGAN_MAKES_IT = /\nIf the person wants the document as a PDF, save only report\.md and make no PDF of it yourself: Legan makes the PDF from the document\. Do not write about that PDF in your reply: not that it is attached or missing, and not how to get one\.\n/
const UNCHANGED = /\nIf they want that PDF and you leave report\.md as it is, no file goes out with your reply: tell them that they can download the document as a PDF in Legan\.\n/
const FORM = { path: 'Rent form.pdf', content: '%PDF-1.7 filled' }

test('by mail and on Telegram the work is told that Legan makes the PDF, and one PDF goes out with its own words', async t => {
  const asked = await byMail(t, 'Send me the report as a PDF.')
  assert.match(asked.run.prompt, LEGAN_MAKES_IT)
  assert.doesNotMatch(asked.run.prompt, UNCHANGED)
  await finished(asked)
  assert.deepEqual(mailed(asked.s), [{ text: `Đã rà soát.\n\nAttached: ${WORD}, ${PDF}.`, files: [WORD, PDF] }])

  const s = await setup(t)
  const accountId = account()
  await onTelegram(s, accountId)
  const computer = await runner(s, accountId)
  await computer.claim()
  await postUpdate(s, privateMessage(an, { text: 'Write a lease memo as a PDF' }))
  await settleAll(s)
  const [run] = await computer.claim()
  assert.match(run?.prompt ?? '', LEGAN_MAKES_IT)
  assert.ok(run)
  s.telegramCalls.length = 0
  await finished({ s, computer, run })
  assert.deepEqual(texts(s), [`Đã rà soát.\n\nAttached: ${WORD}, ${PDF}.`])
  assert.deepEqual(documentsSent(s), [WORD, PDF])
})

test('a PDF the work saved goes out beside the document and its PDF, and alone when there is no document', async t => {
  const both = await byMail(t, 'Fill in the form and send the report as a PDF.')
  assert.match(both.run.prompt, /\nA PDF of something else, such as a filled form, is a file like any other: save it\.\n/)
  await finished(both, [{ path: 'report.md', content: REPORT }, FORM])
  const alone = await byMail(t, 'Fill in the form as a PDF.')
  await finished(alone, [FORM])
  assert.deepEqual([both, alone].map(a => mailed(a.s).map(m => m.files)), [[[FORM.path, WORD, PDF]], [[FORM.path]]])
})

test('work that changes the document is told the same, and work that leaves it as it is says where the PDF is because no file goes out', async t => {
  const asked = await byMail(t, 'Write a report.')
  await finished(asked)
  const run = await writesAgain(asked, 'm2', 'Send it to me as a PDF.')
  assert.match(run.prompt, LEGAN_MAKES_IT)
  assert.match(run.prompt, UNCHANGED)
  await finished({ ...asked, run }, [])
  assert.deepEqual(mailed(asked.s).map(m => m.files), [[]])
  const next = await writesAgain(asked, 'm3', 'Add the deposit and send a PDF.')
  await finished({ ...asked, run: next }, [{ path: 'report.md', content: `${REPORT}\nTiền cọc hai tháng.\n` }])
  assert.deepEqual(mailed(asked.s).map(m => m.files), [[WORD, PDF]])
})

test('of two results the Word file brings the PDF, after both files', async t => {
  const asked = await byMail(t, 'Write a report.')
  await finished(asked)
  const run = await writesAgain(asked, 'm2', 'Add the deposit, make slides, and send a PDF.')
  await finished({ ...asked, run }, [{ path: 'report.md', content: `${REPORT}\nTiền cọc hai tháng.\n` }, { path: 'deck.json', content: DECK }])
  assert.deepEqual(mailed(asked.s).map(m => m.files), [[WORD, 'Kế hoạch.pptx', PDF]])
})

for (const [what, stops, next] of [
  ['a question', (a: Asked) => a.computer.ask(a.run, 'Which language?'), 'Vietnamese.'],
  ['a run that failed', (a: Asked) => a.computer.fail(a.run, 'No file'), 'Try again.'],
] as const) {
  test(`the ask for a PDF still counts after ${what}, until a run has finished`, async t => {
    const asked = await byMail(t, 'Send me the report as a PDF.')
    await stops(asked)
    await settleAll(asked.s)
    const run = await writesAgain(asked, 'm2', next)
    await finished({ ...asked, run })
    assert.deepEqual(mailed(asked.s).map(m => m.files), [[WORD, PDF]])

    const later = await writesAgain(asked, 'm3', 'Add the deposit.')
    await finished({ ...asked, run: later }, [{ path: 'report.md', content: `${REPORT}\nTiền cọc hai tháng.\n` }])
    assert.deepEqual(mailed(asked.s).map(m => m.files), [[WORD]])
  })
}

test('a run that finished in the app also ends an ask for a PDF', async t => {
  const asked = await byMail(t, 'Send me the report as a PDF.')
  const { s, accountId, computer } = asked
  await computer.fail(asked.run, 'No file')
  await settleAll(s)
  const sessionId = (await s.runs.latestForIssue(accountId, 'ISS-1'))?.sessionId ?? ''
  await s.runs.start(accountId, { sessionId, issueId: 'ISS-1', message: 'Again', agent: 'claude' })
  const [again] = await computer.claim()
  assert.ok(again)
  s.platform.mail.sent.length = 0
  await finished({ ...asked, run: again })
  assert.deepEqual(mailed(s).map(m => m.files), [[WORD, PDF]])
  await finished({ ...asked, run: await writesAgain(asked, 'm2', 'Add the deposit.') }, [{ path: 'report.md', content: `${REPORT}\nTiền cọc.\n` }])
  assert.deepEqual(mailed(s).map(m => m.files), [[WORD]])
})

for (const again of [false, true]) test(`an ask for a PDF ${again ? 'stays with its own issue when the number is given to a new one' : 'counts for later work on the same issue'}`, async t => {
  const asked = await byMail(t, 'Send me the report as a PDF.')
  const { s, accountId, computer } = asked
  await computer.fail(asked.run, 'No file')
  await settleAll(s)
  s.platform.clock.advance(60_000)
  if (again) {
    await shut(asked)
    await s.records.mutate<string>(accountId, 'browser', [{ mutationId: 'gone', op: 'delete', collection: 'issues', id: 'ISS-1' }])
    s.platform.clock.advance(60_000)
    const [made] = await s.records.mutate<string>(accountId, 'browser', [{ mutationId: 'new', op: 'put', collection: 'issues', id: 'ISS-1', data: { title: 'Rent', status: 'todo' } }])
    assert.equal(made?.status, 'applied')
    s.platform.clock.advance(60_000)
  }
  await s.runs.start(accountId, { sessionId: 'later', issueId: 'ISS-1', message: 'Write a report', agent: 'claude' })
  const [run] = await computer.claim()
  assert.ok(run)
  s.platform.mail.sent.length = 0
  await finished({ ...asked, run })
  assert.deepEqual(mailed(s).map(m => m.files), [again ? [WORD] : [WORD, PDF]])
})

for (const [what, first, files, looks] of [
  ['with no earlier ask, the reply does not list the agent sessions of the account', 'Review the lease.', [WORD], 0],
  ['with an earlier ask, the reply lists the agent sessions once', 'Send me the report as a PDF.', [WORD, PDF], 1],
] as const) {
  test(what, async t => {
    const asked = await byMail(t, first)
    await asked.computer.fail(asked.run, 'No file')
    await settleAll(asked.s)
    const run = await writesAgain(asked, 'm2', 'Try again.')
    const { mock } = t.mock.method(asked.s.records, 'list')
    await finished({ ...asked, run })
    assert.deepEqual(mailed(asked.s).map(m => m.files), [files])
    assert.equal(mock.calls.filter(({ arguments: [, collection, options] }) => collection === 'agentSessions' && !options?.ids).length, looks)
  })
}

for (const [what, failure] of [['fails', () => new Error('internal words')], ['takes the database too long', () => new DatabaseTimeout('query', 'ordinary work', 30_000)]] as const) {
  test(`when it cannot be read whether a PDF was asked for because the look ${what}, the reply goes out once with its Word file after 3 tries and says nothing about a PDF`, async t => {
    const asked = await byMail(t, 'Send me the report as a PDF.')
    const { s } = asked
    await asked.computer.fail(asked.run, 'No file')
    await settleAll(s)
    const run = await writesAgain(asked, 'm2', 'Try again.')
    const { list } = s.records
    let looks = 0
    t.mock.method(s.records, 'list', async (...args: Parameters<typeof list>) => {
      if (args[1] !== 'agentSessions' || args[2]?.ids) return list(...args)
      looks++
      throw failure()
    })
    await asked.computer.finish(run, 'Đã rà soát.', [{ path: 'report.md', content: REPORT }])
    for (let i = 0; i < 10; i++) {
      await s.platform.outbox.drain()
      s.platform.clock.advance(60_000)
    }
    assert.deepEqual(mailed(s), [{ text: `Đã rà soát.\n\nAttached: ${WORD}.`, files: [WORD] }])
    assert.equal(looks, 3)
    assert.equal(s.platform.logs.filter(line => line['event'] === 'channels.pdf_ask_not_read').length, 1)
  })
}

test('a PDF that the database is too slow for is given up after 3 tries, and the reply goes out once with its Word file and says why', async t => {
  const asked = await byMail(t, 'Send me the report as a PDF.')
  const { s } = asked
  let looks = 0
  t.mock.method(s.files, 'kept', async () => {
    looks++
    throw new DatabaseTimeout('query', 'ordinary work', 30_000)
  })
  await asked.computer.finish(asked.run, 'Đã rà soát.', [{ path: 'report.md', content: REPORT }])
  for (let i = 0; i < 10; i++) {
    await s.platform.outbox.drain()
    s.platform.clock.advance(60_000)
  }
  assert.deepEqual(mailed(s), [{ text: `Đã rà soát.\n\n${without('could not be made just now')}\n\nAttached: ${WORD}.`, files: [WORD] }])
  assert.equal(looks, 3)
})

function reading(t: TestContext) {
  const read: unknown[] = []
  const { adapter } = email
  t.mock.method(email, 'adapter', (...args: Parameters<typeof adapter>) => {
    const made = adapter(...args)
    const { ownWords } = made
    made.ownWords = payload => {
      read.push(payload)
      return ownWords(payload)
    }
    return made
  })
  return read
}

async function alsoSaid({ s, run }: Asked, messages: readonly string[]) {
  for (const [i, text] of messages.entries()) {
    await s.platform.db.query(
      `insert into channels_inbound overriding system value
       select (jsonb_populate_record(i, jsonb_build_object('id', i.id || $2::text, 'source_id', i.source_id || $2::text, 'seq', i.seq + 1000 + $2::int, 'payload', jsonb_set(i.payload, '{parsed,text}', to_jsonb($3::text))))).*
       from channels_inbound i where run_id = $1 order by seq limit 1`,
      [run.id, String(i + 1), text],
    )
  }
}

const FILE_NAMED = 'Read lease.pdf.'
const many = (count: number) => Array.from({ length: count }, () => FILE_NAMED)

for (const [what, first, later, files, reads] of [
  ['a message without the word is not read', 'Review the lease.', ['Add the deposit.', 'Shorter.'], [WORD], 0],
  ['the first message that asks ends the look', 'Read lease.pdf.', ['Read lease.pdf.', 'Send a PDF.'], [WORD, PDF], 1],
  ['the last message within the limit still asks', 'Send a PDF.', many(ASK_LIMITS.messages - 1), [WORD, PDF], ASK_LIMITS.messages],
  ['only the newest messages are read', 'Send a PDF.', many(ASK_LIMITS.messages), [WORD], ASK_LIMITS.messages],
  ['only as many characters are read as the limit allows', 'Send a PDF.', [`${FILE_NAMED}${'x'.repeat(ASK_LIMITS.characters / 2)}`, `${FILE_NAMED}${'x'.repeat(ASK_LIMITS.characters / 2)}`], [WORD], 1],
] as const) {
  for (const earlier of [false, true]) test(`${what}, ${earlier ? 'in earlier work on the issue' : 'in the work that is answered'}`, async t => {
    const read = reading(t)
    const asked = await byMail(t, first)
    await alsoSaid(asked, later)
    let { run } = asked
    if (earlier) {
      await asked.computer.fail(run, 'No file')
      await settleAll(asked.s)
      run = await writesAgain(asked, 'm2', 'Try again.')
    }
    await finished({ ...asked, run })
    assert.deepEqual(mailed(asked.s).map(m => m.files), [files])
    assert.equal(read.length, reads)
  })
}

for (const earlier of [false, true]) for (const [what, place, files, reads] of [
  ['at the last place that is searched brings the PDF', ASK_LIMITS.searched, [WORD, PDF], 1],
  ['behind the last place that is searched is not read', ASK_LIMITS.searched + 1, [WORD], 0],
] as const) {
  test(`a request ${what}, ${earlier ? 'in earlier work on the issue' : 'in the work that is answered'}`, async t => {
    const read = reading(t)
    const asked = await byMail(t, 'Send a PDF.')
    await alsoSaid(asked, Array.from({ length: place - (earlier ? 2 : 1) }, () => 'Add the deposit.'))
    let { run } = asked
    if (earlier) {
      await asked.computer.fail(run, 'No file')
      await settleAll(asked.s)
      run = await writesAgain(asked, 'm2', 'Try again.')
    }
    await finished({ ...asked, run })
    assert.deepEqual(mailed(asked.s).map(m => m.files), [files])
    assert.equal(read.length, reads)
  })
}

test('the messages of the answered work are looked at before those of earlier work, and share one limit', async t => {
  const read = reading(t)
  const asked = await byMail(t, 'Send a PDF.')
  await asked.computer.fail(asked.run, 'No file')
  await settleAll(asked.s)
  const run = await writesAgain(asked, 'm2', FILE_NAMED)
  await alsoSaid({ ...asked, run }, many(ASK_LIMITS.messages - 1))
  await finished({ ...asked, run })
  assert.deepEqual(mailed(asked.s).map(m => m.files), [[WORD]])
  assert.equal(read.length, ASK_LIMITS.messages)
})

test('a reply that is sent again carries the PDF its first try stored, also when a new one cannot be made', async t => {
  const drawn = drawing(t)
  const s = await setup(t)
  const { accountId, headers } = await signIn(s, 'an@khachhang.vn')
  await onTelegram(s, accountId)
  await s.records.mutate<string>(accountId, 'browser', [{ mutationId: 'tpl', collection: 'documentTemplates', id: 'legal-memo', op: 'put', data: { id: 'legal-memo', name: 'Legal memo', layout: 'legal-memo', fields: [{ id: 'to', label: 'To' }] } }])
  const computer = await runner(s, accountId)
  await computer.claim()
  await postUpdate(s, privateMessage(an, { text: 'Write a lease memo as a PDF' }))
  await settleAll(s)
  const [run] = await computer.claim()
  assert.ok(run)
  s.telegramCalls.length = 0
  const busy = (call: { method: string }) => {
    if (call.method === 'sendDocument') return { status: 429, body: { ok: false, error_code: 429, parameters: { retry_after: 1 } } }
    s.telegramAnswer.next = busy
    return null as never
  }
  s.telegramAnswer.next = busy
  await computer.finish(run, 'Xong.', [{ path: 'report.md', content: REPORT }, { path: 'template.json', content: JSON.stringify({ template: 'legal-memo', fields: { to: 'Ban giám đốc' } }) }])
  await s.platform.outbox.drain()
  s.telegramAnswer.next = null
  assert.match(texts(s).join(), new RegExp(PDF))
  assert.equal(s.telegramCalls.filter(c => c.method === 'sendDocument').length, 1)

  const doc = await s.records.get<string>(accountId, 'documents', `doc-${run.id}`)
  await s.records.mutate<string>(accountId, 'browser', [{ mutationId: 'edit', collection: 'documents', id: `doc-${run.id}`, op: 'patch', baseRev: doc?.rev, data: { fields: { to: '合同部' } } }])
  assert.equal((await s.app.request(`/api/documents/doc-${run.id}/export?version=1&format=pdf`, { headers })).status, 422)
  s.telegramCalls.length = 0
  s.platform.clock.advance(10 * 60_000)
  await s.platform.outbox.drain()
  assert.deepEqual(documentsSent(s), [WORD, PDF])
  assert.equal(drawn.pdfs(), 1)
})

test('work on an issue that became private is answered without the PDF, its name or a word about it', async t => {
  const asked = await byMail(t, 'Send me the report as a PDF.')
  const { s, accountId, run } = asked
  await s.records.mutate(accountId, 'browser', [{ mutationId: 'shut', op: 'patch', collection: 'issues', id: 'ISS-1', data: { importedPrivate: true } }])
  await finished(asked)
  assert.deepEqual(mailed(s).map(m => m.files), [[]])
  assert.match(mailed(s)[0]?.text ?? '', /^Work on one of your issues /)
  assert.doesNotMatch(mailed(s)[0]?.text ?? '', /PDF|Báo cáo/)
  assert.equal(await s.files.kept(accountId, `channels:export:${run.id}:pdf`, false), null)
})

const noPdfMade = async (s: Setup, accountId: AccountId, run: RunSpec) => assert.equal(await s.files.kept(accountId, `channels:export:${run.id}:pdf`, false), null)

test('work that was given something no longer shared is answered without files and without a PDF', async t => {
  const asked = await byMail(t, 'Review the lease.')
  const { s, accountId, computer } = asked
  await finished(asked)
  await s.records.mutate(accountId, 'browser', [{ mutationId: 'given', op: 'put', collection: 'issues', id: 'ABC-1', data: { title: 'Rent', team: null, status: 'todo', priority: 'none', assignee: null, creator: null, labels: [] } }])
  await s.runs.start(accountId, { sessionId: asked.run.sessionId, issueId: 'ISS-1', agent: 'claude', message: 'Use the rent', sources: ['ABC-1'] })
  const [run] = await computer.claim()
  assert.ok(run)
  await s.platform.db.query("update channels_inbound set run_id = $1, payload = jsonb_set(payload, '{parsed,text}', '\"Send a PDF\"')", [run.id])
  s.platform.mail.sent.length = 0
  await s.records.mutate(accountId, 'browser', [{ mutationId: 'shut', op: 'patch', collection: 'issues', id: 'ABC-1', data: { importedPrivate: true } }])
  await finished({ ...asked, run })
  assert.deepEqual(mailed(s).map(m => m.files), [[]])
  assert.match(mailed(s)[0]?.text ?? '', /^Work on one of your issues /)
  await noPdfMade(s, accountId, run)
})

const deleted = ({ s, accountId, run }: Asked) => s.records.mutate(accountId, 'browser', [{ mutationId: 'gone', op: 'delete', collection: 'documents', id: `doc-${run.id}` }])
const shut = ({ s, accountId }: Asked) => s.records.mutate(accountId, 'browser', [{ mutationId: 'shut', op: 'patch', collection: 'issues', id: 'ISS-1', data: { importedPrivate: true } }])

test('a document that was deleted before the reply went out gives no PDF and no word about one', async t => {
  const drawn = drawing(t, async () => {
    await deleted(asked)
    return null
  })
  const asked = await byMail(t, 'Send me the report as a PDF.')
  await finished(asked)
  assert.ok(!mailed(asked.s)[0]?.files.some(name => name === WORD || name === PDF))
  assert.doesNotMatch(mailed(asked.s)[0]?.text ?? '', /PDF/)
  assert.equal(drawn.pdfs(), 0)
})

for (const [what, happens, files] of [
  ['its document is deleted', async (asked: Asked) => void (await deleted(asked)), ['report.md']],
  ['its issue is private', async (asked: Asked) => void (await shut(asked)), []],
  ['its Word file is refused', async () => new HttpError(422, 'document_too_large', 'internal words'), ['report.md']],
] as const) {
  test(`a PDF that is stored already does not go out once ${what}`, async t => {
    drawing(t, async () => (await happens(asked)) ?? null)
    const asked = await byMail(t, 'Send me the report as a PDF.')
    const { s, accountId, run } = asked
    const key = `channels:export:${run.id}:pdf`
    await s.files.put(accountId, { name: PDF, body: Buffer.from('%PDF-'), source: 'export', outside: true, idempotencyKey: key })
    assert.equal((await s.files.kept(accountId, key, true))?.name, PDF)
    await finished(asked)
    assert.deepEqual(mailed(s).map(m => m.files), [files])
    assert.doesNotMatch(mailed(s)[0]?.text ?? '', /PDF|\.pdf/)
  })
}

const GONE = 'You deleted the issue Legan was working on, so nothing from it is sent.'

for (const [when, isDrawing, drawn] of [['before its files are made', false, 0], ['while its PDF is being made', true, 1]] as const) {
  test(`when the issue is deleted ${when}, the reply carries no Word file and no PDF, only the fixed line`, async t => {
    const gone: unknown[] = []
    const remove = async ({ s, accountId }: Asked) => {
      gone.push(...(await s.records.mutate(accountId, 'browser', [{ mutationId: 'gone', op: 'delete', collection: 'issues', id: 'ISS-1' }])).map(({ status }) => status))
    }
    const made = drawing(t, async format => {
      if (isDrawing && format === 'pdf') await remove(asked)
      return null
    })
    const asked = await byMail(t, 'Send me the report as a PDF.')
    if (!isDrawing) await remove(asked)
    await finished(asked)
    assert.deepEqual(gone, ['applied'])
    assert.equal(made.pdfs(), drawn)
    assert.deepEqual(mailed(asked.s), [{ text: GONE, files: [] }])
  })
}

test('a stored file is found only by its own account and with the same mark, and looking changes nothing', async t => {
  const s = await setup(t)
  const [mine, other] = [account(), account()]
  const { id } = await s.files.put(mine, { name: 'a.pdf', body: Buffer.from('a'), source: 'export', outside: false, idempotencyKey: 'k' })
  const found = async (accountId: AccountId, outside: boolean) => (await s.files.kept(accountId, 'k', outside))?.id ?? null
  assert.deepEqual([await found(mine, true), await found(other, false), await found(mine, false)], [null, null, id])
  assert.equal((await s.files.meta(mine, id))?.outside, false)
})

test('the PDF names a private issue no more than the Word file does', async t => {
  const linked: unknown[] = []
  drawing(t, async (format, tries) => {
    if (format || tries > 1) return null
    const { s, accountId, run } = asked
    linked.push(...(await s.records.mutate<string>(accountId, 'browser', [{ mutationId: 'i', op: 'put', collection: 'issues', id: 'SHUT-1', data: { title: 'Salary review', importedPrivate: true } }])).map(result => result.status))
    const doc = await s.records.get<string>(accountId, 'documents', `doc-${run.id}`)
    linked.push(...(await s.records.mutate<string>(accountId, 'browser', [{ mutationId: 'l', op: 'patch', collection: 'documents', id: `doc-${run.id}`, baseRev: doc?.rev, data: { body: [{ type: 'issue', id: 'x1', ref: 'SHUT-1' }] } }])).map(result => result.status))
    return null
  }, true)
  const asked = await byMail(t, 'Send me the report as a PDF.')
  const { s, accountId, run } = asked
  await finished(asked)
  assert.deepEqual(mailed(s).map(m => m.files), [[WORD, PDF]])
  assert.deepEqual(linked, ['applied', 'applied'])
  const pdf = await s.files.kept(accountId, `channels:export:${run.id}:pdf`, true)
  assert.ok(pdf)
  const text = JSON.stringify((await s.files.text(accountId, pdf.id))?.lines)
  assert.match(text, /A private issue in Legan/)
  assert.doesNotMatch(text, /SHUT-1|Salary/)
})

test('when neither the PDF nor the Word file goes along, the reply names the Word file as too large and says nothing about the PDF', async t => {
  drawing(t, format => (format === 'pdf' ? new HttpError(422, 'document_too_large', 'internal words') : null))
  const asked = await byMail(t, 'Send me the report as a PDF.')
  await finished(asked, [{ path: 'report.md', content: REPORT }, { path: 'data.txt', content: 'x'.repeat(MAIL_RAW_BUDGET - 100) }])
  const [sent] = mailed(asked.s)
  assert.deepEqual(sent?.files, ['data.txt'])
  assert.match(sent?.text ?? '', new RegExp(`Too large to attach here: ${WORD}`))
  assert.doesNotMatch(sent?.text ?? '', /PDF|The Word file is attached/)
})

async function answeredWithPdf(t: TestContext) {
  const s = await setup(t, { thread: 'on' })
  const { accountId, headers } = await signIn(s, 'an@khachhang.vn')
  await onTelegram(s, accountId)
  const computer = await runner(s, accountId)
  await computer.claim()
  await postUpdate(s, privateMessage(an, { caption: 'Review it, as PDF', ...FILE }))
  await settleAll(s)
  const [run] = await computer.claim()
  assert.ok(run)
  s.telegramCalls.length = 0
  const remove = async () => {
    const reply = (await history(s, headers)).find(e => JSON.stringify(e).includes(PDF))
    assert.deepEqual(((reply?.content['files'] ?? []) as Array<{ name: string }>).map(f => f.name), [WORD, PDF])
    assert.equal((await s.app.request(`/api/bot/entries/${reply?.id}`, { method: 'DELETE', headers })).status, 200)
  }
  const recorded = async () => JSON.stringify([await history(s, headers), (await s.platform.db.query('select payload from channels_sends where account_id = $1', [accountId])).rows])
  return { s, accountId, computer, run, remove, recorded }
}

test('a deleted reply leaves the name of its PDF in no message and in no record of what was sent, like that of its Word file', async t => {
  const { s, accountId, computer, run, remove, recorded } = await answeredWithPdf(t)
  await finished({ s, computer, run })
  assert.deepEqual(documentsSent(s), [WORD, PDF])
  const delivery = (await s.records.list<string>(accountId, 'activity')).find(a => a.data?.['delivery'])
  assert.deepEqual(((delivery?.data?.['attach'] ?? []) as Array<{ name: string }>).map(f => f.name), [WORD, PDF])
  for (const name of [WORD, PDF]) assert.ok((await recorded()).includes(name), name)
  await remove()
  for (const name of [WORD, PDF]) assert.ok(!(await recorded()).includes(name), name)
})

test('a reply that is deleted before its PDF went out sends no PDF any more', async t => {
  const { s, computer, run, remove, recorded } = await answeredWithPdf(t)
  const busy = (call: { method: string; raw: Buffer }) => {
    if (call.method === 'sendDocument' && call.raw.toString('utf8').includes(PDF)) return { status: 429, body: { ok: false, error_code: 429, parameters: { retry_after: 1 } } }
    s.telegramAnswer.next = busy
    return null as never
  }
  s.telegramAnswer.next = busy
  await computer.finish(run, 'Đã rà soát.', [{ path: 'report.md', content: REPORT }])
  await s.platform.outbox.drain()
  s.telegramAnswer.next = null
  assert.deepEqual(documentsSent(s), [WORD, PDF])
  await remove()
  s.telegramCalls.length = 0
  s.platform.clock.advance(10 * 60_000)
  await s.platform.outbox.drain()
  assert.deepEqual(documentsSent(s), [])
  assert.ok(!(await recorded()).includes(PDF))
})
