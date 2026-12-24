import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { MailMessage } from '../../platform/index.ts'
import { settleAll, texts } from './testing/chatting.ts'
import { fixture, sendEmail, signIn } from './testing/support.ts'
import { atWork } from './testing/working.ts'

const DAY_MS = 24 * 60 * 60_000
const EVIL = 'https://evil.example'

async function byMail(t: TestContext, options: { title?: string; telegram?: boolean; zone?: string | null } = {}) {
  const work = await atWork(t, { telegram: false, ...options })
  const { s, headers, patch, begins, claimed, computer, drain } = work
  assert.equal((await patch({ destination: 'email' })).status, 200)
  const mails = s.platform.mail.sent
  mails.length = 0
  const fails = async () => {
    await begins()
    await computer.fail(await claimed(), 'The disk is full.')
    await drain()
  }
  const controls = async (who = headers) => (await (await s.app.request('/api/bot/notices', { headers: who })).json()) as { kinds: Record<string, string>; destination: string }
  const request = async (method: string, url: string, init: RequestInit = {}) => {
    const { pathname, search } = new URL(url)
    const res = await s.app.request(pathname + search, { method, ...init })
    return { status: res.status, headers: res.headers, page: await res.text() }
  }
  const oneClick = (url: string, more: Record<string, string> = {}) =>
    request('POST', url, { headers: { 'content-type': 'application/x-www-form-urlencoded', ...more }, body: 'List-Unsubscribe=One-Click' })
  const said = async (part: string) => {
    const { entries } = (await (await s.app.request('/api/bot/history', { headers })).json()) as { entries: Array<{ kind: string; text: string | null }> }
    return entries.filter(one => one.kind === 'message' && one.text?.includes(part)).length
  }
  return { ...work, mails, fails, controls, request, oneClick, said }
}

const linkIn = (mail: MailMessage | undefined): string => /^<(https:\/\/\S+)>$/.exec(mail?.headers?.['List-Unsubscribe'] ?? '')?.[1] ?? ''

const answerTo = (raw: string, mail: MailMessage | undefined) => {
  const headers = mail?.headers ?? {}
  return raw.replaceAll('task+w-7kq2xz9mpa@in.legan.app', mail?.replyTo ?? '').replaceAll('<out.01JF8Q.w-7kq2xz9mpa@send.legan.app>', headers['Message-ID'] ?? '')
}

test('a notice by mail has the one-click headers and a plain link, and a reply has neither', async t => {
  const { s, accountId, computer, begins, claimed, drain, mails, notices } = await byMail(t)
  await begins()
  await computer.ask(await claimed(), 'Which year?')
  await drain()
  const [mail] = mails
  assert.equal(mails.length, 1)
  assert.equal(mail?.to, 'an@khachhang.vn')
  assert.equal(mail.subject, 'ABC-12 Client memo has stopped and has a question: “Which year?”')
  const link = linkIn(mail)
  assert.match(link, /^https:\/\/legan\.test\/api\/bot\/unsubscribe\?t=needs_you\.[\w-]{43}$/)
  assert.deepEqual([mail.headers?.['List-Unsubscribe-Post'], mail.headers?.['Auto-Submitted']], ['List-Unsubscribe=One-Click', 'auto-generated'])
  assert.match(mail.text, /Reply here with your answer\./)
  assert.ok(mail.text.endsWith(`\n\nTurn off “Needs you” notices: ${link}`))
  assert.equal(mail.replyTo, await s.handle.replyAddress(accountId, 'ABC-12'))
  assert.deepEqual((await notices()).map(one => [one.channel, one.heldBack]), [['email', null]])

  await sendEmail(s, answerTo(fixture('2-reply.eml'), mail), { to: mail.replyTo ?? '' })
  await settleAll(s)
  const answered = await claimed()
  assert.match(answered.prompt, /tiền cọc/)
  await computer.finish(answered, 'Done.')
  await settleAll(s)
  await drain()
  assert.equal(mails.length, 2, 'the result comes as a reply, not as a notice too')
  assert.deepEqual(Object.keys(mails[1]?.headers ?? {}).filter(name => /^(list-|auto-)/i.test(name)), [])
  assert.doesNotMatch(mails[1]?.text ?? '', /unsubscribe/)
})

test('an out-of-office answer to a notice makes no work', async t => {
  const { s, accountId, begins, claimed, computer, drain, mails } = await byMail(t)
  await begins()
  await computer.ask(await claimed(), 'Which year?')
  await drain()
  const items = (await s.records.list(accountId, 'issues')).length
  await sendEmail(s, answerTo(fixture('3-auto-reply.eml'), mails[0]), { to: mails[0]?.replyTo ?? '' })
  await settleAll(s)
  assert.deepEqual(await computer.claim(), [])
  assert.equal((await s.records.list(accountId, 'issues')).length, items)
  assert.equal(mails.length, 1)
})

test('loading the address changes nothing, and the press from the mail program turns the kind off once', async t => {
  const { s, mails, fails, controls, request, oneClick, said, notices } = await byMail(t)
  await fails()
  const link = linkIn(mails[0])
  for (let i = 0; i < 2; i++) {
    const shown = await request('GET', link)
    assert.equal(shown.status, 200)
    assert.match(shown.page, /<h1>Turn off “Failed” notices\?<\/h1>[\s\S]*<form method="post"><button>Turn off<\/button><\/form>/)
    assert.doesNotMatch(shown.page, /<script|https?:|src=/)
    assert.deepEqual(['cache-control', 'x-robots-tag', 'referrer-policy', 'x-frame-options'].map(name => shown.headers.get(name)), ['no-store', 'noindex', 'no-referrer', 'DENY'])
    assert.match(shown.headers.get('content-security-policy') ?? '', /default-src 'none';.*frame-ancestors 'none'/)
  }
  assert.equal((await controls()).kinds['failed'], 'at_once')

  const pressed = await oneClick(link)
  assert.equal(pressed.status, 200)
  assert.match(pressed.page, /“Failed” notices are off\.[\s\S]*turn them on again in the Bot settings/)
  assert.deepEqual((await controls()).kinds, { needs_you: 'at_once', finished: 'at_once', failed: 'off', due: 'morning' })
  s.platform.clock.advance(60_000)
  assert.equal((await oneClick(link)).page, pressed.page)
  assert.equal(await said('“Failed” notices are off'), 1)
  await fails()
  assert.equal(mails.length, 1)
  assert.equal((await notices()).at(-1)?.heldBack, 'kind_off')
  assert.doesNotMatch(JSON.stringify(s.platform.logs), new RegExp(new URL(link).searchParams.get('t')?.split('.')[1] ?? 'missing'))
})

test('the press works from any page and with any body, and its neighbours still refuse a foreign page', async t => {
  const { s, mails, fails, controls, request, oneClick } = await byMail(t)
  await fails()
  const link = linkIn(mails[0])
  assert.equal((await request('POST', link, { headers: { 'content-type': 'text/plain' }, body: 'x'.repeat(17 * 1024) })).status, 413)
  assert.equal((await controls()).kinds['failed'], 'at_once')
  for (const origin of ['null', EVIL]) assert.equal((await oneClick(link, { origin, cookie: 'a=b' })).status, 200)
  assert.equal((await controls()).kinds['failed'], 'off')
  for (const [method, path] of [['POST', '/api/bot/notices/ent_1/less'], ['PATCH', '/api/bot/notices'], ['POST', '/api/bot/unsubscribe/'], ['POST', '/api/bot/unsubscribe/x'], ['PUT', '/api/bot/unsubscribe'], ['DELETE', '/api/bot/unsubscribe']] as const) {
    const res = await s.app.request(path, { method, headers: { origin: EVIL, 'content-type': 'application/json' }, body: '{}' })
    assert.deepEqual([method, path, res.status], [method, path, 403])
  }
})

test('the morning message by mail moves notices to the app, and an old one leaves Telegram alone', async t => {
  const { s, at, patch, mails, fails, controls, oneClick } = await byMail(t)
  await patch({ kinds: { failed: 'morning' } })
  await fails()
  assert.equal(mails.length, 0)
  await at('2026-12-17T08:00:00Z')
  assert.equal(mails.length, 1)
  assert.equal(mails[0]?.subject, 'Your morning message')
  const link = linkIn(mails[0])
  assert.match(link, /\?t=all\./)
  assert.match((await oneClick(link)).page, /Notices no longer come by email\./)
  assert.deepEqual([(await controls()).destination, (await controls()).kinds['failed']], ['app', 'morning'])

  const telegram = { name: 'Telegram', chats: true, connected: true, linkedAt: null, carriesNotices: true }
  s.conversation.connect({ reach: async () => ({ telegram }) })
  await patch({ destination: 'telegram' })
  await oneClick(link)
  assert.equal((await controls()).destination, 'telegram')
})

test('an unknown or changed token gets the same page and changes nothing, and an old link still works', async t => {
  const { s, mails, fails, controls, oneClick } = await byMail(t)
  await fails()
  const link = linkIn(mails[0])
  const calm = (await oneClick(`${link.split('failed.')[0]}failed.${'A'.repeat(43)}`)).page
  await oneClick(link.replace('failed.', 'finished.'))
  await oneClick(link.replace('failed.', 'all.'))
  assert.equal((await controls()).kinds['finished'], 'at_once')
  assert.equal((await controls()).destination, 'email')

  const later = async (days: number) => {
    s.platform.clock.advance(days * DAY_MS)
    await s.conversation.lookAtNotices()
    return (await signIn(s, 'an@khachhang.vn')).headers
  }
  let who = await later(60)
  assert.equal((await oneClick(link)).page, calm)
  assert.equal((await controls(who)).kinds['failed'], 'off')
  who = await later(340)
  await s.app.request('/api/bot/notices', { method: 'PATCH', headers: { ...who, 'content-type': 'application/json' }, body: '{"kinds":{"failed":"at_once"}}' })
  assert.equal((await oneClick(link)).page, calm)
  assert.equal((await controls(who)).kinds['failed'], 'off')
})

test('the mail goes to the sign-in address, else to the oldest allowed one, else the notice stays in the app', async t => {
  const { s, accountId, mails, fails, notices } = await byMail(t)
  const own = 'an@khachhang.vn'
  for (const address of ['b@khachhang.vn', 'a@khachhang.vn']) {
    s.platform.clock.advance(1000)
    const { verifyAddress = '' } = await s.handle.addSender(accountId, address)
    await sendEmail(s, fixture('1-new-request.eml').replace(/^From: .*$/m, `From: An <${address}>`).replace(/^Message-ID: .*$/m, `Message-ID: <verify-${address}>`), { to: verifyAddress, from: address })
  }
  for (const gone of [null, own, 'b@khachhang.vn', 'a@khachhang.vn']) {
    if (gone) await s.handle.removeSender(accountId, gone)
    await fails()
  }
  assert.deepEqual(mails.map(mail => mail.to), [own, 'b@khachhang.vn', 'a@khachhang.vn'])
  assert.deepEqual((await notices()).map(one => [one.channel, one.heldBack]), [['email', null], ['email', null], ['email', null], ['app', 'not_connected']])
})

test('a stranger’s title stays one plain line in the subject', async t => {
  const { mails, fails } = await byMail(t, { title: `Memo\r\nBcc: all@evil.example\u2028X-Evil: 1 ${'x'.repeat(500)}` })
  await fails()
  const subject = mails[0]?.subject ?? ''
  assert.match(subject, /^ABC-12 Memo Bcc: \[link\] X-Evil: 1 x+…/)
  assert.doesNotMatch(subject, /[\p{Cc}\p{Zl}\p{Zp}]/u)
  assert.ok(subject.length <= 150)
  assert.doesNotMatch(Object.values(mails[0]?.headers ?? {}).join(''), /[\r\n]|evil/i)
})

test('the time zone is asked in the app and not by a mail of its own, and Telegram has no unsubscribe link', async t => {
  const mail = await byMail(t, { zone: null })
  await mail.fails()
  assert.equal(mail.mails.length, 1)
  assert.equal(await mail.said('I don’t know your time zone'), 1)

  const chat = await atWork(t)
  await chat.finishes()
  await chat.drain()
  assert.equal(texts(chat.s).length, 1)
  assert.doesNotMatch(texts(chat.s)[0] ?? '', /unsubscribe/)
})

test('a notice that is tried again does not go to an address the person has removed', async t => {
  const { s, accountId, begins, claimed, computer, drain, notices, mails } = await byMail(t)
  const { verifyAddress = '' } = await s.handle.addSender(accountId, 'binh@khachhang.vn')
  await sendEmail(s, fixture('1-new-request.eml').replaceAll('an@khachhang.vn', 'binh@khachhang.vn'), { to: verifyAddress, from: 'binh@khachhang.vn' })
  await settleAll(s)
  mails.length = 0
  const { send } = s.platform.mail
  const tried: string[] = []
  s.platform.mail.send = async mail => {
    tried.push(mail.to)
    throw new Error('The mail service does not answer.')
  }
  await begins()
  await computer.fail(await claimed(), 'The disk is full.')
  await drain()
  assert.deepEqual(new Set(tried), new Set(['an@khachhang.vn']))
  await s.handle.removeSender(accountId, 'an@khachhang.vn')
  s.platform.mail.send = send
  s.platform.clock.advance(10 * 60_000)
  await s.platform.outbox.drain()
  assert.deepEqual(mails.map(mail => mail.to), [])
  assert.deepEqual((await notices()).map(one => one.heldBack), ['not_connected'])
})
