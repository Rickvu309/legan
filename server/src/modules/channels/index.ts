import type { Readable } from 'node:stream'
import { z } from 'zod'
import { HttpError, type AccountId, type InboundId, type Module, type Platform } from '../../platform/index.ts'
import { documents } from '../documents/index.ts'
import { files } from '../files/index.ts'
import { identity } from '../identity/index.ts'
import { runs, type RunSettled } from '../runs/index.ts'
import { workspace } from '../workspace/index.ts'
import { createAccounts, type ChannelState, type EmailSender } from './accounts.ts'
import { startChannels, type Registry } from './channel.ts'
import { openRawEmail } from './email/adapter.ts'
import { createHeld } from './email/held.ts'
import { answerStrangers } from './email/stranger.ts'
import { createLinks } from './links.ts'
import { createProcessor, newestInChat, NOTICE_TOPIC, type Notice } from './process.ts'
import { createQueue, type InboundClaim, type SentMessage } from './queue.ts'
import { CHANNELS } from './registry.ts'
import { createReplies, type RunWaiting } from './reply.ts'
import { startDeleting } from './retention.ts'
import { createSendKit, createSender } from './send.ts'
import { INBOUND_NOTIFY, SETTLED_TOPIC, WAITING_TOPIC } from './store.ts'
import { createBots, type TelegramBot, type TelegramState } from './telegram/bots.ts'
import { SAY_TOPIC, type Say } from './telegram/receive.ts'
import { TelegramError } from './telegram/telegram-api.ts'

export type { ChannelState, EmailSender, InboundClaim, SentMessage, TelegramBot, TelegramState }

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

const POLL_MS = 5000

const senderBody = z.object({ address: z.string().max(320) })
const botBody = z.object({ token: z.string().max(200) })

const SAY: Record<Say['what'], string> = {
  linked: 'Linked. Send a message here and Legan makes it a new task. While Legan works on a task or waits for your answer, your next messages add to it. To add to an earlier task, reply to a Legan message about it. To start a new task at any time, begin with /new.',
  unlinked: 'This bot is not linked to Legan yet. If it is yours, open Settings in Legan and press the Start link there.',
  private: 'This bot is private. It only works for the person who connected it to Legan.',
  armed: 'Send your request in the next message and Legan starts a new task.',
}
const MAX_SAY_ATTEMPTS = 5

const NOT_FOUND = () => new HttpError(404, 'not_found', 'Nothing is here.')

export const channelsWith = (registry: Registry): Module<ChannelsHandle> => ({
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
    const kit = createSendKit(platform, stored, queue)
    const kinds = startChannels(registry, { platform, lookup: signedIn, bots, stored, records, kit, newestInChat: newestInChat(platform.db, records, work) })
    const sender = createSender(kinds)
    const replies = createReplies({ platform, records, work, sender, channels: kinds, docs: use(documents), stored, links: createLinks(platform.config.taskOrigin, signedIn) })
    const settleLater = (accountId: AccountId, runId: string) => platform.db.tx(tx => platform.outbox.add(tx, SETTLED_TOPIC, `${runId}:late`, { runId, accountId }))
    const processClaim = createProcessor({ platform, records, stored, work, queue, channels: kinds, onSettledLate: settleLater })
    platform.outbox.on<RunSettled>(SETTLED_TOPIC, message => replies.settled(message.payload.accountId, message.payload.runId, message.attempt))
    platform.outbox.on<Notice>(NOTICE_TOPIC, message => replies.notice(message.payload))
    answerStrangers(platform)
    const held = createHeld(platform, accounts.addSender)
    platform.outbox.on<RunWaiting>(WAITING_TOPIC, message => replies.waiting(message.payload))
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
    if (c.worker) {
      startWorker(platform, processNext)
      startDeleting(platform)
    }

    return {
      inboundNotifyChannel: INBOUND_NOTIFY,
      processNext,
      ...queue,
      openRawEmail: (accountId, inboundId) => openRawEmail(platform, 'email', accountId, inboundId),
      ...accounts,
      connectTelegram: bots.connect,
      disconnectTelegram: bots.disconnect,
      routes(app) {
        for (const [, channel] of kinds.all()) channel.adapter.routes(app)

        app.get('/channels', async ctx => ctx.json(await accounts.state(await signedIn.requireAccount(ctx))))

        app.post('/channels/email/senders', async ctx => {
          const accountId = await signedIn.requireAccount(ctx)
          const { address } = senderBody.parse(await ctx.req.json())
          return ctx.json({ sender: await accounts.addSender(accountId, address) }, 201)
        })

        app.get('/channels/email/held', async ctx => ctx.json({ held: await held.list(await signedIn.requireAccount(ctx)) }))

        app.post('/channels/email/held/:id/allow', async ctx => {
          const accountId = await signedIn.requireAccount(ctx)
          const allowed = await held.allow(accountId, ctx.req.param('id'))
          if (!allowed) throw NOT_FOUND()
          return ctx.json({ sender: allowed }, 201)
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
})

export const channels: Module<ChannelsHandle> = channelsWith(CHANNELS)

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
