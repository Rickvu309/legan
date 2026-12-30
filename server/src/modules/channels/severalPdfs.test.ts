import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { HttpError, MailError } from '../../platform/index.ts'
import { testSignIn } from '../identity/index.ts'
import { drawing, finished, passes, WAYS } from './testing/asking.ts'

const titles = ['Hours', 'Rules', 'Fees']
const words = titles.map(title => `${title}.docx`)
const pdfs = titles.map(title => `${title}.pdf`)
const all = [...words, ...pdfs]
const busy = () => new HttpError(503, 'files_busy', 'Busy')
const mail = WAYS.find(way => way.how === 'by mail')!
const data = (title: string) => ({ title, body: [{ type: 'p', id: 'p1', text: 'Open at eight.' }] })

async function changed(t: TestContext, way = mail, refusal: (n: number) => Error | null = () => null, report = false) {
  const drawn = drawing(t, (format, n) => format ? refusal(n) : null)
  const asked = await way.asks(t, 'What time do we open?')
  await finished(asked, [])
  const { s, accountId, computer } = asked
  const given = report ? titles.slice(0, 2) : titles
  const ids = given.map(title => `doc-${title.toLowerCase()}`)
  for (const [i, id] of ids.entries()) {
    const [put] = await s.records.mutate<string>(accountId, 'browser', [{ mutationId: id, collection: 'documents', id, op: 'put', data: data(titles[i]!) }])
    assert.equal(put?.status, 'applied')
  }
  t.mock.method(s.conversation, 'documentsForWork', async () => ({ sources: ids, chosen: ids }))
  t.mock.method(s.runs, 'wroteOutside', async () => false)
  const run = await way.again(asked, report ? 'Change both documents and write a summary. Send each as a PDF.' : 'Change the opening time to nine in all three and send each as a PDF.')
  const files = given.map(title => ({ path: `documents/${title}.md`, content: `${title} now says to open at nine.\n` }))
  assert.deepEqual(run.inputs.map(input => input.path), files.map(file => file.path))
  if (report) files.push({ path: 'report.md', content: '# Summary\n\nOpen at nine.\n' })
  await computer.finish(run, 'Done.', files)
  const docs = drawn.handles[0]
  assert.ok(docs)
  const send = async () => {
    await s.platform.outbox.drain()
    if (!drawn.pdfs()) {
      s.platform.clock.advance(15_000)
      await s.platform.outbox.drain()
    }
  }
  return { s, accountId, run, drawn, docs, send, sent: () => way.sent(s) }
}

for (const way of WAYS) test(`${way.how}, three changed documents bring three Word files followed by their own PDFs`, async t => {
  const c = await changed(t, way)
  await c.send()
  assert.deepEqual(c.sent(), [{ text: 'Done.\n\nAttached: Hours.docx, Rules.docx, Fees.docx, Hours.pdf, Rules.pdf and 1 more.', files: all }])
  assert.equal(new Set(c.drawn.asked.map(call => call.until)).size, 1)
})

test('a busy third PDF is named in the same reply as the first two', async t => {
  const c = await changed(t, mail, n => n === 3 ? busy() : null)
  await c.send()
  assert.deepEqual(c.sent().map(reply => reply.files), [all.slice(0, -1)])
  assert.match(c.sent()[0]?.text ?? '', /The PDF of “Fees” was not ready, but you can try downloading it in Legan\./)
  await passes(c.s)
  assert.equal(c.drawn.pdfs(), 3)
})

test('the first PDF waits for its turn before the other PDFs are made once', async t => {
  const c = await changed(t, mail, n => n === 1 ? busy() : null)
  await c.send()
  assert.deepEqual([c.sent(), c.drawn.pdfs()], [[], 1])
  c.s.platform.clock.advance(30_000)
  await c.s.platform.outbox.drain()
  assert.deepEqual(c.sent().map(reply => reply.files), [all])
  assert.equal(c.drawn.pdfs(), 4)
})

test('only the first PDF starts after the common deadline', async t => {
  const c = await changed(t)
  t.mock.method(c.docs, 'messageDeadline', () => performance.now() - 1)
  await c.send()
  assert.equal(c.drawn.pdfs(), 1)
  assert.match(c.sent()[0]?.text ?? '', /The PDFs of “Rules” and “Fees” were not ready/)
})

test('a PDF with missing letters leaves time for the next document', async t => {
  const c = await changed(t, mail, n => n === 1 ? new HttpError(422, 'pdf_letters', 'Letters') : n === 3 ? busy() : null)
  await c.send()
  assert.deepEqual(c.sent().map(reply => reply.files), [[...words, 'Rules.pdf']])
  assert.match(c.sent()[0]?.text ?? '', /Legan can’t make a PDF of “Hours”\./)
  assert.match(c.sent()[0]?.text ?? '', /The PDF of “Fees” was not ready/)
})

async function changedBeforePdf(t: TestContext, closed: boolean) {
  const c = await changed(t)
  const { s, accountId } = c
  const { put } = s.files
  const changes: string[] = []
  t.mock.method(s.files, 'put', async (...args: Parameters<typeof put>) => {
    const file = await put(...args)
    if (file.name === 'Hours.pdf') {
      const result = await s.records.mutate<string>(accountId, 'browser', closed ? [
        { mutationId: 'private', collection: 'issues', id: 'SHUT-1', op: 'put', data: { title: 'Private', importedPrivate: true } },
        { mutationId: 'move', collection: 'documents', id: 'doc-fees', op: 'patch', data: { issue: 'SHUT-1' } },
      ] : [{ mutationId: 'gone', collection: 'documents', id: 'doc-fees', op: 'delete' }])
      changes.push(...result.map(row => row.status))
    }
    return file
  })
  await c.send()
  assert.deepEqual(changes, closed ? ['applied', 'applied'] : ['applied'])
  return c.sent()
}

test('the PDF and the title of a closed document stay out of the reply', async t => {
  const sent = await changedBeforePdf(t, true)
  assert.equal(sent.length, 1)
  assert.doesNotMatch(JSON.stringify(sent), /Fees/)
})

test('a document deleted before its PDF is made gets no PDF', async t => {
  const sent = await changedBeforePdf(t, false)
  const files = [...words, 'Hours.pdf', 'Rules.pdf']
  assert.deepEqual(sent, [{ text: `Done.\n\nAttached: ${files.join(', ')}.`, files }])
})

test('a report deleted before its PDF is made leaves the PDFs of the other documents', async t => {
  const c = await changed(t, mail, undefined, true)
  const { s, accountId, run } = c
  const { put } = s.files
  const changes: string[] = []
  t.mock.method(s.files, 'put', async (...args: Parameters<typeof put>) => {
    const file = await put(...args)
    if (file.name === 'Summary.docx') {
      const result = await s.records.mutate<string>(accountId, 'browser', [{ mutationId: 'gone', collection: 'documents', id: `doc-${run.id}`, op: 'delete' }])
      changes.push(...result.map(row => row.status))
    }
    return file
  })
  await c.send()
  assert.deepEqual(changes, ['applied'])
  const files = ['Summary.docx', 'Hours.docx', 'Rules.docx', 'Hours.pdf', 'Rules.pdf']
  assert.deepEqual(c.sent(), [{ text: `Done.\n\nAttached: ${files.join(', ')}.`, files }])
})

test('the PDFs of a reply are made one at a time, and another account gets its turn between them', async t => {
  const c = await changed(t)
  const { accountId: other } = await testSignIn(c.s.app, c.s.platform)
  await c.s.records.mutate<string>(other, 'browser', [{ mutationId: 'other', collection: 'documents', id: 'doc-other', op: 'put', data: data('Plan') }])
  const order: string[] = []
  let active = 0
  let most = 0
  const { exportFor } = c.docs
  t.mock.method(c.docs, 'exportFor', async (...args: Parameters<typeof exportFor>) => {
    if (!args[4]) return exportFor(...args)
    order.push(args[1])
    active++
    most = Math.max(most, active)
    try {
      const made = await exportFor(...args)
      if (made?.fileName === 'Rules.pdf') {
        const next = await exportFor(other, 'doc-other', null, args[3], 'pdf')
        if (next) order.push(next.fileName)
      }
      return made
    } finally {
      active--
    }
  })
  await c.send()
  assert.equal(most, 1)
  assert.deepEqual(order, ['doc-hours', 'doc-rules', 'Plan.pdf', 'doc-fees'])
})

test('a mail tried again keeps its first attachments even when another PDF is ready', async t => {
  const c = await changed(t, mail, n => n === 3 ? busy() : null)
  const sent: string[][] = []
  c.s.platform.mail.send = async message => {
    sent.push((message.attachments ?? []).map(file => file.filename))
    if (sent.length === 1) throw new MailError(429, 'daily_quota_exceeded')
  }
  await c.send()
  await passes(c.s)
  assert.deepEqual(sent, [all.slice(0, -1), all.slice(0, -1)])
  assert.equal(c.drawn.pdfs(), 4)
})
