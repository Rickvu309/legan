import assert from 'node:assert/strict'
import { test } from 'node:test'
import { an, settleAll, texts } from './testing/chatting.ts'
import { sendEmail } from './testing/support.ts'
import { talking } from './testing/talking.ts'
import { atWork } from './testing/working.ts'

const LONG = `${'Sales plan for the first quarter of the year with all teams'.slice(0, 58)}😀😀 and more`
const SHOWN = 'Sales plan for the first quarter of the year with all team…'

test('a long title with an emoji where it is shortened goes out on Telegram, from “Got it” to the result', async t => {
  const { s, accountId, computer, claimed, write } = await atWork(t)
  const rename = (id: string) => s.records.mutate(accountId, 'browser', [{ mutationId: `title-${id}`, collection: 'issues', id, op: 'patch', data: { title: LONG } }])
  const next = async (act: () => Promise<unknown>) => {
    s.telegramCalls.length = 0
    await act()
    await settleAll(s)
    const said = texts(s)
    assert.equal(said.length, 1, said.join('\n'))
    return said[0]?.split('\n\n')[0]
  }
  await write('/new Please do this')
  await rename('ISS-1')
  let run = await claimed()
  assert.match(await next(() => write('Also this')) ?? '', new RegExp(`^Legan is still working on ISS-1 \\(${SHOWN}\\)\\. `))
  assert.equal(await next(() => computer.ask(run, 'Which one?')), `Legan has a question about ISS-1 (${SHOWN}):`)
  assert.equal(await next(() => write('The first')), `Got it. Added to ISS-1 (${SHOWN}). To make this a new task instead, send /new and your request.`)
  run = await claimed()
  assert.equal(await next(() => computer.finish(run, '', [{ path: 'plan.txt', content: 'x' }])), `Done: ISS-1 (${SHOWN}).`)
  await write('/new Please do this too')
  await rename('ISS-2')
  run = await claimed()
  assert.equal(await next(() => computer.fail(run, `${'x'.repeat(298)}😀 and more`)), `Legan could not finish ISS-2 (${SHOWN}): ${'x'.repeat(298)}…`)
})

test('a long title with an emoji where it is shortened goes out by mail', async t => {
  const { s, accountId, computer, claimed } = await atWork(t, { telegram: false })
  type Run = Awaited<ReturnType<typeof claimed>>
  const ends: Array<[string, (run: Run) => Promise<void>]> = [
    [`Legan has a question about ISS-1 (${SHOWN}):`, run => computer.ask(run, 'Which one?')],
    [`Done: ISS-2 (${SHOWN}).`, run => computer.finish(run, '', [{ path: 'plan.txt', content: 'x' }])],
    [`Legan could not finish ISS-3 (${SHOWN}): No room.`, run => computer.fail(run, 'No room.')],
  ]
  const mail = (subject: string, n: number) => sendEmail(s, Buffer.from(['From: An <an@khachhang.vn>', 'To: task@in.legan.app', `Subject: =?utf-8?B?${Buffer.from(subject).toString('base64')}?=`, `Message-ID: <${n}@khachhang.vn>`, 'Authentication-Results: mx.cloudflare.net; dkim=pass header.d=khachhang.vn; dmarc=pass header.from=khachhang.vn', 'Content-Type: text/plain; charset=utf-8', '', `Please do step ${n + 1}.`, ''].join('\r\n')))
  for (const [n, [first, end]] of ends.entries()) {
    await mail(LONG, n)
    await settleAll(s)
    const run = await claimed()
    await s.records.mutate(accountId, 'browser', [{ mutationId: `title-${n}`, collection: 'issues', id: `ISS-${n + 1}`, op: 'patch', data: { title: LONG } }])
    s.platform.mail.sent.length = 0
    await end(run)
    await settleAll(s)
    assert.deepEqual(s.platform.mail.sent.map(sent => sent.text.split('\n\n')[0]), [first])
  }
})

test('a message or a file name with half a sign still goes out', async t => {
  const { s, accountId } = await atWork(t)
  const file = await s.files.put(accountId, { name: 'plan.txt', body: Buffer.from('x'), source: 'export', outside: false, idempotencyKey: 'plan' })
  const outgoing = { text: 'Half \ud83d of a sign', files: [{ fileId: file.id, name: `${'x'.repeat(1023)}😀\ud83d.txt` }] }
  const telegram = { accountId, workItemId: null, channel: 'telegram', address: { chatId: an.id, personMessageId: null } }
  s.telegramCalls.length = 0
  assert.equal(await s.sender.send('half', telegram, outgoing, 'legan'), 'sent')
  assert.deepEqual(texts(s), ['Half \ufffd of a sign'])
  assert.match(s.telegramCalls.at(-1)?.raw.toString('utf8') ?? '', /name="caption"\r\n\r\nx{1023}\r\n/)
  assert.equal(await s.sender.send('half by mail', { ...telegram, channel: 'email', address: { to: 'an@khachhang.vn', subject: 'Hello', lastMessageId: null, references: [] } }, { ...outgoing, files: [] }, 'legan'), 'sent')
  assert.match(s.platform.mail.sent.at(-1)?.text ?? '', /^Half \ufffd of a sign/)
})

const words = `${'x'.repeat(499)}😀${' and more'.repeat(100)}`

test('a mail with a long subject and a long Telegram message each become an issue with a short title and the whole text', async t => {
  const { s, accountId, write } = await atWork(t, { thread: 'on' })
  await sendEmail(s, Buffer.from(['From: An <an@khachhang.vn>', 'To: task@in.legan.app', `Subject: =?utf-8?B?${Buffer.from(words).toString('base64')}?=`, 'Message-ID: <long@khachhang.vn>', 'Authentication-Results: mx.cloudflare.net; dkim=pass header.d=khachhang.vn; dmarc=pass header.from=khachhang.vn', 'Content-Type: text/plain; charset=utf-8', '', 'Please read it.', ''].join('\r\n')))
  await settleAll(s)
  await write(`/new ${words}`)
  await settleAll(s)
  const made = (await s.records.list<string>(accountId, 'issues')).filter(one => one.id !== 'ABC-12')
  assert.equal(made.length, 2)
  for (const { data } of made) assert.ok(String(data?.['title']).length <= 80)
  assert.deepEqual(made.map(({ data }) => String(data?.['description']).trim()).toSorted(), ['Please read it.', words].toSorted())
})

test('work that the Bot starts from a long message is an issue with a short title and the whole text', async t => {
  const c = await talking(t)
  await c.write(words)
  const turn = await c.turn()
  assert.match(await turn.use('start_work', { messages: turn.ids }), /^Noted\./)
  await turn.done('I’ll write it.')
  await c.settle()
  const [made, ...others] = await c.items()
  assert.deepEqual([others.length, made?.description], [0, words])
  assert.ok(String(made?.title).length <= 80)
})
