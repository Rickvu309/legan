import type { Readable } from 'node:stream'
import { HttpError, MailError, MAX_MAIL_ATTACHMENT_BYTES, whole, takesUpTo, type AccountId, type InboundId, type Platform } from '../../../platform/index.ts'
import { defineChannel, NEW_REQUEST, NO_THREAD, type Attachment, type ChannelDeps, type Claim, type Descriptor, type Heard, type Outgoing } from '../channel.ts'
import { sha256 } from '../crypto.ts'
import type { Shown } from '../shortReply.ts'
import { replySubject, retryLine, titleFrom } from '../text.ts'
import { checkSignature, MAX_SIGNED_BYTES, normalizeAddress, NOTICE_MAILBOX, questionAddress, withoutQuestionPart } from './email.ts'
import { answerLength } from './answer.ts'
import { deliverMail } from './deliver.ts'
import { emailRef } from '../refs.ts'
import { emailHeard } from './heard.ts'
import { readFiles, withoutQuote } from './large.ts'
import { issueOfOwnMail } from './ownMail.ts'
import { receiveEmail, type EmailPayload } from './receive.ts'
import { ownWords, quotesLegan, saysSomething, withoutForwardLine } from './words.ts'

export const EMAIL: Descriptor = { label: 'Email', noun: 'an email', via: 'by email', fromAddress: true }

export type EmailAddress = { to: string | null; subject: string | null; lastMessageId: string | null; references: string[] }

type EmailOut = { to: string; retry?: string; subject: string; text: string; messageId: string; inReplyTo: string | null; references: string[]; replyTo: string; files: Outgoing['files']; headers?: Record<string, string>; closed?: true; titled?: readonly string[]; reviseUntil?: number }

const REVISION_MS = 12 * 60 * 60_000

function writeAgain(): never {
  throw Object.assign(new Error('The documents named in this mail have changed. The mail is written again.'), { notDueMs: 1000 })
}

export const MAIL_RAW_BUDGET = Math.floor((MAX_MAIL_ATTACHMENT_BYTES / 4) * 3) - 1024 * 1024
const MAX_REFERENCES = 20

export async function openRawEmail(platform: Platform, channel: string, accountId: AccountId, inboundId: InboundId): Promise<Readable> {
  const { rows } = await platform.db.query<{ raw_file_key: string }>(
    'select raw_file_key from channels_inbound where id = $1 and account_id = $2 and channel = $3 and raw_file_key is not null',
    [inboundId, accountId, channel],
  )
  const key = rows[0]?.raw_file_key
  if (!key) throw new HttpError(404, 'not_found', 'Nothing is here.')
  return platform.files.open(key)
}

const cardFiles = (files: Outgoing['files']) => files.map(({ fileId, name }) => fileId ? { fileId, name } : name)

const mailCard = (address: Pick<EmailAddress, 'to' | 'subject' | 'lastMessageId'>, files: Outgoing['files']): Heard => ({
  kind: 'card',
  subkind: 'mail',
  content: { subject: replySubject(address.subject), to: address.to, files: cardFiles(files) },
  refs: [],
  repliesTo: address.lastMessageId ? [emailRef(address.lastMessageId)] : [],
})

export const email = defineChannel<EmailPayload, EmailAddress>({
  descriptor: EMAIL,
  adapter({ id, platform, lookup, kit, stored, conversation }: ChannelDeps) {
    const c = platform.config.channels
    const { db, log, clock } = platform

    async function answersLegan(claim: Claim<EmailPayload>): Promise<boolean> {
      if (claim.kind !== 'reply' || !claim.payload.parsed) return false
      const { inReplyTo, text } = claim.payload.parsed
      const { rowCount } = await db.query('select 1 from channels_outbound where account_id = $1 and channel = $2 and email_message_id = any($3) limit 1', [claim.accountId, id, inReplyTo])
      return rowCount > 0 || quotesLegan(text, c.taskEmailDomain)
    }

    const isConnected = async (accountId: AccountId, address: string): Promise<boolean> =>
      (await db.query('select 1 from channels_email_senders where account_id = $1 and address = $2 and verified_at is not null', [accountId, address])).rowCount > 0

    return {
      confirmsEveryMessage: false,
      chats: false,
      repliesByMessage: true,
      chatAddress: async () => null,
      typing: async () => {},
      showChoice: async () => {},

      async noticeAddress(accountId) {
        const own = normalizeAddress((await lookup.account(accountId))?.email ?? '')
        const { rows } = await db.query<{ address: string }>(
          'select address from channels_email_senders where account_id = $1 and verified_at is not null order by (address = $2) is true desc, created_at, address limit 1',
          [accountId, own],
        )
        return rows[0] ? { to: rows[0].address, subject: null, lastMessageId: null, references: [] } : null
      },
      repeats: 'always',
      followsItem: columns => columns.emailTo !== null,

      heard: emailHeard,

      said: (address, outgoing) => mailCard(address, outgoing.files),

      saidBefore(payloads) {
        const mail = payloads[0] as Partial<EmailOut> | undefined
        if (!mail?.messageId || !mail.text) return null
        return {
          kind: 'card',
          subkind: 'mail',
          content: { subject: mail.subject ?? null, to: mail.to ?? null, files: cardFiles(mail.files ?? []) },
          refs: [emailRef(mail.messageId)],
          repliesTo: mail.inReplyTo ? [emailRef(mail.inReplyTo)] : [],
        }
      },

      async read(claim) {
        const parsed = claim.payload.parsed
        const raw = withoutQuestionPart(parsed?.text ?? '', c.taskEmailDomain)
        const from = parsed?.from?.address ?? ''
        const name = parsed?.from?.name || null
        const asSent = (await answersLegan(claim)) ? await withoutQuote(raw, error => log.warn('channels.reply_not_split', { inboundId: claim.id, error: error instanceof Error ? error.message : String(error) })) : raw.trim()
        const notes: string[] = []
        const attachments: Array<Attachment & Shown> = []
        if (parsed?.attachments.length) {
          const bytes = await kit.bytesOf(await openRawEmail(platform, id, claim.accountId, claim.id))
          const { files, total } = await readFiles(bytes)
          for (const [index, { filename, body, isShown }] of files.entries()) attachments.push({ name: whole(filename ?? '') || `attachment-${index + 1}`, body, key: `channels:${claim.id}:${index}`, ...(isShown && { isShown }) })
          if (total > files.length) notes.push(`Only the first ${files.length} attachments were kept.`)
        }
        return {
          notes,
          message: {
            channel: id,
            from,
            name,
            text: withoutForwardLine(asSent),
            asSent,
            subject: parsed?.subject ?? null,
            origin: 'outside',
            at: claim.receivedAt,
            attachments,
            bare: !saysSomething({ text: raw, subject: parsed?.subject ?? '', name, files: attachments.map(a => a.name) }),
            thread: {
              to: from,
              subject: parsed?.subject ?? null,
              lastMessageId: parsed?.messageId ?? null,
              references: [...(parsed?.references ?? []), ...(parsed?.messageId ? [parsed.messageId] : [])],
            },
          },
        }
      },

      async answers({ accountId, inboundId, keys, text }) {
        const { rows } = await db.query<{ payload: EmailPayload; question: Partial<EmailOut> }>(
          `select i.payload, s.payload as question from channels_inbound i join channels_sends s
             on s.account_id = i.account_id and s.channel = i.channel and s.key = any($4) and s.status = 'sent' and lower(s.payload->>'replyTo') = lower(i.payload#>>'{envelope,to}')
           where i.id = $1 and i.account_id = $2 and i.channel = $3 and i.raw_file_key is not null and i.text_deleted_at is null and s.text_deleted_at is null`,
          [inboundId, accountId, id, keys],
        )
        const { payload, question } = rows[0] ?? {}
        const from = payload?.parsed?.from?.address
        if (!payload?.parsed || !from || !question?.text || from !== normalizeAddress(question.to ?? '') || !(await isConnected(accountId, from))) return 0
        const bytes = await openRawEmail(platform, id, accountId, inboundId as InboundId).then(kit.bytesOf).catch(() => null)
        return bytes === null ? 0 : answerLength(payload.parsed, bytes, text, { subject: question.subject ?? '', text: question.text }, c.taskEmailDomain)
      },

      async continues(claim, _message, tx) {
        const { parsed } = claim.payload
        return claim.kind === 'new' && parsed ? { continues: await issueOfOwnMail(tx ?? db, claim.accountId, parsed, clock.now()), instead: null } : NEW_REQUEST
      },

      columns: a => ({ ...NO_THREAD, emailTo: a.to, emailSubject: a.subject, emailLastMessageId: a.lastMessageId, emailReferences: a.references }),
      address: row => ({ to: row.emailTo, subject: row.emailSubject, lastMessageId: row.emailLastMessageId, references: row.emailReferences }),

      about: payload => titleFrom(payload.parsed?.subject ?? null, withoutForwardLine(payload.parsed?.text ?? ''), '') || null,

      ownWords: ({ parsed }) => (parsed ? ownWords({ text: parsed.text, subject: parsed.subject, name: parsed.from?.name || null, files: parsed.attachments.map(a => a.filename ?? '') }).join('\n') : ''),

      told: ({ parsed }) => mailCard({ to: parsed?.from?.address ?? null, subject: parsed?.subject ?? null, lastMessageId: parsed?.messageId ?? null }, []),

      async tell({ accountId, payload, key }, text) {
        const parsed = payload.parsed
        if (!c.taskEmailFrom || !parsed?.from) {
          log.warn('channels.email_tell_unconfigured', { key })
          return
        }
        const refused = await deliverMail(platform, {
          to: parsed.from.address,
          from: c.taskEmailFrom,
          subject: replySubject(parsed.subject),
          text,
          headers: parsed.messageId ? { 'In-Reply-To': parsed.messageId, References: [...parsed.references, parsed.messageId].slice(-MAX_REFERENCES).join(' ') } : {},
          idempotencyKey: key,
        }, { key })
        if (refused) await conversation.holdBack(db, accountId, key, refused.definite ? 'refused' : 'lost_contact')
      },

      async send(key, thread, outgoing) {
        const to = thread.address.to
        const { notice } = outgoing
        if (!c.taskEmailFrom || !to) {
          log.warn('channels.email_reply_unconfigured', { workItemId: thread.workItemId })
          return 'skipped'
        }
        const replyTo = notice && !thread.workItemId ? `${NOTICE_MAILBOX}@${c.taskEmailDomain}` : await kit.replyAddress(thread.accountId, thread.workItemId)
        const { fit, left } = await kit.fitFiles(thread.accountId, outgoing.files, MAIL_RAW_BUDGET, false)
        const { accountId, workItemId } = thread
        const told = outgoing.askingAbout && workItemId && (await db.query<{ id: string }>(
          `select o.email_message_id as id from channels_inbound i join channels_outbound o on o.email_message_id = i.payload#>>'{parsed,inReplyTo,0}'
           where i.account_id = $1 and i.id = $2 and i.continues_item_id = $3 and i.sender = $4 and i.text_deleted_at is null
             and o.account_id = i.account_id and o.work_item_id = i.continues_item_id and o.channel = i.channel
             and i.payload#>'{parsed,inReplyTo}' = jsonb_build_array(o.email_message_id)`,
          [accountId, outgoing.askingAbout, workItemId, to],
        )).rows[0]
        const entry = told && await conversation.byRef(db, accountId, [emailRef(told.id)])
        const delivered = entry && told && (await db.query(
          "select 1 from channels_sends where key = $1 and account_id = $2 and payload->>'messageId' = $3 and payload->>'to' = $4 and status = 'sent' and text_deleted_at is null",
          [entry.key, accountId, told.id, to],
        )).rowCount
        const retry = delivered && entry && workItemId && await isConnected(accountId, to) && await conversation.retryLink(accountId, workItemId, entry.key)
        const first: EmailOut = {
          to,
          titled: outgoing.titled ?? [],
          subject: notice?.subject ?? replySubject(thread.address.subject),
          ...(retry && { retry }),
          text: kit.textWith(outgoing, fit) + kit.tooLarge(left) + (notice ? `\n\n${notice.stop.label}: ${notice.stop.url}` : ''),
          messageId: `<legan.${sha256(key).slice(0, 32)}@${c.taskEmailDomain}>`,
          inReplyTo: thread.address.lastMessageId,
          references: [...thread.address.references].slice(-MAX_REFERENCES),
          replyTo: outgoing.asks ? questionAddress(replyTo) : replyTo,
          files: fit,
          ...(outgoing.closed && { closed: true }),
          ...(notice && { headers: { 'Auto-Submitted': 'auto-generated', 'List-Unsubscribe': `<${notice.stop.url}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' } }),
        }
        const begun = await kit.intent(key, key, thread, first)
        const checked = begun.payload.titled
        const readable = begun.status === 'sending' && !first.closed && checked && await conversation.areReadable(thread.accountId, checked)
        const revise = (before: EmailOut, createdAt: Date, refused: boolean): EmailOut | null => {
          if (JSON.stringify(before.titled) !== JSON.stringify(checked)) writeAgain()
          if (readable) return before
          const originalUrl = before.headers?.['List-Unsubscribe']?.slice(1, -1)
          const text = notice && originalUrl ? first.text.slice(0, -notice.stop.url.length) + originalUrl : first.text
          const subject = notice ? first.subject : before.subject
          const revised = { ...before, text, subject, titled: first.titled }
          if (refused || (text === before.text && subject === before.subject)) return revised
          const reviseUntil = createdAt.getTime() + REVISION_MS
          return clock.now().getTime() < reviseUntil ? { ...revised, reviseUntil } : null
        }
        const { status, payload } = begun.status === 'sending' ? await kit.again(thread.accountId, key, first, revise) : begun
        if (status === 'sent' || status === 'deleted' || status === 'unknown') return status
        if (notice && !(await isConnected(thread.accountId, payload.to))) {
          log.info('channels.email_notice_address_gone', { workItemId: thread.workItemId })
          return 'skipped'
        }
        const attachments = []
        for (const file of payload.files) {
          const opened = await stored.open(thread.accountId, file.fileId)
          if (opened) attachments.push({ filename: file.name, content: await kit.bytesOf(opened.stream), contentType: opened.meta.contentType })
        }
        if (!payload.closed && (await outgoing.isClosed?.())) {
          await kit.refused(key)
          return 'cut'
        }
        if (!payload.closed && !(await conversation.areReadable(thread.accountId, payload.titled ?? []))) {
          await kit.refused(key)
          writeAgain()
        }
        if (payload.reviseUntil !== undefined && clock.now().getTime() >= payload.reviseUntil) return 'unknown'
        const refused = await deliverMail(platform, {
          to: payload.to,
          from: c.taskEmailFrom,
          subject: payload.subject,
          text: payload.text + (payload.retry && await isConnected(accountId, payload.to) ? retryLine(payload.retry) : ''),
          replyTo: payload.replyTo,
          headers: {
            ...payload.headers,
            'Message-ID': payload.messageId,
            ...(payload.inReplyTo ? { 'In-Reply-To': payload.inReplyTo } : {}),
            ...(payload.references.length ? { References: payload.references.join(' ') } : {}),
          },
          attachments,
          idempotencyKey: payload.closed ? `${key}:closed` : key,
        }, { key, workItemId: thread.workItemId }).catch(async (error: unknown) => {
          if (error instanceof MailError && error.definite) await kit.refused(key)
          throw error
        })
        if (refused) {
          if (refused.definite) return (await kit.refused(key)) ? 'refused' : 'unknown'
          const sent = await db.query("select 1 from channels_sends where key = $1 and status = 'sent'", [key]).catch(() => null)
          return sent?.rowCount ? 'sent' : 'unknown'
        }
        await kit.recordSent(thread.accountId, { key, channel: id, workItemId: thread.workItemId, emailMessageId: payload.messageId })
        await db.query(
          `update channels_threads set email_references = case when email_references @> $3::jsonb then email_references else email_references || $3::jsonb end
           where account_id = $1 and work_item_id = $2`,
          [thread.accountId, thread.workItemId, JSON.stringify([payload.messageId])],
        )
        await kit.sent(key, payload)
        log.info('channels.email_sent', { workItemId: thread.workItemId, files: payload.files.length })
        return 'sent'
      },

      routes(app) {
        app.post(`/channels/${id}/inbound`, takesUpTo(MAX_SIGNED_BYTES, 'The message is larger than Legan accepts.'), async ctx => {
          const secret = c.emailSecret
          if (!secret) throw new HttpError(404, 'not_found', 'Nothing is here.')
          const body = new Uint8Array(await ctx.req.arrayBuffer())
          const check = checkSignature(secret.reveal(), name => ctx.req.header(name), body, platform.clock.now().getTime())
          if (!check.ok) {
            ctx.get('log').warn('channels.email_refused', { reason: check.reason })
            throw new HttpError(401, 'signature_refused', 'The request is not signed by the Legan email Worker.')
          }
          const result = await receiveEmail(platform, conversation, lookup, check.envelope, body)
          ctx.get('log').info('channels.email_received', { stored: result.stored, status: result.status, reason: result.reason })
          return ctx.json({ ok: true, duplicate: !result.stored, status: result.status, reason: result.reason }, result.stored ? 202 : 200)
        })
      },
    }
  },
})
