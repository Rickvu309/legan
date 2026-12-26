import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { HttpError, type AccountId } from '../../platform/index.ts'
import { documents } from '../documents/index.ts'
import { an, texts } from './testing/chatting.ts'
import { fixture, linkBot, postUpdate, privateMessage, runner, sendEmail, setup, signIn } from './testing/support.ts'

const REPORT = '# Lease review\n\nThree points.\n'
const DECK = JSON.stringify({ slides: [{ layout: 'title', title: 'Lease plan' }] })

const refuses = (code: string) => () => new HttpError(code.startsWith('document') ? 422 : 503, code, 'internal words')

async function answering(t: TestContext, refusal: (accountId: AccountId, documentId: string, tries: number) => Error | null) {
  const asked: string[] = []
  const deadlines: (number | undefined)[] = []
  const { start } = documents
  t.mock.method(documents, 'start', (...args: Parameters<typeof start>) => {
    const made = start(...args)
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
  const { accountId } = await signIn(s, 'an@khachhang.vn')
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
  return { s, accountId, computer, spec, asked, deadlines, mails, passes }
}

for (const [code, line] of [['document_too_large', 'is too large to send'], ['document_too_slow', 'took too long to make']] as const) {
  test(`a reply whose file ${line} goes out at once with Legan’s own file and a line that says so`, async t => {
    const c = await answering(t, refuses(code))
    await c.computer.finish(c.spec, 'Done.', [{ path: 'report.md', content: REPORT }])
    await c.passes(10)
    assert.deepEqual(c.mails(), [[`Done.\n\nThe Word or PowerPoint file ${line}. Open the work item in Legan for the document.\n\nAttached: report.md.`, ['report.md']]])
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
    assert.deepEqual(c.mails(), [['Done.\n\nThe Word or PowerPoint file could not be made just now. Open the work item in Legan for the document.\n\nAttached: report.md.', ['report.md']]])
    assert.equal(c.asked.length, tries)
  })
}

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
  assert.deepEqual(c.mails(), [['Second.\n\nThe Word or PowerPoint file is too large to send. Open the work item in Legan for the document.\n\nAttached: report.md, Lease plan.pptx.', ['report.md', 'Lease plan.pptx']]])
  assert.equal(c.deadlines.length, 2)
  assert.ok(c.deadlines[0] !== undefined && c.deadlines[0] === c.deadlines[1], 'both files wait until the same time')
})

for (const [status, code, looks, line] of [
  [422, 'document_over_limit', 1, 'This document is too large for Legan to work on. Split it into two documents. Your message is kept in the issue.'],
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
