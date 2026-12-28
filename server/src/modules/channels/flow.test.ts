import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AccountId } from '../../platform/index.ts'
import { LATEST_RUNNER_VERSION } from '../machines/index.ts'
import type { RunView } from '../runs/index.ts'
import { BOT_TOKEN, CLAUDE, fixture, linkBot, OTHER_TOKEN, postUpdate, privateMessage, runner, sendEmail, setup, signIn, type Setup, type TelegramUser } from './testing/support.ts'

const NEW = fixture('1-new-request.eml')
const REPLY = fixture('2-reply.eml')
const AUTO = fixture('3-auto-reply.eml')
const an: TelegramUser = { id: 7000000001, username: 'an_vn' }

const issues = async (s: Setup, accountId: AccountId) => (await s.records.list(accountId, 'issues')).filter(r => !r.deleted)
const activity = async (s: Setup, accountId: AccountId, issue: string) => (await s.records.list<string>(accountId, 'activity')).filter(r => r.data?.['issue'] === issue)
const agentRuns = async (s: Setup, accountId: AccountId) => (await s.records.list(accountId, 'agentRuns')).map(r => r.data as Record<string, unknown> & { state: string })
const drain = (s: Setup) => s.platform.outbox.drain()
const run = async (s: Setup, accountId: AccountId, id: string) => (await s.runs.get(accountId, id as RunView['id'])) as RunView

async function signedIn(s: Setup) {
  const { accountId } = await signIn(s, 'an@khachhang.vn')
  s.platform.mail.sent.length = 0
  return accountId
}

async function linkTelegram(s: Setup, accountId: AccountId, user: TelegramUser = an) {
  await linkBot(s, accountId, user)
  await drain(s)
  s.telegramCalls.length = 0
}

async function settleAgain(s: Setup, accountId: AccountId, runId: string) {
  await s.platform.db.tx(tx => s.platform.outbox.add(tx, 'runs.settled.channels', `${runId}:again`, { runId, accountId }))
  await drain(s)
}

test('an email becomes a Triage work item with its attachment, runs, and gets one threaded reply with the result file', async t => {
  const s = await setup(t)
  const accountId = await signedIn(s)
  const computer = await runner(s, accountId)
  await computer.claim()
  assert.equal((await sendEmail(s, NEW)).status, 202)
  assert.equal(await s.handle.processNext(), true)
  assert.equal(await s.handle.processNext(), false)

  const [issue] = await issues(s, accountId)
  assert.equal(issue?.id, 'ISS-1')
  assert.equal(issue?.data?.['status'], 'triage')
  assert.equal(issue?.data?.['title'], 'Rà soát hợp đồng thuê nhà trước thứ Sáu')
  assert.match(String(issue?.data?.['description']), /Vui lòng rà soát hợp đồng/)
  assert.equal((issue?.data?.['source'] as { kind: string } | undefined)?.kind, 'email')
  assert.equal(issue?.data?.['outside'], true)
  const [created] = await activity(s, accountId, 'ISS-1')
  const attach = created?.data?.['attach'] as Array<{ fileId: string; name: string; path: string }>
  assert.equal(attach[0]?.name, 'Hợp đồng thuê nhà.docx')
  assert.equal((await s.files.meta(accountId, attach[0]?.fileId as never))?.source, 'channel')

  await drain(s)
  assert.equal(s.platform.mail.sent.length, 0, 'email gets no acknowledgement')

  assert.equal((await s.files.text(accountId, attach[0]?.fileId as never))?.status, 'ok')
  const [spec] = [...await computer.claim(), ...await computer.claim()]
  assert.ok(spec)
  assert.deepEqual(spec.inputs.map(i => i.path), ['inputs/Hợp đồng thuê nhà.docx', 'inputs/Hợp đồng thuê nhà.docx.txt'])
  await computer.finish(spec, 'Đã rà soát. Xem báo cáo đính kèm.', [{ path: 'Bao-cao.md', content: 'Báo cáo' }])
  await drain(s)
  await settleAgain(s, accountId, spec.id)

  assert.equal(s.platform.mail.sent.length, 1)
  const [reply] = s.platform.mail.sent
  assert.equal(reply?.to, 'an@khachhang.vn')
  assert.equal(reply?.from, 'Legan <task@in.legan.app>')
  assert.equal(reply?.subject, 'Re: Rà soát hợp đồng thuê nhà trước thứ Sáu')
  assert.match(reply?.text ?? '', /^Đã rà soát/)
  assert.equal(reply?.headers?.['In-Reply-To'], '<CAF1a2b3c4d5@mail.khachhang.vn>')
  assert.equal(reply?.headers?.['References'], '<CAF1a2b3c4d5@mail.khachhang.vn>')
  assert.match(reply?.headers?.['Message-ID'] ?? '', /^<legan\.[0-9a-f]{32}@in\.legan\.app>$/)
  assert.equal(reply?.replyTo, await s.handle.replyAddress(accountId, 'ISS-1'))
  assert.equal(reply?.idempotencyKey, `channels:reply:${spec.id}`)
  assert.equal(reply?.attachments?.[0]?.filename, 'Bao-cao.md')
  assert.equal(Buffer.from(reply?.attachments?.[0]?.content ?? []).toString(), 'Báo cáo')
})

test('mail from a second address the person allowed counts as started by them, and its run shows the address', async t => {
  const s = await setup(t)
  const { accountId } = await signIn(s, 'binh@khachhang.vn')
  const { verifyAddress } = await s.handle.addSender(accountId, 'an@khachhang.vn')
  await sendEmail(s, NEW.replace('<CAF1a2b3c4d5@', '<proof@'), { to: verifyAddress! })
  const computer = await runner(s, accountId)
  await computer.claim()
  await sendEmail(s, NEW)
  await s.handle.processNext()
  const [spec] = await computer.claim()
  const [session] = await s.records.list(accountId, 'agentSessions')
  const [shown] = (session?.data?.['runs'] ?? []) as Array<{ startedFrom?: string }>
  assert.equal(shown?.startedFrom, 'an@khachhang.vn')
  assert.doesNotMatch(JSON.stringify(s.platform.logs), /an@khachhang/)
  await computer.finish(spec!, 'Xong.', [])
  assert.equal((await s.runs.rerun(accountId, spec!.id as RunView['id'])).startedFrom, null)
})

test('a question goes back by email, and a reply to the item address answers it with the quote stripped', async t => {
  const s = await setup(t)
  const accountId = await signedIn(s)
  const computer = await runner(s, accountId)
  await computer.claim()
  await sendEmail(s, NEW.replace(/Content-Type: multipart\/mixed[\s\S]*$/, 'Content-Type: text/plain; charset=UTF-8\r\n\r\nSoạn hợp đồng.\r\n'))
  await s.handle.processNext()
  const [first] = await computer.claim()
  assert.ok(first)
  await computer.ask(first, 'Hợp đồng cho năm nào?')
  await drain(s)
  assert.equal((await issues(s, accountId))[0]?.data?.['outside'], true)
  const question = s.platform.mail.sent.at(-1)
  assert.match(question?.text ?? '', /Hợp đồng cho năm nào\?/)
  assert.match(question?.text ?? '', /Reply to this message/)

  const replyTo = question?.replyTo ?? ''
  const answer = REPLY.replace('task+w-7kq2xz9mpa@in.legan.app', replyTo).replace('<out.01JF8Q.w-7kq2xz9mpa@send.legan.app>', question?.headers?.['Message-ID'] ?? '')
  assert.equal((await sendEmail(s, answer, { to: replyTo })).status, 202)
  await s.handle.processNext()
  assert.equal((await issues(s, accountId)).length, 1)
  const runsNow = await agentRuns(s, accountId)
  assert.equal(runsNow.length, 2)
  const [second] = await computer.claim()
  assert.ok(second)
  const answered = await run(s, accountId, second.id)
  assert.equal(answered.message, 'Cảm ơn. Thêm giúp mình điều khoản về tiền cọc nhé.')
  assert.match(second.prompt, /<<<TEXT_FROM_OUTSIDE id="([a-f0-9]{16})">>>\nCảm ơn\. Thêm giúp mình điều khoản về tiền cọc nhé\.\n\s*<<<END_TEXT_FROM_OUTSIDE id="\1">>>/)
  assert.equal(answered.sessionId, (await run(s, accountId, first.id)).sessionId)
  const comments = (await activity(s, accountId, 'ISS-1')).filter(a => a.data?.['kind'] === 'comment' && a.data?.['source'])
  assert.equal(comments[0]?.data?.['text'], 'Cảm ơn. Thêm giúp mình điều khoản về tiền cọc nhé.')
  assert.deepEqual([comments[0]?.data?.['session'], comments[0]?.data?.['run']], [answered.sessionId, second.id])
  const [created] = (await activity(s, accountId, 'ISS-1')).filter(a => a.data?.['kind'] === 'event')
  assert.deepEqual([created?.data?.['session'], created?.data?.['run']], [undefined, undefined])
})

test('a message that joins an item the person typed marks the item before its run starts', async t => {
  const s = await setup(t)
  const accountId = await signedIn(s)
  const computer = await runner(s, accountId)
  await computer.claim()
  await s.records.mutate(accountId, 'browser', [{ mutationId: 'typed-1', collection: 'issues' as string, id: 'ISS-1', op: 'put', data: { title: 'Typed', description: 'By the person', status: 'todo' } }])
  const replyTo = (await s.handle.replyAddress(accountId, 'ISS-1')) ?? ''
  assert.equal((await sendEmail(s, REPLY.replace('task+w-7kq2xz9mpa@in.legan.app', replyTo), { to: replyTo })).status, 202)
  await s.handle.processNext()
  assert.deepEqual((await issues(s, accountId)).map(issue => [issue.id, issue.data?.['outside']]), [['ISS-1', true]])
  const [spec] = await computer.claim()
  assert.deepEqual([spec?.mode, spec?.web], ['outside', false])
})

test('a reply citing a sent Message-ID continues the item, and a new subject starts another', async t => {
  const s = await setup(t)
  const accountId = await signedIn(s)
  const computer = await runner(s, accountId)
  await computer.claim()
  await sendEmail(s, NEW)
  await s.handle.processNext()
  const [spec] = await computer.claim()
  assert.ok(spec)
  await computer.finish(spec, 'Xong.')
  await drain(s)
  const sentId = s.platform.mail.sent.at(-1)?.headers?.['Message-ID'] ?? ''
  const follow = REPLY.replace('<out.01JF8Q.w-7kq2xz9mpa@send.legan.app>', sentId).replace('<out.01JF8Q.w-7kq2xz9mpa@send.legan.app>', sentId)
  await sendEmail(s, follow, { to: 'task@in.legan.app' })
  await s.handle.processNext()
  assert.equal((await issues(s, accountId)).length, 1)
  const other = NEW.replace('<CAF1a2b3c4d5@', '<other@').replace(/^Subject: .*$/m, `Subject: =?UTF-8?B?${Buffer.from('Slide cho buổi họp').toString('base64')}?=`)
  await sendEmail(s, other)
  await s.handle.processNext()
  assert.deepEqual((await issues(s, accountId)).map(i => i.data?.['title']).toSorted(), ['Rà soát hợp đồng thuê nhà trước thứ Sáu', 'Slide cho buổi họp'])
})

test('the same email twice makes one item and one run', async t => {
  const s = await setup(t)
  const accountId = await signedIn(s)
  await sendEmail(s, NEW)
  await sendEmail(s, NEW)
  while (await s.handle.processNext()) {}
  assert.equal((await issues(s, accountId)).length, 1)
  assert.equal((await agentRuns(s, accountId)).length, 1)
})

test('a crash between claim and finish creates one item, one comment, one file and one run', async t => {
  const s = await setup(t)
  const accountId = await signedIn(s)
  await sendEmail(s, NEW)
  await s.handle.processNext()
  await s.platform.db.query(`update channels_inbound set status = 'accepted', work_item_id = null, processed_at = null, claimed_until = null, claim_token = null`)
  assert.equal(await s.handle.processNext(), true)
  assert.equal((await issues(s, accountId)).length, 1)
  assert.equal((await activity(s, accountId, 'ISS-1')).length, 1)
  assert.equal((await agentRuns(s, accountId)).length, 1)
  const attach = (await activity(s, accountId, 'ISS-1'))[0]?.data?.['attach'] as unknown[]
  assert.equal(attach.length, 1)
})

test('held, unknown and automatic mail never gets a work item, and only the real stranger gets the one short reply', async t => {
  const s = await setup(t)
  const accountId = await signedIn(s)
  await sendEmail(s, NEW.replace('dmarc=pass header.from=khachhang.vn policy.dmarc=reject', 'dmarc=fail header.from=khachhang.vn'))
  await sendEmail(s, NEW.replace('<CAF1a2b3c4d5@', '<x@').replace('<an@khachhang.vn>', '<stranger@khachhang.vn>'))
  await sendEmail(s, AUTO, { to: 'task@in.legan.app' })
  assert.equal(await s.handle.processNext(), false)
  await drain(s)
  assert.equal((await issues(s, accountId)).length, 0)
  assert.deepEqual(s.platform.mail.sent.map(m => m.to), ['stranger@khachhang.vn'])
})

test('with no computer online the email reply says so in plain words, and the run waits', async t => {
  const s = await setup(t)
  const accountId = await signedIn(s)
  await sendEmail(s, NEW)
  await s.handle.processNext()
  await drain(s)
  assert.equal((await agentRuns(s, accountId))[0]?.state, 'queued')
  assert.equal(s.platform.mail.sent.length, 1)
  assert.match(s.platform.mail.sent[0]?.text ?? '', /^Legan saved your request as ISS-1 .*\. No computer is connected to Legan yet, so it starts by itself/)
})

test('a message while the item is busy is kept on the item as unsent, gets the same short receipt by email, and starts the next run when the current one ends', async t => {
  const s = await setup(t)
  const accountId = await signedIn(s)
  const computer = await runner(s, accountId)
  await computer.claim()
  await sendEmail(s, NEW)
  await s.handle.processNext()
  const [spec] = await computer.claim()
  assert.ok(spec)
  const address = await s.handle.replyAddress(accountId, 'ISS-1')
  await sendEmail(s, REPLY.replace('task+w-7kq2xz9mpa@in.legan.app', address), { to: address })
  await s.handle.processNext()
  assert.equal((await agentRuns(s, accountId)).length, 1)
  const kept = (await activity(s, accountId, 'ISS-1')).filter(a => a.data?.['kind'] === 'comment')
  assert.equal(kept.length, 1)
  assert.deepEqual([kept[0]?.data?.['session'], kept[0]?.data?.['run'], kept[0]?.data?.['unsent']], [undefined, undefined, true])
  await drain(s)
  assert.deepEqual(s.platform.mail.sent.map(m => m.text), ['Legan is still working on ISS-1 (Rà soát hợp đồng thuê nhà trước thứ Sáu). Your message is saved on it, and Legan starts on it when the current work finishes.'])
  assert.equal(s.platform.mail.sent[0]?.headers?.['In-Reply-To'], '<CAF9z8y7x6@mail.khachhang.vn>', 'the receipt answers the follow-up itself')
  await computer.finish(spec, 'Xong.')
  await drain(s)
  assert.match(s.platform.mail.sent.at(-1)?.text ?? '', /Legan now starts on the message you sent in the meantime\./)
  assert.equal((await agentRuns(s, accountId)).length, 2)
})

test('Telegram: a message makes an item with an acknowledgement, the result comes back with its file, and a reply continues it', async t => {
  const s = await setup(t)
  const accountId = await signedIn(s)
  await linkTelegram(s, accountId)
  const computer = await runner(s, accountId)
  await computer.claim()
  await postUpdate(s, privateMessage(an, { text: 'Làm báo cáo tháng 12' }, 501))
  await s.handle.processNext()
  await drain(s)
  const [ack] = s.telegramCalls
  assert.equal(ack?.method, 'sendMessage')
  assert.equal(ack?.body['chat_id'], an.id)
  assert.equal(ack?.body['text'], 'Got it. This is a new issue, ISS-1 (Làm báo cáo tháng 12), and Legan is working on it.')
  assert.deepEqual(ack?.body['reply_parameters'], { message_id: 501, allow_sending_without_reply: true })

  const [spec] = await computer.claim()
  assert.ok(spec)
  await computer.finish(spec, 'Báo cáo xong.', [{ path: 'bao-cao.docx', content: 'docx bytes' }])
  await drain(s)
  await settleAgain(s, accountId, spec.id)
  const after = s.telegramCalls.slice(1)
  assert.deepEqual(after.map(c => c.method), ['sendMessage', 'sendDocument'])
  assert.equal(after[0]?.body['text'], 'Báo cáo xong.\n\nAttached: bao-cao.docx.')
  assert.match(after[1]?.raw.toString('latin1') ?? '', /filename="bao-cao\.docx"[\s\S]*docx bytes/)
  assert.ok(s.telegramCalls.every(c => c.token === BOT_TOKEN), 'every reply goes through the account’s own bot')

  const sent = await s.platform.db.query<{ telegram_message_id: string }>("select telegram_message_id from channels_outbound where work_item_id = 'ISS-1' order by telegram_message_id desc limit 1")
  await postUpdate(s, privateMessage(an, { text: 'Thêm phần chi phí', reply_to_message: { message_id: Number(sent.rows[0]?.telegram_message_id) } }, 502))
  await s.handle.processNext()
  assert.equal((await issues(s, accountId)).length, 1)
  const [next] = await computer.claim()
  assert.equal((await run(s, accountId, next?.id ?? '')).message, 'Thêm phần chi phí')

  await computer.finish(next as never, 'Đã thêm.')
  await drain(s)
  await postUpdate(s, privateMessage(an, { text: 'Lập danh sách khách mời' }, 503))
  await s.handle.processNext()
  assert.equal((await issues(s, accountId)).length, 2, 'a plain message after the work is done is a new request')

  await postUpdate(s, privateMessage(an, { text: '/new Soạn slide giới thiệu' }, 504))
  await s.handle.processNext()
  const titles = (await issues(s, accountId)).map(i => i.data?.['title']).toSorted()
  assert.deepEqual(titles, ['Làm báo cáo tháng 12', 'Lập danh sách khách mời', 'Soạn slide giới thiệu'])
})

test('Telegram: a plain message joins the newest item only while it runs or waits for an answer, and every receipt says which happened', async t => {
  const s = await setup(t)
  const accountId = await signedIn(s)
  await linkTelegram(s, accountId)
  const computer = await runner(s, accountId)
  await computer.claim()
  const receipt = async (text: string, id: number, replyTo?: number) => {
    s.telegramCalls.length = 0
    await postUpdate(s, privateMessage(an, replyTo ? { text, reply_to_message: { message_id: replyTo } } : { text }, id))
    await s.handle.processNext()
    await drain(s)
    return String(s.telegramCalls.find(c => c.method === 'sendMessage')?.body['text'] ?? '')
  }

  assert.equal(await receipt('Làm báo cáo quý 4', 3001), 'Got it. This is a new issue, ISS-1 (Làm báo cáo quý 4), and Legan is working on it.')
  const [first] = await computer.claim()
  assert.ok(first)

  const busy = await receipt('Thêm phần chi phí', 3002)
  assert.equal((await issues(s, accountId)).length, 1, 'a plain message while the item runs joins it')
  assert.match(busy, /^Legan is still working on ISS-1 \(Làm báo cáo quý 4\)\. Your message is saved on it, and Legan starts on it when the current work finishes\./)
  assert.match(busy, /To make this a new issue instead, send \/new and your request\.$/)

  await computer.ask(first, 'Năm nào?')
  await drain(s)
  const answered = await receipt('Năm 2026', 3003)
  assert.equal((await issues(s, accountId)).length, 1, 'a plain message while the item waits for an answer joins it')
  assert.equal(answered, 'Got it. Added to ISS-1 (Làm báo cáo quý 4). To make this a new issue instead, send /new and your request.')
  const [second] = await computer.claim()
  assert.equal((await run(s, accountId, second?.id ?? '')).message, 'Thêm phần chi phí\n\nNăm 2026', 'the message that waited goes along with the answer')

  await computer.finish(second as never, 'Xong.')
  await drain(s)
  const fresh = await receipt('Lập danh sách khách mời', 3004)
  assert.deepEqual((await issues(s, accountId)).map(i => i.id).toSorted(), ['ISS-1', 'ISS-2'], 'a plain message after the work is done is a new request')
  assert.equal(fresh, 'Got it. This is a new issue, ISS-2 (Lập danh sách khách mời), and Legan is working on it. To add this to ISS-1 instead, reply to my last message about ISS-1.')

  const { rows } = await s.platform.db.query<{ telegram_message_id: string }>("select telegram_message_id from channels_outbound where work_item_id = 'ISS-1' order by telegram_message_id desc limit 1")
  const added = await receipt('Thêm biểu đồ', 3005, Number(rows[0]?.telegram_message_id))
  assert.equal((await issues(s, accountId)).length, 2, 'a reply to a Legan message continues that message’s item')
  assert.equal(added, 'Got it. Added to ISS-1 (Làm báo cáo quý 4).')
})

test('Telegram: a question and its answer, and a file sent in the chat reaches the run', async t => {
  const s = await setup(t)
  const accountId = await signedIn(s)
  await linkTelegram(s, accountId)
  const computer = await runner(s, accountId)
  await computer.claim()
  await postUpdate(s, privateMessage(an, { caption: 'Tóm tắt file này', document: { file_id: 'F1', file_unique_id: 'U1', file_name: 'hop-dong.docx', file_size: 19 } }, 601))
  await s.handle.processNext()
  const [spec] = await computer.claim()
  assert.ok(spec)
  assert.deepEqual(spec.inputs.map(i => i.path), ['inputs/hop-dong.docx'])
  await computer.ask(spec, 'Bản tóm tắt dài bao nhiêu?')
  await drain(s)
  const asked = s.telegramCalls.at(-1)
  assert.match(String(asked?.body['text']), /Bản tóm tắt dài bao nhiêu\?/)
  const { rows } = await s.platform.db.query<{ id: string }>('select max(telegram_message_id) as id from channels_outbound')
  await postUpdate(s, privateMessage(an, { text: 'Một trang', reply_to_message: { message_id: Number(rows[0]?.id) } }, 602))
  await s.handle.processNext()
  const [answer] = await computer.claim()
  const answered = await run(s, accountId, answer?.id ?? '')
  assert.equal(answered.message, 'Một trang')
  assert.equal(answered.sessionId, (await run(s, accountId, spec.id)).sessionId)
})

test('Telegram: a part whose send was unclear is never sent again, a rate limit is retried, and long text is split', async t => {
  const s = await setup(t)
  const accountId = await signedIn(s)
  await linkTelegram(s, accountId)
  const computer = await runner(s, accountId)
  await computer.claim()
  await postUpdate(s, privateMessage(an, { text: 'Việc 1' }, 701))
  await s.handle.processNext()
  await drain(s)
  const texts = () => s.telegramCalls.filter(c => c.method === 'sendMessage').slice(1).map(c => String(c.body['text']))

  const [spec] = await computer.claim()
  assert.ok(spec)
  await computer.finish(spec, 'x'.repeat(5000))
  s.telegramAnswer.next = () => ({ status: 500, body: { ok: false, error_code: 500, description: 'Internal' } })
  await drain(s)
  assert.deepEqual(texts().map(text => text.length), [4096, 904])
  await settleAgain(s, accountId, spec.id)
  assert.deepEqual(texts().map(text => text.length), [4096, 904], 'the first part may have arrived, so it is not sent again')
  assert.ok(s.platform.logs.some(l => l['event'] === 'channels.telegram_send_unknown'))

  await postUpdate(s, privateMessage(an, { text: 'Thêm nữa', reply_to_message: { message_id: 9003 } }, 702))
  await s.handle.processNext()
  await drain(s)
  const [next] = await computer.claim()
  assert.ok(next)
  await computer.finish(next, 'Xong việc 2.')
  s.telegramAnswer.next = () => ({ status: 429, body: { ok: false, error_code: 429, description: 'Too Many Requests', parameters: { retry_after: 1 } } })
  await drain(s)
  s.platform.clock.advance(120_000)
  await drain(s)
  assert.deepEqual(texts().filter(text => text === 'Xong việc 2.').length, 2, 'one refused, one sent')
  await settleAgain(s, accountId, next.id)
  assert.deepEqual(texts().filter(text => text === 'Xong việc 2.').length, 2)
})

test('Telegram: each account’s replies go through its own bot, and none go once the bot is disconnected', async t => {
  const s = await setup(t)
  const accountId = await signedIn(s)
  const { accountId: other } = await signIn(s, 'binh@khachhang.vn')
  const binh: TelegramUser = { id: 7000000002 }
  await linkTelegram(s, accountId)
  await linkBot(s, other, binh, OTHER_TOKEN)
  await drain(s)
  s.telegramCalls.length = 0
  const mine = await runner(s, accountId)
  const theirs = await runner(s, other)
  await mine.claim()
  await theirs.claim()
  await postUpdate(s, privateMessage(an, { text: 'Việc của An' }, 801))
  await postUpdate(s, privateMessage(binh, { text: 'Việc của Bình' }, 801), OTHER_TOKEN)
  await s.handle.processNext()
  await s.handle.processNext()
  await drain(s)
  assert.deepEqual(s.telegramCalls.map(c => [c.token, c.body['chat_id']]).toSorted(), [[BOT_TOKEN, an.id], [OTHER_TOKEN, binh.id]].toSorted())

  const [spec] = await mine.claim()
  assert.ok(spec)
  assert.equal(await s.handle.disconnectTelegram(accountId), true)
  s.telegramCalls.length = 0
  await mine.finish(spec, 'Xong.')
  await drain(s)
  assert.deepEqual(s.telegramCalls.filter(c => c.method !== 'deleteWebhook'), [])
  assert.ok(s.platform.logs.some(l => l['event'] === 'channels.telegram_reply_unconfigured'))
})

test('Telegram: a bare /new makes no item and starts no run, and the next message is a new item beside the open one', async t => {
  const s = await setup(t)
  const accountId = await signedIn(s)
  await linkTelegram(s, accountId)
  const computer = await runner(s, accountId)
  await computer.claim()
  await postUpdate(s, privateMessage(an, { text: 'Làm báo cáo tháng 12' }, 901))
  await s.handle.processNext()
  await drain(s)
  assert.equal((await issues(s, accountId)).length, 1)
  const runsBefore = (await agentRuns(s, accountId)).length
  s.telegramCalls.length = 0

  await postUpdate(s, privateMessage(an, { text: '/new' }, 902))
  assert.equal(await s.handle.processNext(), false)
  await drain(s)
  assert.equal((await issues(s, accountId)).length, 1)
  assert.equal((await agentRuns(s, accountId)).length, runsBefore)
  assert.deepEqual(s.telegramCalls.map(c => c.body['text']), ['Send your request in the next message and Legan starts a new issue.'])

  await postUpdate(s, privateMessage(an, { text: 'Soạn slide giới thiệu' }, 903))
  await s.handle.processNext()
  const titles = (await issues(s, accountId)).map(i => i.data?.['title']).toSorted()
  assert.deepEqual(titles, ['Làm báo cáo tháng 12', 'Soạn slide giới thiệu'])
})

test('the program and model chosen in Settings do the work, and Claude Code does what came from someone else', async t => {
  const s = await setup(t, { router: false })
  const accountId = await signedIn(s)
  await linkTelegram(s, accountId)
  await s.records.mutate(accountId, 'browser', [{ mutationId: 'm1', collection: 'settings', id: 'computer', op: 'put', data: { agent: 'codex', models: { codex: 'gpt-5-codex', claude: 'claude-opus-5-6' } } }])
  await postUpdate(s, privateMessage(an, { text: '/new Draft the lease summary' }, 300))
  await s.handle.processNext()
  await sendEmail(s, NEW)
  await s.handle.processNext()
  const by = (await agentRuns(s, accountId)).map(made => [made['agent'], made['model'], made['state']]).toSorted()
  assert.deepEqual(by, [['claude', 'claude-opus-5-6', 'queued'], ['codex', 'gpt-5-codex', 'queued']])
})

const mailOf = (n: number) => `From: An <an@khachhang.vn>\r\nTo: task@in.legan.app\r\nSubject: Summary ${n}\r\nMessage-ID: <summary-${n}@khachhang.vn>\r\nAuthentication-Results: mx.cloudflare.net; dkim=pass header.d=khachhang.vn; dmarc=pass header.from=khachhang.vn\r\nContent-Type: text/plain\r\n\r\nDraft summary ${n}\r\n`
const signedInTo = (program: string, mark: string) => ({ agent: program, method: program === 'claude' ? 'claude.ai' : 'chatgpt', plan: null, label: 'm•••@e•••.com', fingerprint: mark, mark, address: null, expiresAt: null })
const CHANNELS: [name: string, agent: 'claude' | 'codex', send: (s: Setup, n: number) => Response | Promise<Response>][] = [
  ['mail', 'claude', (s, n) => sendEmail(s, mailOf(n))],
  ['Telegram message', 'codex', (s, n) => postUpdate(s, privateMessage(an, { text: `/new Draft summary ${n}` }, 300 + n))],
]
for (const [name, agent, send] of CHANNELS) test(`a ${name} goes to the default program on the default computer, and to the account set for Mail and Telegram once there is one, and keeps why`, async t => {
  const s = await setup(t)
  const accountId = await signedIn(s)
  await linkTelegram(s, accountId)
  const marks = { claude: 'c'.repeat(64), codex: 'e'.repeat(64), other: 'd'.repeat(64) }
  const computer = async (claude: string) => {
    const { machineId, token } = await runner(s, accountId)
    const agents = [CLAUDE, { id: 'codex', name: 'Codex', version: '0.177.3' }]
    const claim = async () => {
      const res = await s.app.request('/api/runner/poll', { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ agents, running: [], version: LATEST_RUNNER_VERSION, accounts: [signedInTo('claude', claude), signedInTo('codex', marks.codex)] }) })
      return ((await res.json()) as { commands: { run?: { id: string } }[] }).commands.map(command => command.run?.id)
    }
    await claim()
    return { machineId, claim }
  }
  const [desk, laptop, studio] = [await computer(marks.claude), await computer(marks.claude), await computer(marks.other)]
  const settings = { agent, models: {}, machine: laptop.machineId }
  const sent = async (n: number, data: object) => {
    await s.records.mutate(accountId, 'browser', [{ mutationId: `set-${n}`, collection: 'settings', id: 'computer', op: 'put', data: { ...settings, ...data } }])
    const before = new Set((await s.records.list(accountId, 'agentRuns')).map(made => made.id))
    assert.equal((await send(s, n)).status < 300, true)
    while (await s.handle.processNext()) {}
    const [made, ...more] = (await s.records.list(accountId, 'agentRuns')).filter(({ id }) => !before.has(id))
    assert.ok(made && !more.length)
    return run(s, accountId, made.id)
  }
  const usual = await sent(1, {})
  assert.deepEqual([usual.agent, usual.choice], [agent, { kind: 'message', source: `${agent}/mark/${marks[agent]}`, label: 'm•••@e•••.com', reason: 'default_agent', computer: 'your_default' }])
  assert.deepEqual([await desk.claim(), await studio.claim(), await laptop.claim()], [[], [], [usual.id]])
  const source = `claude/mark/${marks.other}`
  const set = await sent(2, { routes: { chat: { agent: 'claude', source: `claude/mark/${marks.claude}`, model: null }, message: { agent: 'claude', source, model: 'opus' } } })
  assert.deepEqual([set.agent, set.requestedModel, set.choice], ['claude', 'opus', { kind: 'message', source, label: 'm•••@e•••.com', reason: 'your_setting', computer: 'same_source' }])
  assert.deepEqual([await desk.claim(), await studio.claim()], [[], [set.id]])
})

test('the worker loop picks up an accepted message without being asked', async t => {
  const s = await setup(t, { worker: true })
  const accountId = await signedIn(s)
  await sendEmail(s, NEW)
  for (let i = 0; i < 100 && (await issues(s, accountId)).length === 0; i++) await new Promise(resolve => setTimeout(resolve, 50))
  assert.equal((await issues(s, accountId)).length, 1)
})

test('Telegram: a run that edits the report and makes a deck sends the text, then the Word file, then the PowerPoint', async t => {
  const s = await setup(t)
  const accountId = await signedIn(s)
  await linkTelegram(s, accountId)
  const computer = await runner(s, accountId)
  await computer.claim()
  await postUpdate(s, privateMessage(an, { text: 'Làm báo cáo tháng 12' }, 601))
  await s.handle.processNext()
  await drain(s)
  const [first] = await computer.claim()
  assert.ok(first)
  await computer.finish(first, 'Báo cáo xong.', [{ path: 'report.md', content: '# Báo cáo tháng 12\n\nDoanh thu tăng.\n' }])
  await drain(s)
  await settleAgain(s, accountId, first.id)

  const resultMessage = await s.platform.db.query<{ telegram_message_id: string }>("select telegram_message_id from channels_outbound where work_item_id = 'ISS-1' order by telegram_message_id desc limit 1")
  await postUpdate(s, privateMessage(an, { text: 'Thêm chi phí và làm slide', reply_to_message: { message_id: Number(resultMessage.rows[0]?.telegram_message_id) } }, 602))
  await s.handle.processNext()
  await drain(s)
  const [second] = await computer.claim()
  assert.ok(second)
  s.telegramCalls.length = 0
  const deck = JSON.stringify({ slides: [{ layout: 'title', title: 'Tháng 12' }] })
  await computer.finish(second, 'Đã thêm và làm slide.', [{ path: 'report.md', content: '# Báo cáo tháng 12\n\nDoanh thu tăng.\n\nChi phí giảm.\n' }, { path: 'deck.json', content: deck }])
  await drain(s)
  await settleAgain(s, accountId, second.id)

  assert.deepEqual(s.telegramCalls.map(c => c.method), ['sendMessage', 'sendDocument', 'sendDocument'])
  assert.equal(s.telegramCalls[0]?.body['text'], 'Đã thêm và làm slide.\n\nAttached: Báo cáo tháng 12.docx, Tháng 12.pptx.')
  assert.match(s.telegramCalls[1]?.raw.toString('utf8') ?? '', /filename="[^"]*\.docx"/)
  assert.match(s.telegramCalls[2]?.raw.toString('utf8') ?? '', /filename="[^"]*\.pptx"/)
})

const PARTS = 'I would cut these three parts:\n\n1. The history\n2. The price list\n3. The annex'

async function makePrivate(s: Setup, accountId: AccountId) {
  const [item] = await s.records.list(accountId, 'issues')
  await s.records.mutate(accountId, 'browser', [{ mutationId: 'shut', op: 'patch', collection: 'issues', id: item?.id ?? '', data: { importedPrivate: true } }])
  s.runs.textAbove = async () => assert.fail('The text above the question was read.')
}

async function asksByEmail(s: Setup, accountId: AccountId, above: string, question: string, hidden = false) {
  const computer = await runner(s, accountId)
  await computer.claim()
  await sendEmail(s, NEW)
  await s.handle.processNext()
  const [spec] = await computer.claim()
  if (hidden) await makePrivate(s, accountId)
  await computer.ask(spec!, question, above)
  await drain(s)
  return s.platform.mail.sent.at(-1)?.text ?? ''
}

test('email: what Legan wrote above its question arrives with it, in full, once and without the marker', async t => {
  const s = await setup(t)
  const accountId = await signedIn(s)
  const long = `${PARTS}\n\n${'More about the parts. '.repeat(400).trim()}`
  const text = await asksByEmail(s, accountId, long, 'Is that fine?')
  assert.ok(text.includes(`:\n\n${long}\n\nIs that fine?\n\nReply to this message`), text.slice(0, 400))
  assert.equal(text.split('Is that fine?').length, 2)
  assert.doesNotMatch(text, /LEGAN_QUESTION/)
})

test('email: a question about a private issue arrives as the fixed words, and the text above it is not read', async t => {
  const s = await setup(t)
  const text = await asksByEmail(s, await signedIn(s), PARTS, 'Is that fine?', true)
  assert.match(text, /^Work on one of your issues needs you\. Open Legan to see it\./)
  assert.doesNotMatch(text, /The price list|Is that fine/)
})

async function asksOnTelegram(t: Parameters<typeof setup>[0], question: string, above?: string, hidden = false) {
  const s = await setup(t)
  const accountId = await signedIn(s)
  await linkTelegram(s, accountId)
  const computer = await runner(s, accountId)
  await computer.claim()
  await postUpdate(s, privateMessage(an, { text: 'Shorten the report' }, 651))
  await s.handle.processNext()
  await drain(s)
  const [spec] = await computer.claim()
  if (hidden) await makePrivate(s, accountId)
  s.telegramCalls.length = 0
  await computer.ask(spec!, question, above)
  await drain(s)
  return s.telegramCalls.filter(call => call.method === 'sendMessage').map(call => String(call.body['text']))
}

test('Telegram: what Legan wrote above its question arrives with it, once and without the marker', async t => {
  const texts = await asksOnTelegram(t, 'Is that fine?', PARTS)
  assert.equal(texts.length, 1)
  assert.ok(texts[0]?.includes(`:\n\n${PARTS}\n\nIs that fine?\n\nSend a message here`) || texts[0]?.includes(`:\n\n${PARTS}\n\nIs that fine?\n\nReply to this message`), texts[0])
  assert.doesNotMatch(texts[0] ?? '', /LEGAN_QUESTION/)
})

test('a question that Legan also wrote as its last sentence arrives once, on Telegram and by email', async t => {
  const above = `${PARTS}\n\n**Is that fine?**`
  const [onTelegram = ''] = await asksOnTelegram(t, 'Is that fine?', above)
  const s = await setup(t)
  for (const text of [onTelegram, await asksByEmail(s, await signedIn(s), above, 'Is that fine?')]) {
    assert.ok(text.includes(`:\n\n${PARTS}\n\nIs that fine?\n\n`), text)
    assert.equal(text.split('Is that fine?').length, 2)
  }
})

test('Telegram: a question about a private issue arrives as the fixed words, and the text above it is not read', async t => {
  assert.deepEqual(await asksOnTelegram(t, 'Is that fine?', PARTS, true), ['Work on one of your issues needs you. Open Legan to see it.'])
})

test('Telegram: a long text above a question is shortened to one message, and the question arrives whole', async t => {
  const question = `Is that fine${', or not'.repeat(100)}?`
  const texts = await asksOnTelegram(t, question, `The first words. ${'More about the parts. '.repeat(400)}The last words.`)
  assert.equal(texts.length, 1)
  const [text = ''] = texts
  assert.ok(text.length <= 4096 && text.length > 3900, String(text.length))
  assert.ok(text.includes(`The last words.\n\n${question}`))
  assert.match(text, /Legan wrote more above this question\. Open ISS-1 \(Shorten the report\) in Legan to read it\.\n\n…/)
  assert.doesNotMatch(text, /The first words/)
})

test('Telegram: a question that fills a message by itself still arrives whole', async t => {
  const question = `Is that fine${', or not'.repeat(600)}?`
  const texts = await asksOnTelegram(t, question, PARTS)
  assert.ok(texts.join(' ').replace(/\s+/g, ' ').includes(question))
  assert.doesNotMatch(texts.join(' '), /The price list/)
})

test('Telegram: a note says Legan wrote more when no text fits above the question', async t => {
  const question = `Is that fine${', or not'.repeat(500)}`.slice(0, 3_750) + '?'
  const texts = await asksOnTelegram(t, question, 'More about the parts. '.repeat(50))
  assert.equal(texts.length, 1)
  assert.ok(texts[0]?.includes(`Legan wrote more above this question. Open ISS-1 (Shorten the report) in Legan to read it.\n\n${question}`), texts[0]?.slice(0, 300))
  assert.doesNotMatch(texts[0] ?? '', /More about the parts/)
})

test('Telegram: a question that only just fits in one message is not split by a note about the text above it', async t => {
  const question = `Is that fine${', or not'.repeat(500)}`.slice(0, 3_949) + '?'
  const texts = await asksOnTelegram(t, question, PARTS)
  assert.equal(texts.length, 1)
  assert.ok(texts[0]?.includes(question))
  assert.doesNotMatch(texts[0] ?? '', /wrote more above|The price list/)
})
