import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { HttpError } from '../../platform/index.ts'
import { DeckEngineError, decks, type DeckFile } from '../decks/index.ts'
import { BROKEN_PDF, LOCKED_PDF, SOUND_PDF, UNUSUAL_PDFS } from '../files/testing/pdfs.ts'
import { MAIL_RAW_BUDGET } from './email/adapter.ts'
import { ASK_LIMITS } from './store.ts'
import { alsoSaid, DECK, drawing, finished, passes, PDF, REPORT, WAYS, WORD, type Asked } from './testing/asking.ts'
import { account } from './testing/support.ts'

type Way = (typeof WAYS)[number]

const ANSWER = 'Đã rà soát.'
const POINT = '{"type":"p","id":"p9","text":"Tiền cọc hai tháng."}'
const NOT_SEARCHED = 'If you asked for a PDF, write PDF again in your next message. Legan did not look at all your messages.'
const PPTX = 'Kế hoạch.pptx'
const DRAWN = ['Lease plan.pptx', 'Lease plan.pdf'] as const
const FIXED = /^Work on one of your issues is done\. /

const refused = (code: string) => new HttpError(code.startsWith('pdf') || code.startsWith('document') ? 422 : 503, code, 'internal words')
const attached = (...files: string[]) => (files.length ? `\n\nAttached: ${files.join(', ')}.` : '')
const answered = (line = '', ...files: string[]) => [{ text: `${ANSWER}${line && `\n\n${line}`}${attached(...files)}`, files }]

const broken = (path: string) => ({ path, content: BROKEN_PDF })

const told = (replies: ReturnType<Way['sent']>, line: string, files: readonly string[]) => assert.deepEqual(replies, answered(line, ...files))

async function withReport(t: TestContext, { asks }: Way, content = REPORT): Promise<Asked> {
  const asked = await asks(t, 'Write a report.')
  await finished(asked, [{ path: 'report.md', content }])
  return asked
}

async function edited({ s, accountId, run }: Asked) {
  const doc = await s.records.get<string>(accountId, 'documents', `doc-${run.id}`)
  const [result] = await s.records.mutate<string>(accountId, 'browser', [{ mutationId: 'edit', collection: 'documents', id: `doc-${run.id}`, op: 'patch', baseRev: doc?.rev, data: { body: [JSON.parse(POINT) as Record<string, unknown>] } }])
  assert.equal(result?.status, 'applied')
}

async function pdfText({ s, accountId }: Asked, runId: string) {
  const kept = (await s.files.kept(accountId, `channels:export:${runId}:pdf`, true)) ?? (await s.files.kept(accountId, `channels:export:${runId}:pdf`, false))
  assert.ok(kept)
  return JSON.stringify((await s.files.text(accountId, kept.id))?.lines)
}

async function shut({ s, accountId, run }: Asked) {
  const results = await s.records.mutate<string>(accountId, 'browser', [
    { mutationId: 'private', op: 'put', collection: 'issues', id: 'SHUT-1', data: { title: 'Salary review', importedPrivate: true } },
    { mutationId: 'move', op: 'patch', collection: 'documents', id: `doc-${run.id}`, data: { issue: 'SHUT-1' } },
  ])
  assert.deepEqual(results.map(({ status }) => status), ['applied', 'applied'])
}

async function removed({ s, accountId, run }: Asked) {
  const [result] = await s.records.mutate<string>(accountId, 'browser', [{ mutationId: 'gone', op: 'delete', collection: 'documents', id: `doc-${run.id}` }])
  assert.equal(result?.status, 'applied')
}

for (const way of WAYS) {
  const { how, asks, again, sent, place } = way

  test(`${how}, a PDF of a document that stays as it is comes once, and the next message brings none`, async t => {
    const asked = await withReport(t, way)
    const run = await again(asked, 'Send me this as a PDF.')
    await finished({ ...asked, run }, [])
    assert.deepEqual(sent(asked.s), answered('', PDF))
    const next = await again(asked, 'Thanks, who wrote it?')
    await finished({ ...asked, run: next }, [])
    assert.deepEqual(sent(asked.s), answered())
  })

  test(`${how}, a PDF asked for with a change comes beside the Word file, and an unchanged document nobody asked for stays away`, async t => {
    const asked = await withReport(t, way)
    const quiet = await again(asked, 'Who wrote this?')
    await finished({ ...asked, run: quiet }, [])
    assert.deepEqual(sent(asked.s), answered())
    const run = await again(asked, 'Add the deposit and send a PDF.')
    await finished({ ...asked, run }, [{ path: 'report.md', content: `${REPORT}\nTiền cọc hai tháng.\n` }])
    assert.deepEqual(sent(asked.s), answered('', WORD, PDF))
  })

  test(`${how}, the PDF holds what the document says when the reply goes out`, async t => {
    const asked = await withReport(t, way)
    const run = await again(asked, 'Send me this as a PDF.')
    await asked.computer.finish(run, ANSWER, [])
    await edited(asked)
    await passes(asked.s)
    assert.deepEqual(sent(asked.s), answered('', PDF))
    const text = await pdfText(asked, run.id)
    assert.match(text, /Tiền cọc hai tháng/)
    assert.doesNotMatch(text, /ba điểm/)
  })

  test(`${how}, a document that is deleted or closed after the work ended is not sent`, async t => {
    for (const [change, isRight] of [
      [removed, (text: string) => text === ANSWER],
      [shut, (text: string) => FIXED.test(text)],
    ] as const) {
      const asked = await withReport(t, way)
      const run = await again(asked, 'Send me this as a PDF.')
      await asked.computer.finish(run, ANSWER, [])
      await change(asked)
      await passes(asked.s)
      const [reply, ...more] = sent(asked.s)
      assert.ok(reply && isRight(reply.text), reply?.text)
      assert.deepEqual([reply.files, more], [[], []])
      assert.doesNotMatch(reply.text, /PDF|\.pdf|Báo cáo/)
    }
  })

  test(`${how}, a document that is deleted while its PDF is made is not sent`, async t => {
    const asked = await withReport(t, way)
    const run = await again(asked, 'Send me this as a PDF.')
    const { put } = asked.s.files
    const stored: string[] = []
    t.mock.method(asked.s.files, 'put', async (...args: Parameters<typeof put>) => {
      const file = await put(...args)
      if (file.name === PDF) {
        stored.push(file.name)
        await removed(asked)
      }
      return file
    })
    await finished({ ...asked, run }, [])
    assert.deepEqual(stored, [PDF])
    assert.deepEqual(sent(asked.s), answered())
  })

  for (const [code, line, tries] of [
    ['document_too_large', 'The PDF is too large to send.', 1],
    ['document_too_slow', 'The PDF took too long to make.', 1],
    ['file_not_made', 'The PDF could not be made just now. You can try to download it in Legan.', 3],
    ['pdf_letters', 'A PDF can’t show all letters in this document. You can download it as a Word file in Legan.', 1],
  ] as const) {
    test(`${how}, the PDF of an unchanged document that is refused with ${code} is told in one line after ${tries} ${tries === 1 ? 'try' : 'tries'}`, async t => {
      const drawn = drawing(t, format => (format === 'pdf' ? refused(code) : null))
      const asked = await withReport(t, way)
      const run = await again(asked, 'Send me this as a PDF.')
      await finished({ ...asked, run }, [])
      assert.deepEqual(sent(asked.s), answered(line))
      assert.equal(drawn.pdfs(), tries)
    })
  }

  test(`${how}, work that gives a PDF of its own gets no second one`, async t => {
    const asked = await withReport(t, way)
    const run = await again(asked, 'Fill in the form as a PDF.')
    await finished({ ...asked, run }, [{ path: 'form.PDF', content: SOUND_PDF }])
    assert.deepEqual(sent(asked.s), answered('', 'form.PDF'))
  })

  test(`${how}, a PDF that Legan can’t open is named in one line, and the other files go out`, async t => {
    const asked = await asks(t, 'Fill in the forms.')
    await finished(asked, [broken('rent.PDF'), { path: 'deposit.pdf', content: SOUND_PDF }, { path: 'locked.pdf', content: LOCKED_PDF }, { path: 'notes.txt', content: 'Two months.' }])
    told(sent(asked.s), 'Legan can’t open rent.PDF, so it isn’t attached. You can find it on the issue.', ['deposit.pdf', 'locked.pdf', 'notes.txt'])
  })

  test(`${how}, a PDF that is unusual but can be opened goes out`, async t => {
    const asked = await asks(t, 'Fill in the forms.')
    const files = Object.values(UNUSUAL_PDFS).map((content, i) => ({ path: `form-${i + 1}.pdf`, content }))
    await finished(asked, files)
    told(sent(asked.s), '', files.map(({ path }) => path))
  })

  for (const [ended, event] of [['stopped', { type: 'stopped' }], ['failed', { type: 'failed', error: 'No connection' }]] as const) {
    test(`${how}, work that ${ended} names a PDF that Legan can’t open and does not say where to find it`, async t => {
      const asked = await asks(t, 'Fill in the form.')
      await asked.computer.upload(asked.run, 'form.pdf', BROKEN_PDF, true)
      await asked.computer.events(asked.run, [{ seq: 1, type: 'started' }, { seq: 2, ...event }])
      await passes(asked.s)
      const [reply, ...more] = sent(asked.s)
      assert.deepEqual([reply?.files, more], [[], []])
      assert.match(reply?.text ?? '', /Legan can’t open form\.pdf, so it isn’t attached\.(?! You can find)/)
    })
  }

  test(`${how}, several PDFs that Legan can’t open are named in one line`, async t => {
    const asked = await asks(t, 'Fill in the forms.')
    await finished(asked, [broken('rent.pdf'), broken('deposit.pdf')])
    told(sent(asked.s), 'Legan can’t open rent.pdf and deposit.pdf, so they aren’t attached. You can find them on the issue.', [])
  })

  test(`${how}, the Word file of the same work goes out instead of a PDF that Legan can’t open, with Legan’s own PDF when it was asked for`, async t => {
    for (const [words, files] of [['Write a report.', [WORD]], ['Write a report as a PDF.', [WORD, PDF]]] as const) {
      const asked = await asks(t, words)
      await finished(asked, [{ path: 'report.md', content: REPORT }, broken('form.pdf')])
      told(sent(asked.s), 'Legan can’t open form.pdf, so the Word file is attached instead.', files)
    }
  })

  test(`${how}, the Word file of a document that stays as it is goes out instead of a PDF that Legan can’t open, with Legan’s own PDF when it was asked for`, async t => {
    const asked = await withReport(t, way)
    for (const [words, files] of [['Fill in the form.', [WORD]], ['Fill in the form as a PDF.', [WORD, PDF]]] as const) {
      const run = await again(asked, words)
      await finished({ ...asked, run }, [broken('form.pdf')])
      told(sent(asked.s), 'Legan can’t open form.pdf, so the Word file is attached instead.', files)
    }
  })

  test(`${how}, the PowerPoint file of a deck goes out instead of a PDF that Legan can’t open`, async t => {
    const asked = await asks(t, 'Make a deck.')
    await finished(asked, [{ path: 'deck.json', content: DECK }])
    const run = await again(asked, 'Fill in the form.')
    await finished({ ...asked, run }, [broken('form.pdf')])
    told(sent(asked.s), 'Legan can’t open form.pdf, so the PowerPoint file is attached instead.', [PPTX])
  })

  test(`${how}, a deck without a design says that it has no PDF, changed or not`, async t => {
    const asked = await asks(t, 'Make a deck and a PDF.')
    await finished(asked, [{ path: 'deck.json', content: DECK }])
    assert.deepEqual(sent(asked.s), answered('This deck can’t be made into a PDF. The PowerPoint file is attached.', PPTX))
    const run = await again(asked, 'Send the slides as a PDF.')
    await finished({ ...asked, run }, [])
    assert.deepEqual(sent(asked.s), answered('This deck can’t be made into a PDF. You can download it as a PowerPoint file in Legan.'))
  })

  test(`${how}, a deck with a design comes as PowerPoint and as PDF, and later as PDF alone`, async t => {
    const drawn = designing(t)
    const asked = await asks(t, 'Make slides and a PDF.')
    await finished(asked, [])
    assert.deepEqual(sent(asked.s), answered('', ...DRAWN))
    const run = await again(asked, 'Send the slides as a PDF again.')
    await finished({ ...asked, run }, [])
    assert.deepEqual(sent(asked.s), answered('', DRAWN[1]))
    assert.deepEqual(drawn, ['pptx', 'pdf', 'pdf'])
  })

  test(`${how}, the PowerPoint file goes out after the engine had no place for its PDF three times`, async t => {
    const drawn = designing(t, kind => (kind === 'pdf' ? new DeckEngineError('no_slot') : null))
    const asked = await asks(t, 'Make slides and a PDF.')
    await finished(asked, [])
    await passes(asked.s)
    assert.deepEqual(sent(asked.s), answered('The PDF could not be made just now. The PowerPoint file is attached.', DRAWN[0]))
    assert.equal(drawn.filter(kind => kind === 'pdf').length, 3)
  })

  test(`${how}, a reply with a Word file tells how to get a PDF when messages of its work were not looked at`, async t => {
    for (const [count, line] of [[ASK_LIMITS.searched - 1, ''], [ASK_LIMITS.searched, NOT_SEARCHED]] as const) {
      const asked = await asks(t, 'Write a report.')
      await alsoSaid(asked, Array.from({ length: count }, () => 'Add the deposit.'), place)
      await finished(asked)
      assert.deepEqual(sent(asked.s), answered(line, WORD), `${count + 1} messages`)
    }
  })

  test(`${how}, a long thread whose earlier work has finished says nothing about a PDF`, async t => {
    const asked = await asks(t, 'Write a report as a PDF.')
    await alsoSaid(asked, Array.from({ length: ASK_LIMITS.searched + 5 }, () => 'Add the deposit.'), place)
    await finished(asked)
    const run = await again(asked, 'Add the rent.')
    await finished({ ...asked, run }, [{ path: 'report.md', content: `${REPORT}\nTiền cọc hai tháng.\n` }])
    assert.deepEqual(sent(asked.s), answered('', WORD))
  })

  test(`${how}, neither an answer without a file nor a deck without a design tells how to get a PDF`, async t => {
    for (const [files, names] of [[[], []], [[{ path: 'deck.json', content: DECK }], [PPTX]]] as const) {
      const asked = await asks(t, 'Write it.')
      await alsoSaid(asked, Array.from({ length: ASK_LIMITS.searched }, () => 'Add the deposit.'), place)
      await finished(asked, [...files])
      assert.deepEqual(sent(asked.s), answered('', ...names))
    }
  })
}

function designing(t: TestContext, failure: (kind: 'pptx' | 'pdf') => Error | null = () => null, bytes = 8) {
  const deck = { id: 'lease-plan' } as unknown as DeckFile
  const drawn: string[] = []
  const { start } = decks
  t.mock.method(decks, 'start', (...args: Parameters<typeof start>) => {
    const made = start(...args)
    let first: string | null = null
    made.draft = async (_accountId, runId) => ((first ??= runId) === runId ? { deck, rev: 1, complete: true, beganEmpty: true } : null)
    made.check = async () => deck
    made.outline = async () => [{ id: 's1', title: 'Lease plan', texts: ['Lease plan'], notes: '' }]
    made.file = async (_accountId, kind) => {
      drawn.push(kind)
      const error = failure(kind)
      if (error) throw error
      return new Uint8Array(bytes)
    }
    return made
  })
  return drawn
}

const [byMail, onTelegram] = WAYS as [Way, Way]

test('a deck whose PDF no longer fits in the mail comes as PowerPoint, and the PDF is named', async t => {
  designing(t, () => null, Math.ceil(MAIL_RAW_BUDGET * 0.6))
  const asked = await byMail.asks(t, 'Make slides and a PDF.')
  await finished(asked, [])
  const [reply] = byMail.sent(asked.s)
  assert.deepEqual(reply?.files, [DRAWN[0]])
  assert.match(reply?.text ?? '', /Too large to attach here: Lease plan\.pdf\./)
})

test('when the PowerPoint file does not fit and its PDF is not made, the reply only names the PowerPoint file as too large', async t => {
  designing(t, kind => (kind === 'pdf' ? new DeckEngineError('too_large') : null), MAIL_RAW_BUDGET + 1)
  const asked = await byMail.asks(t, 'Make slides and a PDF.')
  await finished(asked, [])
  const [reply] = byMail.sent(asked.s)
  assert.deepEqual(reply?.files, [])
  assert.match(reply?.text ?? '', /Too large to attach here: Lease plan\.pptx\./)
  assert.doesNotMatch(reply?.text ?? '', /PDF|The PowerPoint file is attached/)
})

test('a PDF that Legan can’t open stays on the issue, and the person can download it there', async t => {
  const asked = await byMail.asks(t, 'Fill in the form.')
  await finished(asked, [broken('form.pdf')])
  const { s, accountId, headers } = asked
  const comments = (await s.records.list<string>(accountId, 'activity')).flatMap(({ data }) => (data?.['issue'] === 'ISS-1' && data['kind'] === 'comment' && data['who'] === 'legan' ? [data['attach'] as { fileId: string; name: string }[]] : []))
  assert.deepEqual(comments.map(files => files.map(({ name }) => name)), [['form.pdf']])
  const file = await s.app.request(`/api/files/${comments[0]?.[0]?.fileId}`, { headers })
  assert.deepEqual([file.status, await file.text()], [200, BROKEN_PDF])
})

test('a PowerPoint file that does not fit in the mail is not said to be attached instead of a PDF that Legan can’t open', async t => {
  designing(t, () => null, MAIL_RAW_BUDGET + 1)
  const asked = await byMail.asks(t, 'Make slides and fill in the form.')
  await finished(asked, [broken('form.pdf')])
  const [reply] = byMail.sent(asked.s)
  assert.deepEqual(reply?.files, [])
  assert.match(reply?.text ?? '', /Legan can’t open form\.pdf\./)
  assert.match(reply?.text ?? '', /Too large to attach here: Lease plan\.pptx\./)
  assert.doesNotMatch(reply?.text ?? '', /attached instead/)
})

test('a second try sends the PDF that the first one stored, also when the document has changed since', async t => {
  const drawn = drawing(t)
  const asked = await withReport(t, onTelegram)
  const { s } = asked
  const run = await onTelegram.again(asked, 'Send me this as a PDF.')
  const busy = (call: { method: string }) => {
    if (call.method === 'sendDocument') return { status: 429, body: { ok: false, error_code: 429, parameters: { retry_after: 1 } } }
    s.telegramAnswer.next = busy
    return null as never
  }
  s.telegramAnswer.next = busy
  await asked.computer.finish(run, ANSWER, [])
  await s.platform.outbox.drain()
  s.telegramAnswer.next = null
  assert.equal(drawn.pdfs(), 1)
  await edited(asked)
  s.telegramCalls.length = 0
  await passes(s)
  assert.deepEqual(s.telegramCalls.filter(call => call.method === 'sendDocument').length, 1)
  assert.equal(drawn.pdfs(), 1)
  assert.match(await pdfText(asked, run.id), /ba điểm/)
})

test('the document of a run is told only for its own account, and only while it is there and open to Legan', async t => {
  const { handles } = drawing(t)
  for (const change of [removed, shut]) {
    const asked = await withReport(t, byMail)
    const run = await byMail.again(asked, 'Who wrote this?')
    const own = async (accountId = asked.accountId) => (await handles.at(-1)?.ownDocument(accountId, run.id)) ?? null
    assert.deepEqual(await own(), { document: `doc-${asked.run.id}`, outside: true })
    assert.equal(await own(account()), null)
    await change(asked)
    assert.equal(await own(), null)
  }
})
