import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { fixture, runner, sendEmail, setup, signIn, type Setup } from '../testing/support.ts'
import { headerFields, mailFiles, MAX_EMAIL_BYTES, parseEmail } from './email.ts'
import { LARGE_MAIL, readFiles, readMail, withoutQuote } from './large.ts'

const MB = 1024 * 1024
const LINE = `${'A lease has many pages, and each page is read. '.repeat(2)}\r\n`

const lines = (bytes: number) => LINE.repeat(Math.ceil(bytes / LINE.length))
const file = (name: string, bytes: number, fill: number) => ['--part', `Content-Type: application/pdf; name="${name}"`, `Content-Disposition: attachment; filename="${name}"`, 'Content-Transfer-Encoding: base64', '', Buffer.alloc(bytes, fill).toString('base64').replace(/.{76}/g, '$&\r\n')]

function large(id: string, { text = 'Please read the lease.', files = [file('lease.pdf', 2 * MB, 7), file('plan.pdf', MB, 9)] }: { text?: string; files?: string[][] } = {}): string {
  return [
    'Authentication-Results: mx.cloudflare.net; dmarc=pass header.from=khachhang.vn',
    'From: An <an@khachhang.vn>', 'To: task@in.legan.app', `Message-ID: <${id}@mail.khachhang.vn>`, 'Subject: Lease', 'Date: Tue, 15 Dec 2026 13:40:00 +0700',
    'MIME-Version: 1.0', 'Content-Type: multipart/mixed; boundary="part"', '',
    '--part', 'Content-Type: text/plain; charset=UTF-8', '', text, ...files.flat(), '--part--', '',
  ].join('\r\n')
}

const bytesOf = (mail: string) => new Uint8Array(Buffer.from(mail, 'latin1'))
const parsed = (mail: string) => readMail(bytesOf(mail), headerFields(bytesOf(mail)))

function limits(t: TestContext, changed: Partial<typeof LARGE_MAIL>) {
  const before = { ...LARGE_MAIL }
  Object.assign(LARGE_MAIL, changed)
  t.after(() => Object.assign(LARGE_MAIL, before))
  return () => Object.assign(LARGE_MAIL, before)
}

async function answers(s: Setup, mail: string): Promise<[number, unknown, unknown]> {
  const res = await sendEmail(s, mail)
  const { status, reason } = (await res.json()) as { status?: string; reason?: string | null }
  return [res.status, status, reason]
}

test('a large mail and its files are read as a small one is', async () => {
  const mails = {
    'with files': large('files'),
    'with a long text': large('text', { text: lines(3 * MB), files: [] }),
    'with many files': large('many', { files: Array.from({ length: 60 }, (_, i) => file(`page-${i}.pdf`, 30_000, i)) }),
    'one page': large('page', { files: [] }).replace('text/plain', 'text/html').replace('Please read the lease.', `<p>${lines(2 * MB)}</p>`),
    'an answer': `${fixture('2-reply.eml')}\r\n${lines(2 * MB)}`,
  }
  for (const [name, mail] of Object.entries(mails)) {
    const raw = bytesOf(mail)
    assert.ok(raw.byteLength > LARGE_MAIL.bytes, name)
    assert.deepEqual(await readMail(raw, headerFields(raw)), await parseEmail(raw, headerFields(raw)), name)
    assert.deepEqual(await readFiles(raw), await mailFiles(raw), name)
  }
  assert.equal((await parsed(mails['with files'])).attachments.length, 2)
  assert.deepEqual([(await readFiles(bytesOf(mails['with many files']))).files.length, (await readFiles(bytesOf(mails['with many files']))).total], [20, 60])
})

test('the server goes on while it reads a large mail', async () => {
  const mail = large('timer', { text: lines(18 * MB), files: [] })
  let last = performance.now()
  let longest = 0
  let ticks = 0
  const timer = setInterval(() => {
    longest = Math.max(longest, performance.now() - last)
    last = performance.now()
    ticks++
  }, 5)
  await parsed(mail)
  clearInterval(timer)
  assert.ok(ticks > 10, `${ticks} ticks, the longest wait was ${Math.round(longest)} ms`)
})

for (const [limit, changed] of Object.entries({ time: { ms: 1 }, memory: { heapMb: 8 } })) {
  test(`a large mail over the limit on ${limit} is held as one that can’t be read, and the next mail is read`, async t => {
    const s = await setup(t)
    await signIn(s, 'an@khachhang.vn')
    const restore = limits(t, { ...changed, concurrent: 1 })
    assert.deepEqual(await answers(s, large('over', { text: lines(8 * MB), files: [] })), [202, 'held', 'malformed'])
    const { rows } = await s.platform.db.query<{ raw_file_key: string }>('select raw_file_key from channels_inbound')
    assert.equal(rows.length, 1)
    assert.ok(await s.platform.files.open(rows[0]?.raw_file_key ?? ''))
    restore()
    LARGE_MAIL.concurrent = 1
    assert.deepEqual(await answers(s, large('next')), [202, 'accepted', null])
  })
}

test('a large mail that has an error in it is held as one that can’t be read, and the next mail is read', async t => {
  const s = await setup(t)
  await signIn(s, 'an@khachhang.vn')
  limits(t, { concurrent: 1 })
  const broken = large('broken').replace('MIME-Version', `X-Note: ${'word '.repeat(600_000)}\r\nMIME-Version`)
  await assert.rejects(parseEmail(bytesOf(broken), []))
  assert.deepEqual(await answers(s, broken), [202, 'held', 'malformed'])
  assert.deepEqual(await answers(s, large('next')), [202, 'accepted', null])
})

test('large mails are read two at a time, and one that waits too long is not taken', async t => {
  const s = await setup(t)
  await signIn(s, 'an@khachhang.vn')
  assert.deepEqual(await answers(s, fixture('1-new-request.eml')), [202, 'accepted', null])
  assert.deepEqual(await Promise.all(['a', 'b', 'c', 'd', 'e'].map(id => answers(s, large(id)))), Array.from({ length: 5 }, () => [202, 'accepted', null]))
  const restore = limits(t, { waitMs: 1 })
  const sent = await Promise.all(['f', 'g', 'h'].map(id => answers(s, large(id))))
  assert.deepEqual(sent.map(([status]) => status), [202, 202, 503])
  const stored = async () => (await s.platform.db.query<{ n: number }>('select count(*)::int as n from channels_inbound')).rows[0]?.n
  assert.equal(await stored(), 8)
  restore()
  assert.deepEqual(await answers(s, large('h')), [202, 'accepted', null])
  assert.equal(await stored(), 9)
})

test('a mail as large as Legan takes is read, also when it has to wait', async t => {
  limits(t, { concurrent: 1 })
  const raw = bytesOf(large('largest', { text: lines(MAX_EMAIL_BYTES), files: [] })).subarray(0, MAX_EMAIL_BYTES)
  const all = await Promise.all([parsed(large('reads')), readMail(raw, headerFields(raw))])
  assert.deepEqual(all.map(mail => mail.messageId), ['<reads@mail.khachhang.vn>', '<largest@mail.khachhang.vn>'])
})

test('waiting mail counts no longer once it is read, has waited too long or can’t be read', async t => {
  const raw = bytesOf(large('waits'))
  const broken = bytesOf(large('broken', { files: Array.from({ length: 600 }, (_, i) => file(`page-${i}.pdf`, 5_000, i)) }))
  const sizes = { concurrent: 1, waitingBytes: Math.max(raw.byteLength, broken.byteLength) }
  for (const [mail, changed, ended] of [[raw, {}, 'fulfilled'], [raw, { waitMs: 1 }, 'rejected'], [broken, {}, 'rejected']] as const) {
    const restore = limits(t, { ...sizes, ...changed })
    const first = parsed(large('reads'))
    const [waited] = await Promise.allSettled([readMail(mail, [])])
    assert.equal(waited?.status, ended)
    await first
    restore()
    limits(t, sizes)
    await Promise.all([parsed(large('reads')), readMail(raw, [])])
    restore()
  }
})

test('an arriving mail that would make too much mail wait is not taken at once, and the files of accepted mail always wait their turn', async t => {
  const raw = bytesOf(large('waits'))
  limits(t, { concurrent: 1, waitingBytes: 2 * raw.byteLength })
  const taken = [parsed(large('reads')), readFiles(raw), readFiles(raw), parsed(large('waits')), parsed(large('waits'))]
  await assert.rejects(parsed(large('waits')), { status: 503 })
  taken.push(readFiles(raw))
  assert.equal((await Promise.all(taken)).length, 6)
  await parsed(large('waits'))
})

test('a long reply is split before the mail that waits, also when no more mail may wait', async t => {
  const raw = bytesOf(large('waits'))
  limits(t, { concurrent: 1, waitingBytes: raw.byteLength, replyWaitMs: 60_000, replyMs: 60_000 })
  const order: string[] = []
  const done = async (name: string, reading: Promise<unknown>) => {
    const read = await reading
    order.push(name)
    return read
  }
  const reply = `Make it shorter.\n\nOn Tue, Dec 15, 2026 at 1:40 PM Legan <task@in.legan.app> wrote:\n> ${'The rent rises once a year. '.repeat(200)}`
  assert.ok(reply.length > LARGE_MAIL.replyChars)
  const taken = [done('reads', parsed(large('reads'))), done('waits', readMail(raw, headerFields(raw))), done('reply', withoutQuote(reply, error => assert.fail(String(error))))]
  await assert.rejects(parsed(large('one more')), { status: 503 })
  assert.equal((await Promise.all(taken))[2], 'Make it shorter.')
  assert.deepEqual(order, ['reads', 'reply', 'waits'])
})

for (const [what, mail] of Object.entries({
  parts: large('parts', { files: Array.from({ length: 600 }, (_, i) => file(`page-${i}.pdf`, 10, i)) }),
  depth: Array.from({ length: 60 }, (_, i) => `Content-Type: multipart/mixed; boundary="b${i}"\r\n\r\n--b${i}\r\n`).join(''),
})) {
  test(`the files of a mail are read within the same limit on ${what} as the mail`, async () => {
    await assert.rejects(parseEmail(bytesOf(mail), []))
    await assert.rejects(mailFiles(bytesOf(mail)))
  })
}

test('a mail at the limits gives all it is asked for', async () => {
  const mail = bytesOf(large('full', { files: Array.from({ length: 495 }, (_, i) => file(`page-${i}.pdf`, 10, i)) }))
  assert.equal((await parseEmail(mail, [])).attachmentCount, 495)
  assert.equal((await mailFiles(mail)).total, 495)
})

test('the files of a mail that was accepted are read before a mail that arrives', async t => {
  limits(t, { concurrent: 1 })
  const order: string[] = []
  const read = async (name: string, reading: Promise<unknown>) => {
    await reading
    order.push(name)
  }
  const raw = bytesOf(large('order'))
  await Promise.all([read('first', parsed(large('first'))), read('arrives', parsed(large('arrives'))), read('files', readFiles(raw))])
  assert.deepEqual(order, ['first', 'files', 'arrives'])
})

test('the files of a large mail reach the work', async t => {
  const s = await setup(t)
  const { accountId } = await signIn(s, 'an@khachhang.vn')
  const computer = await runner(s, accountId)
  await computer.claim()
  assert.deepEqual(await answers(s, large('work')), [202, 'accepted', null])
  assert.equal(await s.handle.processNext(), true)
  const [run] = await computer.claim()
  assert.deepEqual(run?.inputs.map(input => input.path).toSorted(), ['inputs/lease.pdf', 'inputs/plan.pdf'])
})
