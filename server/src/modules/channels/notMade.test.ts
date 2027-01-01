import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { HttpError, type AccountId, type Outbox, type Platform } from '../../platform/index.ts'
import { DeckEngineError, decks, type DeckFile } from '../decks/index.ts'
import { documents } from '../documents/index.ts'
import { an, texts } from './testing/chatting.ts'
import { fixture, linkBot, postUpdate, privateMessage, runner, sendEmail, setup, signIn } from './testing/support.ts'

const REPORT = '# Lease review\n\nThree points.\n'
const DECK = JSON.stringify({ slides: [{ layout: 'title', title: 'Lease plan' }] })

const refuses = (code: string) => () => new HttpError(code.startsWith('document') ? 422 : 503, code, 'internal words')

async function answering(t: TestContext, refusal: (accountId: AccountId, documentId: string, tries: number) => Error | null, given: (platform: Platform) => Platform = platform => platform) {
  const asked: string[] = []
  const deadlines: (number | undefined)[] = []
  const { start } = documents
  t.mock.method(documents, 'start', (platform: Platform, use: Parameters<typeof start>[1]) => {
    const made = start(given(platform), use)
    const { exportFor } = made
    made.exportFor = async (accountId, documentId, version, until) => {
      asked.push(documentId)
      deadlines.push(until)
      const error = refusal(accountId, documentId, asked.filter(id => id === documentId).length)
      if (error) throw error
      return exportFor(accountId, documentId, version, until)
    }
    return made
  })
  const s = await setup(t)
  const { accountId, headers } = await signIn(s, 'an@khachhang.vn')
  const computer = await runner(s, accountId)
  await computer.claim()
  await sendEmail(s, fixture('1-new-request.eml'))
  await s.handle.processNext()
  await s.platform.outbox.drain()
  const [spec] = await computer.claim()
  assert.ok(spec)
  s.platform.mail.sent.length = 0
  const mails = () => s.platform.mail.sent.map(mail => [mail.text, (mail.attachments ?? []).map(file => file.filename)] as const)
  const passes = async (seconds: number, times = 1) => {
    for (let time = 0; time < times; time++) {
      s.platform.clock.advance(seconds * 1_000)
      await s.platform.outbox.drain()
    }
  }
  return { s, accountId, headers, computer, spec, asked, deadlines, mails, passes }
}

for (const [code, line] of [['document_too_large', 'is too large to send'], ['document_too_slow', 'took too long to make']] as const) {
  test(`a reply whose file ${line} goes out at once with Legan’s own file and a line that says so`, async t => {
    const c = await answering(t, refuses(code))
    await c.computer.finish(c.spec, 'Done.', [{ path: 'report.md', content: REPORT }])
    await c.passes(10)
    assert.deepEqual(c.mails(), [[`Done.\n\nThe Word or PowerPoint file ${line}. Open the issue in Legan for the document.\n\nAttached: report.md.`, ['report.md']]])
    assert.equal(c.asked.length, 1)
  })
}

test('a reply that waits for its file lets the replies behind it go out, and goes out itself when the file is made', async t => {
  let isBusy = true
  const c = await answering(t, () => (isBusy ? new HttpError(503, 'files_busy', 'internal words') : null))
  const { s } = c
  await linkBot(s, c.accountId, an)
  await s.platform.outbox.drain()
  await postUpdate(s, privateMessage(an, { text: 'What is a lease?' }))
  await s.handle.processNext()
  await s.platform.outbox.drain()
  const [other] = await c.computer.claim()
  assert.ok(other)
  s.telegramCalls.length = 0
  await c.computer.finish(c.spec, 'Done.', [{ path: 'report.md', content: REPORT }])
  await c.computer.finish(other, 'A contract to use a place.')
  await s.platform.outbox.drain()
  assert.deepEqual([c.asked.length, c.mails().length], [1, 0])
  assert.ok(texts(s).some(text => text.startsWith('A contract to use a place.')))
  await c.passes(30, 3)
  assert.equal(c.mails().length, 0)
  isBusy = false
  await c.passes(30)
  assert.deepEqual(c.mails().map(([, names]) => names), [['Lease review.docx']])
})

for (const [code, tries, seconds] of [['files_busy', 20, 30], ['file_not_made', 6, 600]] as const) {
  test(`a reply whose file stays away with ${code} goes out after ${tries} tries with what there is`, async t => {
    const c = await answering(t, refuses(code))
    await c.computer.finish(c.spec, 'Done.', [{ path: 'report.md', content: REPORT }])
    await c.passes(seconds, 25)
    assert.deepEqual(c.mails(), [['Done.\n\nThe Word or PowerPoint file could not be made just now. Open the issue in Legan for the document.\n\nAttached: report.md.', ['report.md']]])
    assert.equal(c.asked.length, tries)
  })
}

for (const [code, other, tries] of [['files_busy', 'file_not_made', 20], ['file_not_made', 'files_busy', 6]] as const) {
  test(`tries that ended with ${other} do not count towards the ${tries} of ${code}`, async t => {
    const c = await answering(t, (_account, _document, asked) => refuses(asked <= 4 ? other : code)())
    await c.computer.finish(c.spec, 'Done.', [{ path: 'report.md', content: REPORT }])
    for (let pass = 0; pass < 4 + tries - 1; pass++) await c.passes(600)
    assert.deepEqual([c.asked.length, c.mails().length], [4 + tries - 1, 0])
    await c.passes(600)
    assert.deepEqual(c.mails().map(([, names]) => names), [['report.md']])
    assert.equal(c.asked.length, 4 + tries)
  })
}

async function whileTaking(t: TestContext, ends: (tries: number) => Error | null) {
  let taken = 0
  const c = await answering(t, () => null, platform => {
    const { outbox } = platform
    const on: Outbox['on'] = (topic, handler) => outbox.on(topic, topic !== 'runs.settled.documents' ? handler : async message => {
      const error = ends(++taken)
      if (error) throw error
      await handler(message as Parameters<typeof handler>[0])
    })
    return { ...platform, outbox: { ...outbox, on } }
  })
  return { ...c, taken: () => taken }
}

const isBusy = () => Object.assign(new Error('report.md waits for its turn'), { retryAfterMs: 5_000 })

test('a reply that came first waits for its document without holding it up, and carries it', async t => {
  const c = await whileTaking(t, () => null)
  const { db, outbox } = c.s.platform
  await db.tx(tx => outbox.add(tx, 'runs.settled.channels', `${c.spec.id}:first`, { runId: c.spec.id, accountId: c.accountId }))
  await c.computer.finish(c.spec, 'Done.', [{ path: 'report.md', content: REPORT }])
  await outbox.drain()
  assert.equal(c.taken(), 1)
  assert.deepEqual(await outbox.tries('runs.settled.channels', `${c.spec.id}:first`), { failures: 0, waits: 0 })
  await c.passes(2)
  assert.deepEqual(c.mails().map(([, names]) => names), [['Lease review.docx']])
})

test('a reply still carries its file when its document waited more than six times for a turn, also with a failure in between', async t => {
  const c = await whileTaking(t, tries => (tries === 3 ? new Error('the connection failed') : tries <= 12 ? isBusy() : null))
  await c.computer.finish(c.spec, 'Done.', [{ path: 'report.md', content: REPORT }])
  await c.passes(15, 11)
  assert.deepEqual([c.taken(), c.mails().length], [11, 0])
  await c.passes(15, 3)
  assert.deepEqual(c.mails().map(([, names]) => names), [['Lease review.docx']])
})

test('a reply whose document waits on and on goes out five minutes after the run ended with what there is, and the document is made later without a second mail', async t => {
  let isWaiting = true
  const c = await whileTaking(t, () => (isWaiting ? isBusy() : null))
  const madeDocument = async () => (await c.s.records.get(c.accountId, 'issues', 'ISS-1'))?.data?.['document']
  await c.computer.finish(c.spec, 'Done.', [{ path: 'report.md', content: REPORT }])
  await c.passes(15, 19)
  assert.equal(c.mails().length, 0)
  await c.passes(15)
  const sent = c.mails()
  assert.deepEqual(sent.map(([text, names]) => [text.includes('could not make the Word or PowerPoint file yet'), names]), [[true, ['report.md']]])
  assert.notEqual(await madeDocument(), `doc-${c.spec.id}`)
  isWaiting = false
  await c.passes(15)
  assert.equal(await madeDocument(), `doc-${c.spec.id}`)
  await c.passes(600, 2)
  assert.deepEqual(c.mails(), sent)
})

test('a reply whose document failed six times goes out with what there is', async t => {
  const c = await whileTaking(t, tries => (tries % 2 ? new Error('the connection failed') : isBusy()))
  await c.computer.finish(c.spec, 'Done.', [{ path: 'report.md', content: REPORT }])
  await c.passes(5, 20)
  assert.deepEqual([c.taken(), c.mails().length], [10, 0])
  await c.passes(5, 2)
  assert.deepEqual(c.mails().map(([text, names]) => [text.includes('could not make the Word or PowerPoint file yet'), names]), [[true, ['report.md']]])
})

test('of two results the one that can be made comes as a file, and the line is about the other', async t => {
  const c = await answering(t, (_account, documentId, tries) => (documentId.startsWith('doc-') && tries > 1 ? refuses('document_too_large')() : null))
  const { s } = c
  await c.computer.finish(c.spec, 'First.', [{ path: 'report.md', content: REPORT }])
  await c.passes(10)
  assert.deepEqual(c.mails().map(([, names]) => names), [['Lease review.docx']])
  const address = await s.handle.replyAddress(c.accountId, 'ISS-1')
  await sendEmail(s, fixture('2-reply.eml').replace('task+w-7kq2xz9mpa@in.legan.app', address), { to: address })
  await s.handle.processNext()
  await s.platform.outbox.drain()
  const [second] = await c.computer.claim()
  assert.ok(second)
  s.platform.mail.sent.length = 0
  c.deadlines.length = 0
  await c.computer.finish(second, 'Second.', [{ path: 'report.md', content: `${REPORT}\nOne more.\n` }, { path: 'deck.json', content: DECK }])
  await c.passes(10)
  assert.deepEqual(c.mails(), [['Second.\n\nThe Word or PowerPoint file is too large to send. Open the issue in Legan for the document.\n\nAttached: report.md, Lease plan.pptx.', ['report.md', 'Lease plan.pptx']]])
  assert.equal(c.deadlines.length, 2)
  assert.ok(c.deadlines[0] !== undefined && c.deadlines[0] === c.deadlines[1], 'both files wait until the same time')
})

for (const [status, code, looks, line] of [
  [422, 'document_over_limit', 1, 'This document is too large for Legan to work on. Split it into two documents. Your message is kept in the issue.'],
  [503, 'document_open_timeout', 5, 'It took too long to open the document. Send your message again. If it happens again, split the document in two. Your message is kept in the issue.'],
  [503, 'document_not_ready', 5, 'Legan could not open the document just now. Send your message again. Your message is kept in the issue.'],
] as const) {
  test(`a message whose document is refused with ${code} is answered after ${looks} ${looks === 1 ? 'try' : 'tries'}, and nothing starts`, async t => {
    const c = await answering(t, () => null)
    const { s } = c
    await c.computer.finish(c.spec, 'Done.')
    await c.passes(10)
    s.platform.mail.sent.length = 0
    const { mock } = t.mock.method(s.runs, 'start', async () => {
      throw new HttpError(status, code, 'internal words')
    })
    const address = await s.handle.replyAddress(c.accountId, 'ISS-1')
    await sendEmail(s, fixture('2-reply.eml').replace('task+w-7kq2xz9mpa@in.legan.app', address), { to: address })
    for (let look = 0; look < 8; look++) {
      while (await s.handle.processNext()) {}
      await c.passes(61)
    }
    assert.equal(mock.callCount(), looks)
    assert.ok(c.mails().some(([text]) => text.startsWith(line)), JSON.stringify(c.mails()))
    assert.deepEqual(await c.computer.claim(), [])
  })
}

const NOT_JUST_NOW = 'Done.\n\nThe Word or PowerPoint file could not be made just now. Open the issue in Legan for the document.\n\nAttached: deck.json.'
const TOO_LARGE = NOT_JUST_NOW.replace('could not be made just now', 'is too large to send')
const FILES = [{ path: 'deck.json', content: DECK }]

async function withEngine(t: TestContext, failure: (tries: number) => Error | null) {
  const deck = { id: 'lease-plan' } as unknown as DeckFile
  let tries = 0
  const { start } = decks
  t.mock.method(decks, 'start', (...args: Parameters<typeof start>) => {
    const made = start(...args)
    made.draft = async () => ({ deck, rev: 1, complete: true, beganEmpty: true })
    made.check = async () => deck
    made.outline = async () => [{ id: 's1', title: 'Lease plan', texts: ['Lease plan'], notes: '' }]
    made.file = async () => {
      const error = failure(++tries)
      if (error) throw error
      return new TextEncoder().encode('slides')
    }
    return made
  })
  const c = await answering(t, () => null)
  const told = () => c.s.platform.logs.flatMap(line => (line['event'] === 'documents.file_not_made' ? [[line['reason'], line['detail']]] : []))
  return { ...c, tries: () => tries, told }
}

for (const [reason, tries, seconds, said] of [['no_slot', 20, 30, NOT_JUST_NOW], ['stopped', 20, 30, NOT_JUST_NOW], ['memory', 2, 600, TOO_LARGE], ['over_message_20000001', 2, 600, TOO_LARGE], ['memory_shared', 6, 600, NOT_JUST_NOW], ['timeout', 6, 600, NOT_JUST_NOW]] as const) {
  test(`a reply with a deck whose engine answers ${reason} goes out once, after ${tries} tries, with the run’s own files and a line that says so`, async t => {
    const c = await withEngine(t, () => new DeckEngineError(reason))
    await c.computer.finish(c.spec, 'Done.', FILES)
    await c.passes(seconds, 25)
    assert.deepEqual(c.mails(), [[said, ['deck.json']]])
    assert.equal(c.tries(), tries)
    await c.s.platform.db.tx(tx => c.s.platform.outbox.add(tx, 'runs.settled.channels', `${c.spec.id}:again`, { runId: c.spec.id, accountId: c.accountId }))
    await c.passes(seconds, 25)
    assert.equal(c.mails().length, 1, 'the same message again sends nothing more')
  })
}

for (const [reason, tries] of [['memory', 2], ['memory_shared', 3]] as const) {
  test(`a reply with a deck that is made on try ${tries}, after ${reason}, goes out once, with the deck`, async t => {
    const c = await withEngine(t, now => (now < tries ? new DeckEngineError(reason) : null))
    await c.computer.finish(c.spec, 'Done.', FILES)
    await c.passes(600, 25)
    assert.deepEqual(c.mails(), [['Done.\n\nAttached: Lease plan.pptx.', ['Lease plan.pptx']]])
    assert.equal(c.tries(), tries)
  })
}

test('a download of a deck is refused with the codes of a Word file, the log says what kind of failure it was, and a deck that is gone is not found', async t => {
  let failure: Error | null = null
  const c = await withEngine(t, () => failure)
  await c.computer.finish(c.spec, 'Done.', FILES)
  await c.passes(10)
  const path = `/api/documents/deck-${c.spec.id}/export`
  const busy = { code: 'files_busy', message: 'Many files are being made right now. Try again in a minute.' }
  const notMade = { code: 'file_not_made', message: 'The file could not be made. Try again.' }
  for (const [error, refusal, line] of [
    [new DeckEngineError('no_slot'), busy, ['busy', undefined]],
    [new DeckEngineError('stopped'), busy, ['busy', undefined]],
    [new DeckEngineError('memory_shared'), notMade, ['lost', 'deck engine: memory_shared']],
    [new DeckEngineError('timeout'), notMade, ['lost', 'deck engine: timeout']],
    [new DeckEngineError('over_waiting_24000001'), notMade, ['lost', 'deck engine: over_waiting']],
    [new DeckEngineError('This shape has no size'), notMade, ['lost', 'deck engine: engine_error']],
    [new TypeError('no such slide'), notMade, ['lost', 'deck engine: other']],
  ] as const) {
    failure = error
    for (const format of ['', '?format=pdf']) {
      const res = await c.s.app.request(path + format, { headers: c.headers })
      assert.deepEqual([res.status, await res.json()], [503, { error: refusal }])
      assert.deepEqual(c.told().at(-1), line)
    }
  }
  for (const reason of ['memory', 'over_message_20000001', 'over_text_8000001']) {
    failure = new DeckEngineError(reason)
    for (const [format, message] of [
      ['', 'This deck is too large to download as PowerPoint. Download it as PDF, or split it into two decks.'],
      ['?format=pdf', 'This deck is too large to download as PDF. Split it into two decks.'],
    ] as const) {
      const res = await c.s.app.request(path + format, { headers: c.headers })
      assert.deepEqual([res.status, await res.json()], [422, { error: { code: 'deck_too_large', message } }])
      assert.deepEqual(c.told().at(-1), ['deck_over_limit', undefined])
    }
  }
  failure = null
  assert.equal((await c.s.app.request(path, { headers: c.headers })).status, 200)
  failure = new DeckEngineError('memory')
  await c.s.records.mutate(c.accountId, 'browser', [{ mutationId: 'gone', collection: 'documents', id: `deck-${c.spec.id}`, op: 'delete' }])
  assert.equal((await c.s.app.request(path, { headers: c.headers })).status, 404)
})
