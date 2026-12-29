import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { DatabaseTimeout, HttpError, type AccountId } from '../../platform/index.ts'
import { email, MAIL_RAW_BUDGET } from './email/adapter.ts'
import { ASK_LIMITS, askedFor } from './store.ts'
import { alsoSaid, byMail, DECK, documentsSent, drawing, finished, mailed, PDF, REPORT, WORD, writesAgain, type Asked } from './testing/asking.ts'
import { an, history, onTelegram, settleAll, texts } from './testing/chatting.ts'
import { account, postUpdate, privateMessage, runner, setup, signIn, type Setup } from './testing/support.ts'

const without = (why: string) => `The PDF ${why}. The Word file is attached.`

const NOT_SEARCHED = 'If you asked for a PDF, write PDF again in your next message. Legan did not look at all your messages.'

const FILE = { document: { file_id: 'F1', file_unique_id: 'U1', file_name: 'lease.pdf', file_size: 19 } }

test('only the messages of the run’s own account can ask for its PDF', async t => {
  const { s, accountId, run } = await byMail(t, 'Send me the report as a PDF.')
  assert.equal((await askedFor(s.platform.db, accountId, { id: run.id, issueId: 'ISS-1' })).length, 1)
  assert.deepEqual(await askedFor(s.platform.db, account(), { id: run.id, issueId: 'ISS-1' }), [])
})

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

test('the work leaves PDF delivery to Legan whether it changes the document or leaves it as it is', async t => {
  const asked = await byMail(t, 'Write a report.')
  await finished(asked)
  const run = await writesAgain(asked, 'm2', 'Send it to me as a PDF.')
  assert.match(run.prompt, LEGAN_MAKES_IT)
  assert.doesNotMatch(run.prompt, UNCHANGED)
  await finished({ ...asked, run }, [])
  assert.deepEqual(mailed(asked.s).map(m => m.files), [[PDF]])
  const next = await writesAgain(asked, 'm3', 'Add the deposit and send a PDF.')
  assert.match(next.prompt, LEGAN_MAKES_IT)
  assert.doesNotMatch(next.prompt, UNCHANGED)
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
    assert.equal(mailed(asked.s)[0]?.text.includes(NOT_SEARCHED), first === 'Send a PDF.' && files.length === 1)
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
    assert.equal(mailed(asked.s)[0]?.text.includes(NOT_SEARCHED), files.length === 1)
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

const noPdfMade = async (s: Setup, accountId: AccountId, run: Asked['run']) => assert.equal(await s.files.kept(accountId, `channels:export:${run.id}:pdf`, false), null)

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
