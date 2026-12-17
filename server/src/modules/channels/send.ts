import type { Readable } from 'node:stream'
import { MAX_MAIL_ATTACHMENT_BYTES, type AccountId, type FileId, type Platform } from '../../platform/index.ts'
import type { FilesHandle } from '../files/index.ts'
import { sha256 } from './crypto.ts'
import type { Queue } from './queue.ts'
import type { Bots } from './bots.ts'
import { TELEGRAM_UPLOAD_LIMIT, TelegramError } from './telegram-api.ts'
import { chunks, replySubject, TELEGRAM_CAPTION_LIMIT } from './text.ts'

export type Thread = {
  accountId: AccountId
  workItemId: string
  channel: 'email' | 'telegram'
  chatId: number | null
  personMessageId: number | null
  emailTo: string | null
  emailSubject: string | null
  emailLastMessageId: string | null
  emailReferences: string[]
}

export type Outgoing = { text: string; files: Array<{ fileId: FileId; name: string }> }

type EmailPayload = { to: string; subject: string; text: string; messageId: string; inReplyTo: string | null; references: string[]; replyTo: string; files: Array<{ fileId: FileId; name: string }> }
type TelegramPart = { kind: 'text'; text: string } | { kind: 'file'; fileId: FileId; name: string; caption: string }

const MAIL_RAW_BUDGET = Math.floor((MAX_MAIL_ATTACHMENT_BYTES / 4) * 3) - 1024 * 1024
const MAX_REFERENCES = 20

export type SendResult = 'sent' | 'skipped' | 'unknown'

export type Sender = { send(key: string, thread: Thread, outgoing: Outgoing): Promise<SendResult> }

async function bytesOf(stream: Readable): Promise<Uint8Array> {
  const parts: Buffer[] = []
  for await (const part of stream) parts.push(part as Buffer)
  return Buffer.concat(parts)
}

const tooLarge = (names: string[]) => (names.length ? `\n\nToo large to attach here: ${names.join(', ')}. Open the work item in Legan to download ${names.length === 1 ? 'it' : 'them'}.` : '')

export function createSender(platform: Platform, stored: FilesHandle, queue: Queue, bots: Pick<Bots, 'own'>): Sender {
  const { db, clock, log } = platform
  const c = platform.config.channels

  async function intent<P>(key: string, thread: Thread, payload: P): Promise<{ status: 'new' | 'sending' | 'sent'; payload: P }> {
    const inserted = await db.query(
      `insert into channels_sends (key, account_id, work_item_id, channel, status, payload, created_at) values ($1, $2, $3, $4, 'sending', $5, $6) on conflict do nothing`,
      [key, thread.accountId, thread.workItemId, thread.channel, JSON.stringify(payload), clock.now()],
    )
    if (inserted.rowCount) return { status: 'new', payload }
    const { rows } = await db.query<{ status: 'sending' | 'sent'; payload: P }>('select status, payload from channels_sends where key = $1', [key])
    const row = rows[0]
    if (!row) throw new Error('A send intent vanished.')
    return row
  }

  const sent = (key: string) => db.query(`update channels_sends set status = 'sent', sent_at = $2 where key = $1`, [key, clock.now()])

  async function fitFiles(accountId: AccountId, files: Outgoing['files'], budget: number, single: boolean) {
    const fit: Outgoing['files'] = []
    const left: string[] = []
    let used = 0
    for (const file of files) {
      const meta = await stored.meta(accountId, file.fileId)
      if (!meta) continue
      if ((single && meta.size > budget) || (!single && used + meta.size > budget)) left.push(file.name)
      else {
        fit.push(file)
        used += meta.size
      }
    }
    return { fit, left }
  }

  async function sendEmail(key: string, thread: Thread, outgoing: Outgoing): Promise<SendResult> {
    if (!c.taskEmailFrom || !thread.emailTo) {
      log.warn('channels.email_reply_unconfigured', { workItemId: thread.workItemId })
      return 'skipped'
    }
    const { fit, left } = await fitFiles(thread.accountId, outgoing.files, MAIL_RAW_BUDGET, false)
    const references = [...thread.emailReferences].slice(-MAX_REFERENCES)
    const first: EmailPayload = {
      to: thread.emailTo,
      subject: replySubject(thread.emailSubject),
      text: outgoing.text + tooLarge(left),
      messageId: `<legan.${sha256(key).slice(0, 32)}@${c.taskEmailDomain}>`,
      inReplyTo: thread.emailLastMessageId,
      references,
      replyTo: await queue.replyAddress(thread.accountId, thread.workItemId),
      files: fit,
    }
    const { status, payload } = await intent(key, thread, first)
    if (status === 'sent') return 'sent'
    const attachments = []
    for (const file of payload.files) {
      const opened = await stored.open(thread.accountId, file.fileId)
      if (opened) attachments.push({ filename: file.name, content: await bytesOf(opened.stream), contentType: opened.meta.contentType })
    }
    await platform.mail.send({
      to: payload.to,
      from: c.taskEmailFrom,
      subject: payload.subject,
      text: payload.text,
      replyTo: payload.replyTo,
      headers: {
        'Message-ID': payload.messageId,
        ...(payload.inReplyTo ? { 'In-Reply-To': payload.inReplyTo } : {}),
        ...(payload.references.length ? { References: payload.references.join(' ') } : {}),
      },
      attachments,
      idempotencyKey: key,
    })
    await queue.recordSent(thread.accountId, { channel: 'email', workItemId: thread.workItemId, emailMessageId: payload.messageId })
    await db.query(
      `update channels_threads set email_references = case when email_references @> $3::jsonb then email_references else email_references || $3::jsonb end
       where account_id = $1 and work_item_id = $2`,
      [thread.accountId, thread.workItemId, JSON.stringify([payload.messageId])],
    )
    await sent(key)
    log.info('channels.email_sent', { workItemId: thread.workItemId, files: payload.files.length })
    return 'sent'
  }

  async function sendTelegram(key: string, thread: Thread, outgoing: Outgoing): Promise<SendResult> {
    const bot = await bots.own(thread.accountId)
    if (!bot || thread.chatId === null || bot.chatId !== thread.chatId) {
      log.warn('channels.telegram_reply_unconfigured', { workItemId: thread.workItemId })
      return 'skipped'
    }
    const telegram = bot.api
    const chatId = thread.chatId
    const { fit, left } = await fitFiles(thread.accountId, outgoing.files, TELEGRAM_UPLOAD_LIMIT, true)
    const parts: TelegramPart[] = [
      ...chunks(outgoing.text + tooLarge(left)).map(text => ({ kind: 'text' as const, text })),
      ...fit.map(file => ({ kind: 'file' as const, fileId: file.fileId, name: file.name, caption: file.name.slice(0, TELEGRAM_CAPTION_LIMIT) })),
    ]
    let result: SendResult = 'sent'
    for (const [index, part] of parts.entries()) {
      const partKey = `${key}:${index}`
      const { status } = await intent(partKey, thread, part)
      if (status === 'sent') continue
      if (status === 'sending') {
        log.warn('channels.telegram_send_unknown', { workItemId: thread.workItemId, part: index })
        result = 'unknown'
        continue
      }
      try {
        let messageId: number
        if (part.kind === 'text') messageId = await telegram.sendMessage(chatId, part.text, thread.personMessageId)
        else {
          const opened = await stored.open(thread.accountId, part.fileId)
          if (!opened) {
            await sent(partKey)
            continue
          }
          messageId = await telegram.sendDocument(chatId, { name: part.name, bytes: await bytesOf(opened.stream) }, part.caption, thread.personMessageId)
        }
        await queue.recordSent(thread.accountId, { channel: 'telegram', workItemId: thread.workItemId, botId: bot.botId, chatId, telegramMessageId: messageId })
        await sent(partKey)
      } catch (error) {
        if (!(error instanceof TelegramError) || !error.definite) {
          log.warn('channels.telegram_send_unknown', { workItemId: thread.workItemId, part: index, error: error instanceof Error ? error.message : String(error) })
          result = 'unknown'
          continue
        }
        await db.query('delete from channels_sends where key = $1', [partKey])
        if (error.status === null || error.status === 429) throw error
        log.warn('channels.telegram_send_refused', { workItemId: thread.workItemId, part: index, status: error.status })
        return 'skipped'
      }
    }
    log.info('channels.telegram_sent', { workItemId: thread.workItemId, parts: parts.length })
    return result
  }

  return {
    send: (key, thread, outgoing) => (thread.channel === 'email' ? sendEmail(key, thread, outgoing) : sendTelegram(key, thread, outgoing)),
  }
}
