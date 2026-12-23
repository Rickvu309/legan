import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AccountId } from '../../platform/index.ts'
import { TEST_TASK_ORIGIN } from '../../platform/testing/index.ts'
import { DOCUMENT_WAIT_ATTEMPTS } from './reply.ts'
import { fixture, linkBot, postUpdate, privateMessage, runner, sendEmail, setup, signIn, type Setup, type TelegramUser } from './testing/support.ts'

const NEW = fixture('1-new-request.eml')
const REPORT = '# Báo cáo quý 4\n\nDoanh thu tăng.\n'
const an: TelegramUser = { id: 7000000001, username: 'an_vn' }
const ITEM = 'https://legan.test/an-legal/issue/ISS-1'

async function withWorkspace(s: Setup): Promise<AccountId> {
  const { accountId, headers } = await signIn(s, 'an@khachhang.vn')
  const made = await s.app.request('/api/auth/workspace', { method: 'POST', headers, body: JSON.stringify({ name: 'An Legal', slug: 'an-legal' }) })
  assert.equal(made.status, 201)
  s.platform.mail.sent.length = 0
  return accountId
}

async function drainAll(s: Setup) {
  for (let i = 0; i <= DOCUMENT_WAIT_ATTEMPTS; i++) {
    await s.platform.outbox.drain()
    s.platform.clock.advance(10 * 60_000)
  }
}

test('every Telegram receipt and result names the item and links to it, and the result names the file it attaches', async t => {
  const s = await setup(t)
  const accountId = await withWorkspace(s)
  await linkBot(s, accountId, an)
  await s.platform.outbox.drain()
  s.telegramCalls.length = 0
  const computer = await runner(s, accountId)
  await computer.claim()

  await postUpdate(s, privateMessage(an, { text: 'Làm báo cáo quý 4' }, 4001))
  await s.handle.processNext()
  await s.platform.outbox.drain()
  const [receipt] = s.telegramCalls
  assert.match(String(receipt?.body['text']), new RegExp(`ISS-1 \\(Làm báo cáo quý 4\\)[\\s\\S]*\\n\\nOpen ISS-1 in Legan: ${ITEM}$`))
  assert.deepEqual(receipt?.body['link_preview_options'], { is_disabled: true })

  const [spec] = await computer.claim()
  assert.ok(spec)
  s.telegramCalls.length = 0
  await computer.finish(spec, 'Wrote report.md.', [{ path: 'report.md', content: REPORT }])
  await drainAll(s)
  const [result, file] = s.telegramCalls
  const attached = /filename="([^"]+)"/.exec(file?.raw.toString('utf8') ?? '')?.[1] ?? ''
  assert.match(attached, /\.docx$/)
  assert.equal(result?.body['text'], `Wrote ${attached}.\n\nAttached: ${attached}.\n\nOpen ISS-1 in Legan: ${ITEM}`)
})

test('every email receipt and result names the item and links to it, and a question links to it too', async t => {
  const s = await setup(t)
  const accountId = await withWorkspace(s)
  await sendEmail(s, NEW)
  await s.handle.processNext()
  await s.platform.outbox.drain()
  const [waiting] = s.platform.mail.sent
  assert.match(waiting?.text ?? '', /^Legan saved your request as work item ISS-1 \(/)
  assert.ok(waiting?.text.endsWith(`\n\nOpen ISS-1 in Legan: ${ITEM}`))

  const computer = await runner(s, accountId)
  const [spec] = await computer.claim()
  assert.ok(spec)
  await computer.ask(spec, 'Cho năm nào?')
  await s.platform.outbox.drain()
  assert.ok(s.platform.mail.sent.at(-1)?.text.endsWith(`\n\nOpen ISS-1 in Legan: ${ITEM}`))
})

test('with a task address set, email and Telegram link to it while the bot still reports to the site', async t => {
  const s = await setup(t, { taskOrigin: TEST_TASK_ORIGIN })
  const accountId = await withWorkspace(s)
  await linkBot(s, accountId, an)
  await s.platform.outbox.drain()
  const hook = s.telegramCalls.find(call => call.method === 'setWebhook')?.body['url']
  assert.ok(String(hook).startsWith('https://legan.test/api/channels/telegram/hook/'), String(hook))
  s.telegramCalls.length = 0
  s.platform.mail.sent.length = 0

  await postUpdate(s, privateMessage(an, { text: 'Làm báo cáo quý 4' }, 4001))
  await s.handle.processNext()
  await sendEmail(s, NEW)
  await s.handle.processNext()
  await sendEmail(s, NEW.replace('<CAF1a2b3c4d5@', '<m1@').replace('<an@khachhang.vn>', '<ban@khachhang.vn>'))
  await s.platform.outbox.drain()
  const written = [...s.telegramCalls.map(call => String(call.body['text'])), ...s.platform.mail.sent.map(message => message.text)]
  const links = written.flatMap(text => text.match(/https:\/\/\S+/g) ?? [])
  assert.deepEqual(links.map(link => new URL(link).origin), links.map(() => TEST_TASK_ORIGIN))
  assert.ok(links.includes(`${TEST_TASK_ORIGIN}/app/settings/connections/email`), 'the answer to a stranger')
  assert.ok(links.some(link => link.startsWith(`${TEST_TASK_ORIGIN}/an-legal/`)) && links.length >= 3, links.join(' '))
})
