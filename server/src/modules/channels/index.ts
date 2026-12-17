import type { Readable } from 'node:stream'
import { z } from 'zod'
import { HttpError, type AccountId, type InboundId, type Module, type Platform } from '../../platform/index.ts'
import { documents } from '../documents/index.ts'
import { files } from '../files/index.ts'
import { identity } from '../identity/index.ts'
import { runs, type RunSettled } from '../runs/index.ts'
import { workspace } from '../workspace/index.ts'
import { createAccounts, type ChannelState, type EmailSender } from './accounts.ts'
import { createBots, type TelegramBot, type TelegramState } from './bots.ts'
import { matchesHash } from './crypto.ts'
import { checkSignature, MAX_SIGNED_BYTES } from './email.ts'
import { createProcessor, NOTICE_TOPIC, type Notice } from './process.ts'
import { createQueue, type InboundClaim, type InboundMessage, type SentMessage } from './queue.ts'
import { receiveEmail } from './receive-email.ts'
import { createReplies } from './reply.ts'
import { createSender } from './send.ts'
import { receiveTelegram, SAY_TOPIC, type Say } from './receive-telegram.ts'
import { INBOUND_NOTIFY } from './store.ts'
import { TelegramError } from './telegram-api.ts'
import { MAX_UPDATE_BYTES, parseUpdate } from './telegram.ts'

export type { ChannelState, EmailSender, InboundClaim, InboundMessage, SentMessage, TelegramBot, TelegramState }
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
  connectTelegram(accountId: AccountId, token: string): Promise<TelegramBot>
  disconnectTelegram(accountId: AccountId): Promise<boolean>
  processNext(): Promise<boolean>
}

export const SETTLED_TOPIC = 'runs.settled.channels'
export const POLL_MS = 5000

const senderBody = z.object({ address: z.string().max(320) })
const botBody = z.object({ token: z.string().max(200) })

const SAY: Record<Say['what'], string> = {
  linked: 'Linked. Send a message here and Legan makes it a task. Reply to a Legan message to continue that task, or start with /new for a new one.',
  unlinked: 'This bot is not linked to Legan yet. If it is yours, open Settings in Legan and press the Start link there.',
  private: 'This bot is private. It only works for the person who connected it to Legan.',
  armed: 'Send your request in the next message and Legan starts a new task.',
}
const MAX_SAY_ATTEMPTS = 5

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
    const bots = createBots(platform)
    const accounts = createAccounts(platform, signedIn, bots)
    const queue = createQueue(platform)
    const records = use(workspace)
    const stored = use(files)
    const work = use(runs)
    const c = platform.config.channels
    const sender = createSender(platform, stored, queue, bots)
    const replies = createReplies({ platform, records, work, sender, docs: use(documents), stored })
    const settleLater = (accountId: AccountId, runId: string) => platform.db.tx(tx => platform.outbox.add(tx, SETTLED_TOPIC, `${runId}:late`, { runId, accountId }))
    const processClaim = createProcessor({ platform, records, stored, work, queue, bots, onSettledLate: settleLater })
    platform.outbox.on<RunSettled>(SETTLED_TOPIC, message => replies.settled(message.payload.accountId, message.payload.runId, message.attempt))
    platform.outbox.on<Notice>(NOTICE_TOPIC, message => replies.notice(message.payload))
    platform.outbox.on<Say>(SAY_TOPIC, async message => {
      const { accountId, botId, chatId, what } = message.payload
      const bot = await bots.own(accountId)
      if (!bot || bot.botId !== botId) return
      try {
        await bot.api.sendMessage(chatId, SAY[what], null)
      } catch (error) {
        const final = error instanceof TelegramError && error.definite && error.status !== null && error.status !== 429
        if (final || message.attempt >= MAX_SAY_ATTEMPTS) {
          platform.log.warn('channels.telegram_say_dropped', { botId, what, status: error instanceof TelegramError ? error.status : null })
          return
        }
        throw error
      }
    })

    const processNext = async (): Promise<boolean> => {
      const claim = await queue.claimNextInbound()
      if (!claim) return false
      try {
        await processClaim(claim)
      } catch (error) {
        platform.log.warn('channels.process_failed', { inboundId: claim.id, attempt: claim.attempt, accountId: claim.accountId, error: error instanceof Error ? error.message : String(error) })
      }
      return true
    }
    if (c.worker) startWorker(platform, processNext)

    return {
      inboundNotifyChannel: INBOUND_NOTIFY,
      processNext,
      ...queue,
      ...accounts,
      connectTelegram: bots.connect,
      disconnectTelegram: bots.disconnect,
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

        app.post('/channels/telegram/hook/:hookId', async ctx => {
          const hook = await bots.byHook(ctx.req.param('hookId'))
          if (!hook) throw NOT_FOUND()
          if (!matchesHash(ctx.req.header('x-telegram-bot-api-secret-token'), hook.secretHash)) {
            ctx.get('log').warn('channels.telegram_refused', { botId: hook.botId })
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
            ctx.get('log').warn('channels.telegram_unreadable', { botId: hook.botId, bytes: body?.byteLength ?? null })
            return ctx.json({ ok: true })
          }
          const result = await receiveTelegram(platform, hook, update)
          ctx.get('log').info('channels.telegram_received', { botId: hook.botId, stored: result.stored, status: result.status, reason: result.reason })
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

        app.post('/channels/telegram/bot', async ctx => {
          const accountId = await signedIn.requireAccount(ctx)
          const { token } = botBody.parse(await ctx.req.json())
          return ctx.json({ bot: await bots.connect(accountId, token) }, 201)
        })

        app.delete('/channels/telegram/bot', async ctx => {
          const accountId = await signedIn.requireAccount(ctx)
          if (!(await bots.disconnect(accountId))) throw NOT_FOUND()
          return ctx.body(null, 204)
        })
      },
    }
  },
}

function startWorker(platform: Platform, processNext: () => Promise<boolean>) {
  let running = false
  let again = false
  let listening = false
  const tick = async (): Promise<void> => {
    if (platform.shutdown.aborted) return
    if (running) {
      again = true
      return
    }
    running = true
    try {
      if (!listening) {
        listening = true
        const stop = await platform.db.listen(INBOUND_NOTIFY, () => void tick())
        platform.shutdown.addEventListener('abort', () => void stop(), { once: true })
      }
      do {
        again = false
        while (!platform.shutdown.aborted && (await processNext())) {}
      } while (again && !platform.shutdown.aborted)
    } catch (error) {
      listening = false
      platform.log.warn('channels.worker_failed', { error: error instanceof Error ? error.message : String(error) })
    } finally {
      running = false
    }
  }
  platform.every(POLL_MS, () => void tick())
  setImmediate(() => void tick())
}
