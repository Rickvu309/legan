import assert from 'node:assert/strict'
import type { TestContext } from 'node:test'
import type { AccountId } from '../../../platform/index.ts'
import { documents, type DocumentsHandle } from '../../documents/index.ts'
import type { RunSpec } from '../../machines/index.ts'
import { an, onTelegram, settleAll, texts } from './chatting.ts'
import { postUpdate, privateMessage, runner, sendEmail, setup, signIn, type Runner, type Setup } from './support.ts'

export const REPORT = '# Báo cáo rà soát\n\nHợp đồng có ba điểm cần sửa.\n'
export const WORD = 'Báo cáo rà soát.docx'
export const PDF = 'Báo cáo rà soát.pdf'
export const DECK = JSON.stringify({ slides: [{ layout: 'title', title: 'Kế hoạch' }] })
export const mail = (text: string, { id = 'm1', subject = 'Lease', to = 'task@in.legan.app' } = {}) => [
  'Authentication-Results: mx.cloudflare.net; dkim=pass header.d=khachhang.vn; dmarc=pass header.from=khachhang.vn',
  'From: An Nguyen <an@khachhang.vn>', `To: ${to}`, `Subject: ${subject}`, `Message-ID: <${id}@mail.khachhang.vn>`,
  'MIME-Version: 1.0', 'Content-Type: text/plain; charset=UTF-8', '', text, '',
].join('\r\n')

const REPLY_TOKEN = 'a'.repeat(16)

export type Asked = { s: Setup; accountId: AccountId; computer: Runner; run: RunSpec; headers: Record<string, string> }

export async function byMail(t: TestContext, text: string, subject?: string): Promise<Asked> {
  const s = await setup(t)
  const { accountId, headers } = await signIn(s, 'an@khachhang.vn')
  s.platform.mail.sent.length = 0
  const computer = await runner(s, accountId)
  await computer.claim()
  await s.platform.db.query('insert into channels_reply_tokens (token, account_id, work_item_id, created_at) values ($1, $2, $3, $4)', [REPLY_TOKEN, accountId, 'ISS-1', s.platform.clock.now()])
  await sendEmail(s, Buffer.from(mail(text, subject === undefined ? {} : { subject })))
  await settleAll(s)
  const [run] = await computer.claim()
  assert.ok(run)
  return { s, accountId, computer, run, headers }
}

export async function finished({ s, computer, run }: Pick<Asked, 's' | 'computer' | 'run'>, files = [{ path: 'report.md', content: REPORT }]) {
  await computer.finish(run, 'Đã rà soát.', files)
  await passes(s)
}

export async function passes(s: Setup) {
  for (let i = 0; i < 3; i++) {
    await s.platform.outbox.drain()
    s.platform.clock.advance(10 * 60_000)
  }
}

export const mailed = (s: Setup) => s.platform.mail.sent.map(m => ({ text: m.text, files: (m.attachments ?? []).map(a => a.filename) }))
export const documentsSent = (s: Setup) => s.telegramCalls.filter(c => c.method === 'sendDocument').map(c => /filename="([^"]+)"/.exec(c.raw.toString('utf8'))?.[1])

type Ask = { format: string | undefined; until: number | undefined }

type Refusal = (format: string | undefined, tries: number) => Error | null | Promise<Error | null>

export function drawing(t: TestContext, refusal: Refusal = () => null, newest = false) {
  const asked: Ask[] = []
  const handles: DocumentsHandle[] = []
  const { start } = documents
  t.mock.method(documents, 'start', (...args: Parameters<typeof start>) => {
    const made = start(...args)
    handles.push(made)
    const { exportFor } = made
    made.exportFor = async (accountId, documentId, version, until, format) => {
      asked.push({ format, until })
      const error = await refusal(format, asked.filter(ask => ask.format === format).length)
      if (error) throw error
      return exportFor(accountId, documentId, newest ? null : version, until, format)
    }
    return made
  })
  return { asked, handles, pdfs: () => asked.filter(({ format }) => format === 'pdf').length }
}

export async function writesAgain({ s, accountId, computer }: Asked, id: string, text: string): Promise<RunSpec> {
  const to = await s.handle.replyAddress(accountId, 'ISS-1')
  s.platform.clock.advance(60_000)
  await sendEmail(s, Buffer.from(mail(text, { id, to, subject: 'Re: Lease' })), { to })
  await settleAll(s)
  const [run] = await computer.claim()
  assert.ok(run)
  s.platform.mail.sent.length = 0
  return run
}

export async function alsoSaid({ s, run }: Asked, messages: readonly string[], place = '{parsed,text}') {
  for (const [i, text] of messages.entries()) {
    await s.platform.db.query(
      `insert into channels_inbound overriding system value
       select (jsonb_populate_record(i, jsonb_build_object('id', i.id || $2::text, 'source_id', i.source_id || $2::text, 'seq', i.seq + 1000 + $2::int, 'payload', jsonb_set(i.payload, $4::text[], to_jsonb($3::text))))).*
       from channels_inbound i where run_id = $1 order by seq limit 1`,
      [run.id, String(i + 1), text, place],
    )
  }
}

async function byTelegram(t: TestContext, text: string): Promise<Asked> {
  const s = await setup(t)
  const { accountId, headers } = await signIn(s, 'an@khachhang.vn')
  await onTelegram(s, accountId)
  const computer = await runner(s, accountId)
  await computer.claim()
  return { s, accountId, computer, headers, run: await writesOnTelegram({ s, computer }, text) }
}

async function answersOnTelegram(asked: Asked, text: string): Promise<RunSpec> {
  const { rows } = await asked.s.platform.db.query<{ id: string }>("select max(telegram_message_id) as id from channels_outbound where work_item_id = 'ISS-1'")
  return writesOnTelegram(asked, text, { reply_to_message: { message_id: Number(rows[0]?.id) } })
}

const onTheSameIssue = (writes: (asked: Asked, text: string) => Promise<RunSpec>) => async (asked: Asked, text: string) => {
  const run = await writes(asked, text)
  assert.equal((await asked.s.runs.get(asked.accountId, run.id))?.issueId, 'ISS-1')
  return run
}

async function writesOnTelegram({ s, computer }: Pick<Asked, 's' | 'computer'>, text: string, fields: Record<string, unknown> = {}): Promise<RunSpec> {
  s.platform.clock.advance(60_000)
  await postUpdate(s, privateMessage(an, { text, ...fields }))
  await settleAll(s)
  const [run] = await computer.claim()
  assert.ok(run, texts(s).join('\n'))
  s.telegramCalls.length = 0
  return run
}

export const WAYS: ReadonlyArray<{ how: string; asks: (t: TestContext, text: string) => Promise<Asked>; again: (asked: Asked, text: string) => Promise<RunSpec>; sent: (s: Setup) => { text: string; files: (string | undefined)[] }[]; place: string }> = [
  { how: 'by mail', asks: byMail, again: onTheSameIssue((asked, text) => writesAgain(asked, `m${asked.s.platform.clock.now().getTime()}`, text)), sent: mailed, place: '{parsed,text}' },
  { how: 'on Telegram', asks: byTelegram, again: onTheSameIssue(answersOnTelegram), sent: s => texts(s).map((text, i) => ({ text, files: i ? [] : documentsSent(s) })), place: '{message,text}' },
]
