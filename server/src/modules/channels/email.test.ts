import assert from 'node:assert/strict'
import { test } from 'node:test'
import { MAX_EMAIL_BYTES, MAX_SIGNED_BYTES } from './email/email.ts'
import { secondIn } from '../../platform/testing/index.ts'
import { account, emailOf, fixture, sendEmail, setup, signIn, type Setup } from './testing/support.ts'

const NEW = fixture('1-new-request.eml')
const REPLY = fixture('2-reply.eml')
const AUTO = fixture('3-auto-reply.eml')
const CLOUDFLARE_FIELD = /^Authentication-Results: mx\.cloudflare\.net;\r\n(?: .*\r\n)+/m

async function expectStatus(res: Response, httpStatus: number, status: string, reason: string | null) {
  assert.equal(res.status, httpStatus)
  const body = (await res.json()) as { status: string; reason: string | null }
  assert.deepEqual({ status: body.status, reason: body.reason }, { status, reason })
}

async function withSender(s: Setup, address = 'an@khachhang.vn') {
  return (await signIn(s, address)).accountId
}

test('email is off without CHANNELS_EMAIL_SECRET: the endpoint answers 404', async t => {
  const s = await setup(t, { email: false })
  assert.equal((await sendEmail(s, NEW)).status, 404)
  assert.deepEqual((await s.handle.state(account())).email, { available: false })
})

test('a DMARC-aligned message from an allowed address is accepted for that account, with its parsed fields', async t => {
  const s = await setup(t)
  const owner = await withSender(s)
  await expectStatus(await sendEmail(s, NEW), 202, 'accepted', null)
  const claim = await s.handle.claimNextInbound()
  assert.ok(claim)
  assert.equal(claim.accountId, owner)
  assert.equal(claim.channel, 'email')
  assert.equal(claim.kind, 'new')
  assert.equal(claim.continuesItemId, null)
  assert.equal(claim.mutationId, `channels:${claim.id}`)
  const parsed = emailOf(claim)?.parsed
  assert.equal(parsed?.messageId, '<CAF1a2b3c4d5@mail.khachhang.vn>')
  assert.equal(parsed?.subject, 'Rà soát hợp đồng thuê nhà trước thứ Sáu')
  assert.equal(parsed?.from?.address, 'an@khachhang.vn')
  assert.equal(parsed?.attachments[0]?.filename, 'Hợp đồng thuê nhà.docx')
  assert.equal(parsed?.attachments[0]?.size, 901)
  const raw = await s.handle.openRawEmail(owner, claim.id)
  const chunks: Buffer[] = []
  for await (const chunk of raw) chunks.push(chunk as Buffer)
  assert.equal(Buffer.concat(chunks).toString('latin1'), NEW)
  await assert.rejects(s.handle.openRawEmail(account(), claim.id), /Nothing is here/)
})

test('DMARC fail, none, a missing Cloudflare field with a forged one below, and a changed From are all held', async t => {
  const s = await setup(t)
  await withSender(s)
  await withSender(s, 'ceo@legan.app')
  const cases = {
    fail: NEW.replace('dmarc=pass header.from=khachhang.vn policy.dmarc=reject', 'dmarc=fail header.from=khachhang.vn policy.dmarc=none'),
    none: NEW.replace('dmarc=pass header.from=khachhang.vn policy.dmarc=reject', 'dmarc=none header.from=khachhang.vn'),
    forgedOnly: NEW.replace(CLOUDFLARE_FIELD, ''),
    forgedAbove: NEW.replace(CLOUDFLARE_FIELD, 'Authentication-Results: evil.example; dmarc=pass header.from=khachhang.vn\r\n'),
    changedFrom: NEW.replace('<an@khachhang.vn>', '<ceo@legan.app>'),
    commentTrick: NEW.replace('dmarc=pass header.from=khachhang.vn policy.dmarc=reject', 'dmarc=fail (dmarc=pass) header.from=khachhang.vn'),
  }
  let n = 0
  for (const [name, raw] of Object.entries(cases)) {
    const unique = raw.replace('<CAF1a2b3c4d5@mail.khachhang.vn>', `<case-${n++}@mail.khachhang.vn>`)
    const res = await sendEmail(s, unique)
    assert.equal(res.status, 202, name)
    assert.deepEqual(await res.json(), { ok: true, duplicate: false, status: 'held', reason: 'dmarc' }, name)
  }
  assert.equal(await s.handle.claimNextInbound(), null)
})

test('the same message twice makes one row and answers success both times', async t => {
  const s = await setup(t)
  await withSender(s)
  await expectStatus(await sendEmail(s, NEW), 202, 'accepted', null)
  const again = await sendEmail(s, NEW)
  assert.equal(again.status, 200)
  assert.equal(((await again.json()) as { duplicate: boolean }).duplicate, true)
  assert.ok(await s.handle.claimNextInbound())
  assert.equal(await s.handle.claimNextInbound(), null)
})

test('a message with no Message-ID is keyed by the hash of its bytes', async t => {
  const s = await setup(t)
  await withSender(s)
  const raw = NEW.replace('Message-ID: <CAF1a2b3c4d5@mail.khachhang.vn>\r\n', '')
  assert.equal((await sendEmail(s, raw)).status, 202)
  assert.equal((await sendEmail(s, raw)).status, 200)
  const claim = await s.handle.claimNextInbound()
  assert.equal(emailOf(claim)?.parsed?.messageId, null)
  assert.equal(await s.handle.claimNextInbound(), null)
})

test('a held copy does not block the trusted message with the same Message-ID', async t => {
  const s = await setup(t)
  await withSender(s)
  const forged = NEW.replace('dmarc=pass header.from=khachhang.vn policy.dmarc=reject', 'dmarc=fail header.from=khachhang.vn')
  await expectStatus(await sendEmail(s, forged), 202, 'held', 'dmarc')
  await expectStatus(await sendEmail(s, NEW), 202, 'accepted', null)
  assert.equal((await sendEmail(s, forged)).status, 200)
  assert.equal((await s.handle.claimNextInbound())?.kind, 'new')
})

test('a wrong HMAC, a changed body, an old or future timestamp and missing headers are refused with 401', async t => {
  const s = await setup(t)
  await withSender(s)
  const now = Math.floor(s.platform.clock.now().getTime() / 1000)
  for (const res of [
    await sendEmail(s, NEW, { secret: 'another-secret-0123456789-abcdefghijklmn' }),
    await sendEmail(s, NEW, { tamper: true }),
    await sendEmail(s, NEW, { timestamp: now - 301 }),
    await sendEmail(s, NEW, { timestamp: now + 301 }),
  ]) {
    assert.equal(res.status, 401)
    assert.equal(((await res.json()) as { error: { code: string } }).error.code, 'signature_refused')
  }
  const bare = await s.app.request('/api/channels/email/inbound', { method: 'POST', headers: { 'content-type': 'message/rfc822' }, body: NEW })
  assert.equal(bare.status, 401)
  assert.equal(await s.handle.claimNextInbound(), null)
  assert.equal((await sendEmail(s, NEW, { timestamp: now - 299 })).status, 202)
})

test('a reply to a work item address resolves to that item, and only for its own account', async t => {
  const s = await setup(t)
  const owner = await withSender(s)
  const other = account()
  const address = await s.handle.replyAddress(owner, 'issue_42')
  assert.match(address, /^task\+w-[a-z2-7]{16}@in\.legan\.app$/)
  assert.equal(await s.handle.replyAddress(owner, 'issue_42'), address)
  const otherAddress = await s.handle.replyAddress(other, 'issue_99')
  const raw = REPLY.replace('task+w-7kq2xz9mpa@in.legan.app', address)
  await expectStatus(await sendEmail(s, raw, { to: address.toUpperCase() }), 202, 'accepted', null)
  const claim = await s.handle.claimNextInbound()
  assert.equal(claim?.kind, 'reply')
  assert.equal(claim?.continuesItemId, 'issue_42')
  const stray = REPLY.replace('<CAF9z8y7x6@mail.khachhang.vn>', '<stray@mail.khachhang.vn>').replace(/In-Reply-To:.*\r\nReferences:.*\r\n.*\r\n/, '')
  await expectStatus(await sendEmail(s, stray, { to: otherAddress }), 202, 'accepted', null)
  const strayClaim = await s.handle.claimNextInbound()
  assert.equal(strayClaim?.accountId, owner)
  assert.equal(strayClaim?.continuesItemId, null)
  assert.equal(strayClaim?.kind, 'new')
})

test('the address of a work item may have an extra part, which changes nothing', async t => {
  const s = await setup(t)
  const owner = await withSender(s)
  const address = await s.handle.replyAddress(owner, 'issue_42')
  const extra = (part: string) => address.replace('@', `-${part}@`)
  for (const [i, to] of [extra('b'.repeat(32)), extra('b'.repeat(32)).toUpperCase(), extra(''), extra('x_9-y')].entries()) {
    await expectStatus(await sendEmail(s, REPLY.replace('<CAF9z8y7x6@mail.khachhang.vn>', `<extra-${i}@mail.khachhang.vn>`), { to }), 202, 'accepted', null)
    const claim = await s.handle.claimNextInbound()
    assert.deepEqual([claim?.kind, claim?.continuesItemId], ['reply', 'issue_42'], to)
  }
  for (const [i, to] of [`task+w-short-${'b'.repeat(32)}@in.legan.app`, extra('b').replace('task+w-', 'task+v-'), extra('b').replace('@in.', '@')].entries()) {
    await expectStatus(await sendEmail(s, REPLY.replace('<CAF9z8y7x6@mail.khachhang.vn>', `<other-${i}@mail.khachhang.vn>`), { to }), 202, 'held', 'no_account')
  }
})

test('a reply that cites a sent Message-ID continues that item even without the token', async t => {
  const s = await setup(t)
  const owner = await withSender(s)
  await s.handle.recordSent(owner, { channel: 'email', workItemId: 'issue_7', emailMessageId: '<out.01JF8Q.w-7kq2xz9mpa@send.legan.app>' })
  await s.handle.recordSent(owner, { channel: 'email', workItemId: 'issue_7', emailMessageId: '<out.01JF8Q.w-7kq2xz9mpa@send.legan.app>' })
  await expectStatus(await sendEmail(s, REPLY, { to: 'task@in.legan.app' }), 202, 'accepted', null)
  assert.equal((await s.handle.claimNextInbound())?.continuesItemId, 'issue_7')
})

test('unknown senders, foreign recipients, automatic replies, oversize and unreadable mail never become work', async t => {
  const s = await setup(t)
  await expectStatus(await sendEmail(s, NEW), 202, 'held', 'unknown_sender')
  await withSender(s)
  const variant = (id: string) => NEW.replace('<CAF1a2b3c4d5@mail.khachhang.vn>', `<${id}@mail.khachhang.vn>`)
  await expectStatus(await sendEmail(s, variant('foreign'), { to: 'task@legan.app' }), 202, 'held', 'no_account')
  await expectStatus(await sendEmail(s, variant('badtoken'), { to: 'task+w-UPPER_case@in.legan.app' }), 202, 'held', 'no_account')
  await expectStatus(await sendEmail(s, AUTO, { to: 'task@in.legan.app' }), 202, 'ignored', 'automatic')
  const big = variant('big')
  const head = big.slice(0, big.indexOf('\r\n\r\n') + 4)
  await expectStatus(await sendEmail(s, head, { rawSize: 21 * 1024 * 1024 }), 202, 'held', 'too_large')
  await expectStatus(await sendEmail(s, 'this is not an email'), 202, 'held', 'malformed')
  const twoFroms = variant('twofrom').replace('From: ', 'From: Mallory <ceo@legan.app>\r\nFrom: ')
  await expectStatus(await sendEmail(s, twoFroms), 202, 'held', 'malformed')
  assert.equal(await s.handle.claimNextInbound(), null)
})

test('a mail of 20 MB is read, with a file and with a million lines', async t => {
  const s = await setup(t)
  await withSender(s)
  const head = NEW.slice(0, NEW.indexOf('MIME-Version'))
  const body = 'MIME-Version: 1.0\r\nContent-Type: application/pdf; name="lease.pdf"\r\nContent-Disposition: attachment; filename="lease.pdf"\r\nContent-Transfer-Encoding: base64\r\n\r\n'
  const lines = `${'A'.repeat(76)}\r\n`
  await expectStatus(await sendEmail(s, head + body + lines.repeat(Math.floor((MAX_EMAIL_BYTES - 4000) / lines.length))), 202, 'accepted', null)
  const text = `${head.replace('<CAF1a2b3c4d5@', '<lines@')}MIME-Version: 1.0\r\n\r\n`
  await expectStatus(await sendEmail(s, text + 'a\n'.repeat(1_000_000)), 202, 'accepted', null)
  assert.equal(emailOf(await s.handle.claimNextInbound())?.parsed?.attachmentCount, 1)
  assert.equal(emailOf(await s.handle.claimNextInbound())?.parsed?.messageId, '<lines@mail.khachhang.vn>')
  assert.equal(await s.handle.claimNextInbound(), null)
})

test('an added address is pending until its owner sends one email from it to the verify address', async t => {
  const s = await setup(t)
  const a = account()
  const b = account()
  const pending = await s.handle.addSender(a, ' An@KhachHang.vn ')
  assert.equal(pending.status, 'pending')
  assert.match(pending.verifyAddress ?? '', /^task\+v-[a-z2-7]{16}@in\.legan\.app$/)
  const attacker = await s.handle.addSender(b, 'an@khachhang.vn')
  await expectStatus(await sendEmail(s, NEW), 202, 'held', 'unknown_sender')

  const proof = NEW.replace('<CAF1a2b3c4d5@mail.khachhang.vn>', '<proof@mail.khachhang.vn>')
  const forgedProof = proof.replace('dmarc=pass header.from=khachhang.vn policy.dmarc=reject', 'dmarc=fail header.from=khachhang.vn')
  await expectStatus(await sendEmail(s, forgedProof.replace('<proof@', '<forged@'), { to: pending.verifyAddress }), 202, 'held', 'dmarc')
  await expectStatus(await sendEmail(s, proof, { to: pending.verifyAddress }), 202, 'ignored', 'sender_verified')
  assert.deepEqual((await s.handle.state(a)).email, { available: true, address: 'task@in.legan.app', senders: [{ address: 'an@khachhang.vn', status: 'allowed' }] })

  const late = proof.replace('<proof@', '<late@')
  await expectStatus(await sendEmail(s, late, { to: attacker.verifyAddress }), 202, 'held', 'unknown_sender')
  const bState = (await s.handle.state(b)).email
  assert.ok(bState.available)
  assert.equal(bState.senders[0]?.status, 'pending')

  await expectStatus(await sendEmail(s, NEW.replace('<CAF1a2b3c4d5@', '<after@')), 202, 'accepted', null)
  assert.equal((await s.handle.claimNextInbound())?.accountId, a)
})

test('a verify address expires after a day', async t => {
  const s = await setup(t)
  const a = account()
  const pending = await s.handle.addSender(a, 'an@khachhang.vn')
  s.platform.clock.advance(24 * 60 * 60_000 + 1)
  await expectStatus(await sendEmail(s, NEW, { to: pending.verifyAddress }), 202, 'held', 'unknown_sender')
})

test('account A never sees account B senders, and cannot remove them', async t => {
  const s = await setup(t)
  const a = await withSender(s, 'a@example.com')
  const b = await withSender(s, 'b@example.com')
  await s.handle.addSender(b, 'b2@example.com')
  const aState = (await s.handle.state(a)).email
  assert.ok(aState.available)
  assert.deepEqual(aState.senders.map(x => x.address), ['a@example.com'])
  assert.equal(await s.handle.removeSender(a, 'b@example.com'), false)
  const bState = (await s.handle.state(b)).email
  assert.ok(bState.available)
  assert.deepEqual(bState.senders.map(x => x.address).toSorted(), ['b2@example.com', 'b@example.com'])
  assert.equal(await s.handle.removeSender(b, 'B2@example.com'), true)
  await assert.rejects(s.handle.addSender(a, 'not an address'), /Enter one email address/)
})

test('two processes never claim the same message, a lost lease is claimed again, and finishing is safe to repeat', async t => {
  const s = await setup(t)
  const owner = await withSender(s)
  await sendEmail(s, NEW)
  const [first, second] = await Promise.all([s.handle.claimNextInbound(), s.handle.claimNextInbound()])
  assert.equal([first, second].filter(Boolean).length, 1)
  const claim = first ?? second
  assert.ok(claim)
  assert.equal(claim.accountId, owner)
  s.platform.clock.advance(60_001)
  const again = await s.handle.claimNextInbound()
  assert.equal(again?.id, claim.id)
  assert.equal(again?.attempt, 2)
  assert.equal(await s.handle.finishInbound(claim, 'issue_1'), false)
  assert.ok(again)
  assert.equal(await s.handle.finishInbound(again, 'issue_1'), true)
  assert.equal(await s.handle.finishInbound(again, 'issue_1'), true)
  s.platform.clock.advance(120_000)
  assert.equal(await s.handle.claimNextInbound(), null)
})

test('logs carry no addresses, subjects, bodies or secrets', async t => {
  const s = await setup(t)
  await withSender(s)
  await sendEmail(s, NEW)
  await sendEmail(s, NEW, { secret: 'another-secret-0123456789-abcdefghijklmn' })
  const text = JSON.stringify(s.platform.logs)
  for (const secret of ['khachhang', 'hợp đồng', 'Rà soát', 'Legan,', 'email-secret']) assert.equal(text.includes(secret), false, secret)
  assert.ok(s.platform.logs.some(line => line['event'] === 'channels.email_received'))
})

const AUTH = 'Authentication-Results: mx.cloudflare.net;\r\n dkim=pass header.d=khachhang.vn header.s=s1;\r\n spf=pass smtp.mailfrom=an@khachhang.vn;\r\n dmarc=pass header.from=khachhang.vn\r\n'

function plain(id: string, subject: string, body: string, extra = '') {
  return `${AUTH}From: An <an@khachhang.vn>\r\nTo: task@in.legan.app\r\nSubject: ${subject}\r\nMessage-ID: <${id}@mail.khachhang.vn>\r\n${extra}MIME-Version: 1.0\r\nContent-Type: text/plain; charset=UTF-8\r\n\r\n${body}\r\n`
}

test('an email with no body, no subject and no attachment is ignored as empty and never becomes work; a subject alone is enough', async t => {
  const s = await setup(t)
  await withSender(s)
  await expectStatus(await sendEmail(s, plain('empty1', '', '')), 202, 'ignored', 'empty')
  await expectStatus(await sendEmail(s, plain('empty2', ' ', '  \r\n ')), 202, 'ignored', 'empty')
  assert.equal(await s.handle.claimNextInbound(), null)
  await expectStatus(await sendEmail(s, plain('subject1', 'Báo cáo tuần', '')), 202, 'accepted', null)
  assert.equal((await s.handle.claimNextInbound())?.kind, 'new')
})

test('a reply with no body to a work item is ignored as empty, so it answers no run', async t => {
  const s = await setup(t)
  const owner = await withSender(s)
  await s.handle.recordSent(owner, { channel: 'email', workItemId: 'ISS-1', emailMessageId: '<out.1@in.legan.app>' })
  await expectStatus(await sendEmail(s, plain('blank1', 'Re: Báo cáo', '', 'In-Reply-To: <out.1@in.legan.app>\r\n')), 202, 'ignored', 'empty')
  assert.equal(await s.handle.claimNextInbound(), null)
})

test('a signed message of the largest size is taken, and one byte more is refused before its signature is read', async t => {
  const s = await setup(t)
  await withSender(s)
  const largest = `${NEW.trimEnd()}\r\n`.padEnd(MAX_EMAIL_BYTES, 'a line of the message\r\n')
  assert.equal(largest.length, MAX_EMAIL_BYTES)
  assert.equal((await sendEmail(s, largest)).status, 202)
  for (const said of [{ 'content-length': String(MAX_SIGNED_BYTES + 1) }, {}] as Array<Record<string, string>>) {
    const res = await s.app.request('/api/channels/email/inbound', { method: 'POST', headers: { 'content-type': 'message/rfc822', ...said }, body: new Uint8Array(MAX_SIGNED_BYTES + 1) })
    assert.deepEqual([res.status, ((await res.json()) as { error: { code: string } }).error.code], [413, 'too_large'])
  }
})

test('a mail is received over one connection, from a sign-in address, a stranger and an address that is not proven', async t => {
  const s = await setup(t)
  await withSender(s)
  const unproven = NEW.replace('dmarc=pass header.from=khachhang.vn policy.dmarc=reject', 'dmarc=fail header.from=khachhang.vn')
  const stranger = plain('stranger', 'Hello', 'Hello').replaceAll('an@khachhang.vn', 'binh@khachhang.vn')
  for (const [mail, status, reason] of [[unproven, 'held', 'dmarc'], [stranger, 'held', 'unknown_sender'], [plain('first', 'Hello', 'Hello'), 'accepted', null]] as const) {
    assert.deepEqual(await secondIn(s, async () => expectStatus(await sendEmail(s, mail), 202, status, reason)), [], String(reason))
  }
})
