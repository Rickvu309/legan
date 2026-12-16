import type { Readable } from 'node:stream'
import { z } from 'zod'
import { HttpError, type AccountId, type InboundId, type Module } from '../../platform/index.ts'
import { identity } from '../identity/index.ts'
import { createAccounts, type ChannelState, type EmailSender } from './accounts.ts'
import { sameSecret } from './crypto.ts'
import { checkSignature, MAX_SIGNED_BYTES } from './email.ts'
import { createQueue, type InboundClaim, type InboundMessage, type SentMessage } from './queue.ts'
import { receiveEmail } from './receive-email.ts'
import { receiveTelegram } from './receive-telegram.ts'
import { INBOUND_NOTIFY } from './store.ts'
import { botId, MAX_UPDATE_BYTES, parseUpdate } from './telegram.ts'

export type { ChannelState, EmailSender, InboundClaim, InboundMessage, SentMessage }
export type { EmailPayload } from './receive-email.ts'
export type { TelegramPayload } from './receive-telegram.ts'
export type { Classified, TelegramFile } from './telegram.ts'
export type { ParsedAttachment, ParsedEmail } from './email.ts'

export type ChannelsHandle = {
  inboundNotifyChannel: string
  claimNextInbound(): Promise<InboundClaim | null>
  finishInbound(claim: InboundClaim, workItemId: string): Promise<boolean>
  openRawEmail(accountId: AccountId, inboundId: InboundId): Promise<Readable>
  replyAddress(accountId: AccountId, workItemId: string): Promise<string>
  recordSent(accountId: AccountId, sent: SentMessage): Promise<void>
  state(accountId: AccountId): Promise<ChannelState>
  addSender(accountId: AccountId, address: string): Promise<EmailSender>
  removeSender(accountId: AccountId, address: string): Promise<boolean>
  createTelegramLink(accountId: AccountId): Promise<{ url: string; expiresAt: string }>
  unlinkTelegram(accountId: AccountId): Promise<boolean>
}

const senderBody = z.object({ address: z.string().max(320) })

const NOT_FOUND = () => new HttpError(404, 'not_found', 'Nothing is here.')

async function readCapped(request: Request, max: number): Promise<Uint8Array | null> {
  const declared = Number(request.headers.get('content-length') ?? '0')
  if (declared > max) return null
  if (!request.body) return new Uint8Array()
  const chunks: Uint8Array[] = []
  let size = 0
  for await (const chunk of request.body as unknown as AsyncIterable<Uint8Array>) {
    size += chunk.byteLength
    if (size > max) return null
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

export const channels: Module<ChannelsHandle> = {
  name: 'channels',
  migrations: new URL('./migrations/', import.meta.url),
  start(platform, use) {
    const signedIn = use(identity)
    const accounts = createAccounts(platform, signedIn)
    const queue = createQueue(platform)
    const c = platform.config.channels

    return {
      inboundNotifyChannel: INBOUND_NOTIFY,
      ...queue,
      ...accounts,
      routes(app) {
        app.post('/channels/email/inbound', async ctx => {
          const secret = c.emailSecret
          if (!secret) throw NOT_FOUND()
          const body = await readCapped(ctx.req.raw, MAX_SIGNED_BYTES)
          if (!body) throw new HttpError(413, 'too_large', 'The message is larger than Legan accepts.')
          const check = checkSignature(secret.reveal(), name => ctx.req.header(name), body, platform.clock.now().getTime())
          if (!check.ok) {
            ctx.get('log').warn('channels.email_refused', { reason: check.reason })
            throw new HttpError(401, 'signature_refused', 'The request is not signed by the Legan email Worker.')
          }
          const result = await receiveEmail(platform, signedIn, check.envelope, body)
          ctx.get('log').info('channels.email_received', { stored: result.stored, status: result.status, reason: result.reason })
          return ctx.json({ ok: true, duplicate: !result.stored, status: result.status, reason: result.reason }, result.stored ? 202 : 200)
        })

        app.post('/channels/telegram/webhook', async ctx => {
          const token = c.telegramBotToken
          const secret = c.telegramWebhookSecret
          if (!token || !secret || !c.telegramBotName) throw NOT_FOUND()
          if (!sameSecret(ctx.req.header('x-telegram-bot-api-secret-token'), secret.reveal())) {
            ctx.get('log').warn('channels.telegram_refused', {})
            throw new HttpError(401, 'secret_refused', 'The webhook secret does not match.')
          }
          const body = await readCapped(ctx.req.raw, MAX_UPDATE_BYTES)
          let json: unknown = null
          try {
            json = body ? JSON.parse(Buffer.from(body).toString('utf8')) : null
          } catch {
            json = null
          }
          const update = parseUpdate(json)
          if (!update) {
            ctx.get('log').warn('channels.telegram_unreadable', { bytes: body?.byteLength ?? null })
            return ctx.json({ ok: true })
          }
          const result = await receiveTelegram(platform, botId(token.reveal()), update)
          ctx.get('log').info('channels.telegram_received', { stored: result.stored, status: result.status, reason: result.reason })
          return ctx.json({ ok: true, duplicate: !result.stored, status: result.status, reason: result.reason })
        })

        app.get('/channels', async ctx => ctx.json(await accounts.state(await signedIn.requireAccount(ctx))))

        app.post('/channels/email/senders', async ctx => {
          const accountId = await signedIn.requireAccount(ctx)
          const { address } = senderBody.parse(await ctx.req.json())
          return ctx.json({ sender: await accounts.addSender(accountId, address) }, 201)
        })

        app.delete('/channels/email/senders/:address', async ctx => {
          const accountId = await signedIn.requireAccount(ctx)
          if (!(await accounts.removeSender(accountId, ctx.req.param('address')))) throw NOT_FOUND()
          return ctx.body(null, 204)
        })

        app.post('/channels/telegram/link', async ctx => {
          const accountId = await signedIn.requireAccount(ctx)
          return ctx.json(await accounts.createTelegramLink(accountId), 201)
        })

        app.delete('/channels/telegram/link', async ctx => {
          const accountId = await signedIn.requireAccount(ctx)
          if (!(await accounts.unlinkTelegram(accountId))) throw NOT_FOUND()
          return ctx.body(null, 204)
        })
      },
    }
  },
}
