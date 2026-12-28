import assert from 'node:assert/strict'
import { test } from 'node:test'
import { an, onTelegram, settleAll } from './testing/chatting.ts'
import { fixture, postUpdate, privateMessage, runner, sendEmail, setup, signIn, type Setup } from './testing/support.ts'

const REPORT = '# Shop rules\n\nOpen at eight.\n'
const isWord = (bytes: Uint8Array | undefined) => Buffer.from(bytes ?? []).subarray(0, 2).toString() === 'PK'

async function onDuty(s: Setup) {
  const { accountId } = await signIn(s, 'an@khachhang.vn')
  const computer = await runner(s, accountId)
  await computer.claim()
  const claimed = async () => {
    const [run] = await computer.claim()
    assert.ok(run)
    return run
  }
  const settle = async () => {
    for (let round = 0; round < 8; round++) {
      await settleAll(s)
      s.platform.clock.advance(10 * 60_000)
    }
  }
  const settleAgain = async (runId: string) => {
    await s.platform.db.tx(tx => s.platform.outbox.add(tx, 'runs.settled.channels', `${runId}:again`, { runId, accountId }))
    await settle()
  }
  return { accountId, computer, claimed, settle, settleAgain }
}

test('by mail, a document that the work changed comes once, as a Word file, and its .md file does not go out beside it', async t => {
  const s = await setup(t)
  const { accountId, computer, claimed, settle, settleAgain } = await onDuty(s)
  await sendEmail(s, fixture('1-new-request.eml'))
  await settleAll(s)
  await computer.finish(await claimed(), 'Here it is.', [{ path: 'report.md', content: REPORT }])
  await settle()
  const to = await s.handle.replyAddress(accountId, 'ISS-1')
  await sendEmail(s, fixture('2-reply.eml').replace('task+w-7kq2xz9mpa@in.legan.app', to), { to })
  await settleAll(s)
  const run = await claimed()
  s.platform.mail.sent.length = 0
  await computer.finish(run, 'I changed report.md.', [{ path: 'report.md', content: REPORT.replace('eight', 'nine') }])
  await settle()
  await settleAgain(run.id)
  const files = s.platform.mail.sent.flatMap(({ attachments = [] }) => attachments)
  assert.deepEqual(files.map(({ filename }) => filename), ['Shop rules.docx'])
  assert.ok(isWord(files[0]?.content))
  assert.doesNotMatch(s.platform.mail.sent.map(({ text }) => text).join('\n'), /\.md\b/)
})

test('by Telegram, a document that came with the work and was changed comes once, as a Word file, and its .md file does not go out beside it', async t => {
  const s = await setup(t)
  const { accountId, computer, claimed, settle, settleAgain } = await onDuty(s)
  await onTelegram(s, accountId)
  await s.records.mutate<string>(accountId, 'browser', [{ mutationId: 'rules', collection: 'documents', id: 'doc-rules', op: 'put', data: { title: 'Shop rules', body: [{ type: 'p', id: 'b1', text: 'Open at eight.' }] } }])
  const { start } = s.runs
  t.mock.method(s.runs, 'start', (id: typeof accountId, input: Parameters<typeof start>[1]) => start(id, { ...input, sources: ['doc-rules'], chosen: ['doc-rules'] }))
  await postUpdate(s, privateMessage(an, { message_id: 3001, date: Math.floor(s.platform.clock.now().getTime() / 1000), text: 'Open at nine' }, 3001))
  await settleAll(s)
  const run = await claimed()
  s.telegramCalls.length = 0
  await computer.finish(run, 'I changed documents/Shop rules.md.', [{ path: 'documents/Shop rules.md', content: 'Open at nine.\n' }])
  await settle()
  await settleAgain(run.id)
  const sent = s.telegramCalls.filter(({ method }) => method === 'sendDocument').map(({ raw }) => /filename="([^"]+)"/.exec(raw.toString())?.[1])
  assert.deepEqual(sent, ['Shop rules.docx'])
  assert.doesNotMatch(s.telegramCalls.filter(({ method }) => method === 'sendMessage').map(({ body }) => String(body['text'])).join('\n'), /\.md\b/)
})
