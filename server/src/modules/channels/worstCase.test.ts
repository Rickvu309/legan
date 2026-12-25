import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { an, history, onTelegram, settleAll } from './testing/chatting.ts'
import { normalizeAddress } from './email/email.ts'
import { LARGE_MAIL } from './email/large.ts'
import { voiceOf } from './telegram/origin.ts'
import { parseUpdate } from './telegram/telegram.ts'
import { postUpdate, privateMessage, runner, sendEmail, setup, signIn } from './testing/support.ts'

const MB = 1024 * 1024
const SOON_MS = 10_000

const TEXTS: Readonly<Record<string, string>> = {
  'half a character': 'Order oat milk \ud83d now',
  'the other half': '\ude00 Order oat milk',
  'a NUL': 'Order\0oat milk',
  'only spaces': ' \t \u00a0 \u3000 ',
  'joined emoji': '👨‍👩‍👧‍👦🏳️‍🌈👍🏽'.repeat(90),
  'emoji cut anywhere': `x${'😀'.repeat(3000)}`,
  'Vietnamese in one form': 'Đặt sữa yến mạch cho quán trước thứ Hai nhé'.normalize('NFC'),
  'Vietnamese in the other form': 'Đặt sữa yến mạch cho quán trước thứ Hai nhé'.normalize('NFD'),
  'marks for right to left': '\u202eOrder \u2067חלב\u2069 oat\u200f milk\u202c',
  'a title of 10,000 letters': 'L'.repeat(10_000),
  'a megabyte': 'Order oat milk. '.repeat(MB / 16),
}

type Answer = { path: string; status: number; body: string; ms: number }

const UNWHOLE = /\\u(?:0000|d[89a-f])/i

function holds(text: string, answers: readonly Answer[], shown: readonly unknown[]) {
  assert.deepEqual(answers.filter(({ status, ms }) => status >= 500 || ms > SOON_MS).map(({ path, status, ms }) => [path, status, ms]), [])
  for (const { path, body } of answers.filter(({ status }) => status >= 400)) {
    const { error } = JSON.parse(body) as { error?: { code?: string; message?: string } }
    assert.ok(error?.code && error.message, `${path} is refused without a reason`)
  }
  const stored = JSON.stringify(shown)
  assert.doesNotMatch(stored, UNWHOLE)
  if (text.isWellFormed()) assert.ok(!stored.includes('\ufffd'))
}

const base64 = (text: string) => Buffer.from(text, 'utf8').toString('base64').replace(/.{76}/g, '$&\r\n')
const encoded = (text: string) => `=?UTF-8?B?${Buffer.from(text, 'utf8').toString('base64')}?=`

let mails = 0
const mail = ({ subject = 'Oat milk', name = 'An', text = 'Order oat milk', file = null as string | null }) => {
  const head = [
    'Authentication-Results: mx.cloudflare.net; dkim=pass header.d=khachhang.vn; dmarc=pass header.from=khachhang.vn',
    `From: ${encoded(name)} <an@khachhang.vn>`, 'To: task@in.legan.app', `Subject: ${encoded(subject)}`, `Message-ID: <worst${++mails}@khachhang.vn>`, 'MIME-Version: 1.0',
  ]
  const words = ['Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64', '', base64(text)]
  if (file === null) return [...head, ...words, ''].join('\r\n')
  return [...head, 'Content-Type: multipart/mixed; boundary="b"', '', '--b', ...words, '--b', 'Content-Type: text/csv', `Content-Disposition: attachment; filename="${encoded(file)}"`, 'Content-Transfer-Encoding: base64', '', base64('a,b'), '--b--', ''].join('\r\n')
}

async function world(t: TestContext) {
  const s = await setup(t, { thread: 'on' })
  const { accountId, headers } = await signIn(s, 'an@khachhang.vn')
  const computer = await runner(s, accountId)
  await computer.claim()
  await onTelegram(s, accountId)
  const answers: Answer[] = []
  const timed = async (path: string, ask: () => Response | Promise<Response>) => {
    const from = performance.now()
    const res = await ask()
    answers.push({ path, status: res.status, body: await res.text(), ms: Math.round(performance.now() - from) })
  }
  const call = (method: string, path: string, body?: unknown) => s.app.request(`/api${path}`, { method, headers: { ...headers, 'content-type': 'application/json' }, ...(body !== undefined && { body: JSON.stringify(body) }) })
  let sent = 0
  const say = (text: string, more: object = {}) => call('POST', '/channels/app/messages', { id: `worst-${String(++sent).padStart(6, '0')}`, text, ...more })
  const turn = async () => {
    s.platform.clock.advance(1500)
    const before = await computer.claim()
    await s.conversation.look()
    return [...before, ...await computer.claim()].find(run => run.mode === 'chat')
  }
  return { s, accountId, headers, computer, answers, timed, call, say, turn }
}

for (const [name, text] of Object.entries(TEXTS)) test(`${name} goes through every way in`, async t => {
  const { s, accountId, headers, answers, timed, call, say } = await world(t)
  const id = encodeURIComponent(text.toWellFormed().slice(0, 2000).toWellFormed())
  await timed('mail subject', () => sendEmail(s, mail({ subject: text })))
  await timed('mail text', () => sendEmail(s, mail({ text })))
  await timed('mail sender', () => sendEmail(s, mail({ name: text })))
  await timed('mail file', () => sendEmail(s, mail({ file: `${text}.csv` })))
  const from = performance.now()
  await settleAll(s)
  answers.push({ path: 'mail read', status: 200, body: '', ms: Math.round(performance.now() - from) })
  await timed('telegram text', () => postUpdate(s, privateMessage(an, { text })))
  await timed('telegram new', () => postUpdate(s, privateMessage(an, { text: `/new ${text}` })))
  await timed('telegram forward', () => postUpdate(s, privateMessage(an, { text, forward_origin: { type: 'hidden_user', sender_user_name: text, date: 1 } })))
  await timed('telegram file', () => postUpdate(s, privateMessage(an, { caption: text, document: { file_id: 'f1', file_unique_id: 'u1', file_name: `${text}.csv` } })))
  await timed('telegram username', () => postUpdate(s, privateMessage({ id: 5, username: [...text].slice(0, 32).join('') }, { text: 'Hello' })))
  await timed('telegram press', () => postUpdate(s, { update_id: 99_000, callback_query: { id: '1', from: { id: an.id, is_bot: false }, message: { message_id: 1, chat: { id: an.id, type: 'private' } }, data: text.slice(0, 64) } }))
  await timed('page message', () => say(text))
  await timed('page fact', () => say(`Remember: ${text}`))
  await timed('page seen', () => say('Hello', { seen: text.slice(0, 64) }))
  await timed('page answer', () => say('Yes', { answer: { to: text.slice(0, 64), is: 'yes' } }))
  await timed('page file', () => say('Hello', { files: [text.slice(0, 64)] }))
  await timed('sender', () => call('POST', '/channels/email/senders', { address: `${text}@khachhang.vn` }))
  await timed('sender removed', () => call('DELETE', `/channels/email/senders/${id}%40khachhang.vn`))
  await timed('mail let in', () => call('POST', `/channels/email/held/${id}/allow`))
  await timed('bot token', () => call('POST', '/channels/telegram/bot', { token: text }))
  await timed('search', () => call('POST', '/bot/search', { words: text }))
  await timed('search place', () => call('POST', '/bot/search', { words: 'oat', before: text }))
  for (const place of ['before', 'after', 'around']) await timed(`history ${place}`, () => call('GET', `/bot/history?${place}=${id}`))
  await timed('turn stop', () => call('POST', `/bot/turns/${id}/stop`))
  await timed('day', () => call('GET', `/bot/days/${id}`))
  await timed('day zone', () => call('GET', `/bot/days/2026-12-16?zone=${id}`))
  await timed('day deleted', () => call('DELETE', `/bot/days/2026-12-16?zone=UTC&seen=${id}`))
  await timed('entry deleted', () => call('DELETE', `/bot/entries/${id}`))
  await timed('entry undone', () => call('POST', `/bot/entries/${id}/undo`))
  await timed('entry less', () => call('POST', `/bot/notices/${id}/less`))
  await timed('notices', () => call('PATCH', '/bot/notices', { destination: text.slice(0, 31) }))
  await timed('notices zone', () => call('PATCH', '/bot/notices', { zone: text.slice(0, 64) }))
  await timed('fact deleted', () => call('DELETE', `/bot/facts/${id}`))
  assert.equal((await say('Remember: the shop opens at eight')).status, 201)
  const { facts } = (await (await call('GET', '/bot/facts')).json()) as { facts: { id: string; text: string }[] }
  const fact = facts.find(one => one.text.includes('eight'))
  assert.ok(fact)
  await timed('fact corrected', () => call('POST', `/bot/facts/${fact.id}/correct`, { id: 'worst-correct', text }))
  await timed('fact id', () => call('POST', `/bot/facts/${id}/correct`, { id: 'worst-correct-2', text: 'Opens at nine' }))
  s.platform.clock.advance(3000)
  const settling = performance.now()
  await settleAll(s)
  answers.push({ path: 'settled', status: 200, body: '', ms: Math.round(performance.now() - settling) })
  await timed('history', () => call('GET', '/bot/history'))
  await timed('export', () => call('GET', '/bot/export'))
  await timed('held', () => call('GET', '/channels/email/held'))
  const { rows } = await s.platform.db.query<{ kind: string; channel: string }>("select channel, kind from channels_inbound where status in ('accepted', 'failed')")
  assert.deepEqual(rows, [])
  holds(text, answers, [await s.records.list(accountId, 'issues'), await history(s, headers), ...answers.map(({ body }) => body)])
})

for (const [name, text] of Object.entries(TEXTS)) test(`${name} goes through every tool and answer of a turn`, async t => {
  const { s, headers, computer, answers, timed, say, turn } = await world(t)
  await say('What is on today?')
  await s.handle.processNext()
  const run = await turn()
  assert.ok(run, 'no turn')
  assert.ok(run.prompt.isWellFormed())
  for (const [tool, args] of Object.entries({ find_work: { words: text }, read_work: { id: text }, find_messages: { words: text }, start_work: { messages: [text] }, continue_work: { item: text, messages: [text] }, save_fact: { message: text } }))
    await timed(`tool ${tool}`, () => s.app.request(run.tools?.path ?? '', { method: 'POST', headers: { authorization: `Bearer ${run.tools?.token}`, 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: tool, arguments: args } }) }))
  await timed('answer', () => computer.events(run, [{ seq: 1, type: 'started' }, { seq: 2, type: 'done', text, files: [] }]))
  s.platform.clock.advance(3000)
  await settleAll(s)
  holds(text, answers, [await history(s, headers), ...answers.map(({ body }) => body)])
})

test('a mail and a Telegram message with characters that can’t be stored become work', async t => {
  const { s, accountId } = await world(t)
  await sendEmail(s, mail({ subject: 'Oat\0 milk', name: 'A\0n', text: 'By\0 Friday', file: 'pri\0ces.csv' }))
  await postUpdate(s, privateMessage({ ...an, username: 'a\0n' }, { text: '/new Rye\0 bread \ud83d' }))
  await postUpdate(s, privateMessage(an, { caption: 'Read\0 this', document: { file_id: 'f1', file_unique_id: 'u1', file_name: 'li\0st\ud83d.csv' } }))
  await postUpdate(s, privateMessage({ id: 5, username: 'binh\0\ud83d' }, { text: 'Hello' }))
  s.platform.clock.advance(3000)
  await settleAll(s)
  const titles = (await s.records.list(accountId, 'issues')).map(one => one.data?.['title'])
  assert.deepEqual(titles.toSorted(), ['Oat milk', 'Read this', 'Rye bread \ufffd'])
})

test('a large mail is made whole too, with its files', async t => {
  const { s, accountId, computer } = await world(t)
  const text = `By\0 Friday. ${'The lease has many pages. '.repeat(60_000)}`
  const sent = mail({ subject: `Oat\0 milk ${'😀'.repeat(600)}`, name: `x${'😀'.repeat(150)}`, text, file: 'pri\0ces.csv' })
  assert.ok(sent.length > LARGE_MAIL.bytes)
  assert.equal((await sendEmail(s, sent)).status, 202)
  await settleAll(s)
  const [run] = await computer.claim()
  assert.deepEqual(run?.inputs.map(({ path }) => path), ['inputs/prices.csv'])
  assert.ok(run.prompt.includes('By Friday.'))
  const issues = await s.records.list(accountId, 'issues')
  assert.equal(issues.length, 1)
  assert.match(String(issues[0]?.data?.['title']), /^Oat milk/)
  assert.doesNotMatch(JSON.stringify([issues, run.prompt, (await s.platform.db.query('select payload from channels_inbound')).rows]), /\\u(?:0000|d[89a-f])|\ufffd/i)
})

test('an address with a character that can’t be stored is nobody’s', () => {
  assert.equal(normalizeAddress('an@khachhang.vn'), 'an@khachhang.vn')
  assert.equal(normalizeAddress('a\0n@khachhang.vn'), null)
})

test('a quote in a Telegram message covers the same words after the message is made whole', () => {
  for (const [field, marks] of [['text', 'entities'], ['caption', 'caption_entities']] as const) {
    const bare = (before: string, quoted: string, after: string) => {
      const update = parseUpdate(privateMessage(an, { [field]: before + quoted + after, [marks]: [{ type: 'blockquote', offset: before.length, length: quoted.length }] }))
      assert.ok(update?.message)
      assert.equal(update.message[field], (before + quoted + after).replaceAll('\0', ''))
      return voiceOf(update.message).bare
    }
    assert.equal(bare('', 'The\0ir\0 words', ''), true)
    assert.equal(bare('\0\0', 'Their words', ' \0'), true)
    assert.equal(bare('/ne\0w ', 'Their words', ''), true)
    assert.equal(bare('', 'The\0ir words', 'ok'), false)
    assert.equal(bare('ok', 'The\0ir words', ''), false)
  }
})
