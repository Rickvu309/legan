import type { Readable } from 'node:stream'
import { z } from 'zod'
import { DatabaseTimeout, HttpError, whole, type AccountId, type InboundId, type Module, type Platform } from '../../platform/index.ts'
import { bot } from '../bot/index.ts'
import { documents, READ_BACK_FILES } from '../documents/index.ts'
import { files } from '../files/index.ts'
import { identity } from '../identity/index.ts'
import { machines } from '../machines/index.ts'
import { runs, type RunSettled, type RunView } from '../runs/index.ts'
import { workspace } from '../workspace/index.ts'
import { createAccounts, type ChannelState, type EmailSender } from './accounts.ts'
import { messageBody, receiveApp } from './app/receive.ts'
import { startChannels, type Registry } from './channel.ts'
import { openRawEmail } from './email/adapter.ts'
import { createHeld } from './email/held.ts'
import { answerStrangers } from './email/stranger.ts'
import { joinConversation } from './chat.ts'
import { createCopy } from './copy.ts'
import { eraseRules } from './erase.ts'
import { dropRest } from './firstCut.ts'
import { goneKey, keyOfNotice, replyKey, waitingKey } from './keys.ts'
import { askAboutQuiet } from './late.ts'
import { createLinks } from './links.ts'
import { createProcessor, newestInChat, NOTICE_TOPIC, type Notice } from './process.ts'
import { createQueue, type InboundClaim, type SentMessage } from './queue.ts'
import { CHANNELS } from './registry.ts'
import { createReplies, type RunWaiting } from './reply.ts'
import { startDeleting } from './retention.ts'
import { createSendKit, createSender } from './send.ts'
import { removeRawFile } from './forget.ts'
import { INBOUND_NOTIFY, RAW_FILE_TOPIC, SETTLED_TOPIC, WAITING_TOPIC, type RawFile } from './store.ts'
import { createSteps, NEXT_TOPIC, type NextStep } from './steps.ts'
import { createBots, type Bots, type TelegramBot, type TelegramState } from './telegram/bots.ts'
import { answerInChat } from './telegram/say.ts'
import { tellPeople } from './tell.ts'

export type { ChannelState, EmailSender, InboundClaim, SentMessage, TelegramBot, TelegramState }

export type ChannelsHandle = {
  inboundNotifyChannel: string
  claimNextInbound(): Promise<InboundClaim | null>
  finishInbound(claim: InboundClaim, workItemId: string | null): Promise<boolean>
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
const RENEW_MS = 5000
const COPY_MS = 60_000

const senderBody = z.object({ address: z.string().max(320) })
const botBody = z.object({ token: z.string().max(200) })

const NOT_FOUND = () => new HttpError(404, 'not_found', 'Nothing is here.')

export const channelsWith = (registry: Registry): Module<ChannelsHandle> => ({
  name: 'channels',
  migrations: new URL('./migrations/', import.meta.url),
  start(platform, use) {
    const signedIn = use(identity)
    const connectionOwner: typeof signedIn.requireAccount = async ctx => {
      const { workspace: accountId, person } = await signedIn.requireReader(ctx)
      if (person !== accountId) throw new HttpError(403, 'forbidden', 'Only the workspace Owner can manage email and Telegram connections.')
      return accountId
    }
    const conversation = use(bot)
    const bots = createBots(platform)
    const accounts = createAccounts(platform, signedIn, bots)
    const queue = createQueue(platform, conversation)
    const records = use(workspace)
    const stored = use(files)
    const work = use(runs)
    const c = platform.config.channels
    const kit = createSendKit(platform, stored, queue, conversation)
    const kinds = startChannels(registry, { platform, lookup: signedIn, bots, conversation, stored, records, kit, newestInChat: newestInChat(platform, records, work) })
    const sender = createSender(platform, conversation, kinds)
    const docs = use(documents)
    const settleLater = (accountId: AccountId, { id: runId, files: left, inputs }: RunView) => platform.db.tx(tx => platform.outbox.add(tx, SETTLED_TOPIC, `${runId}:late`, { runId, accountId, converts: left.some(file => READ_BACK_FILES.includes(file.path) || inputs.some(input => input.document && input.path === file.path)) }))
    const steps = createSteps({
      conversation,
      platform, records, stored, work, kinds, computers: use(machines), onSettledLate: settleLater,
      onRefused: (tx, refused) => platform.outbox.add(tx, NOTICE_TOPIC, `${refused.inboundId}:refused`, { ...refused, refused: true, runId: null, busy: true, created: false } satisfies Notice),
    })
    const replies = createReplies({ platform, records, work, sender, steps, channels: kinds, docs, stored, links: createLinks(platform.config.taskOrigin, signedIn) })
    const processClaim = createProcessor({ platform, conversation, records, stored, work, queue, channels: kinds, steps })
    const rest = () => (accountId: AccountId, key: string) => dropRest(platform.db, accountId, key)
    platform.outbox.on<RunSettled>(SETTLED_TOPIC, conversation.endsItsSend(message => replies.settled(message.payload, message), ({ runId }) => [null, ...kinds.all().map(([id]) => id)].map(also => replyKey(runId, also)), rest), docs.needsConverter)
    platform.outbox.on<NextStep>(NEXT_TOPIC, async ({ payload, attempt }) => {
      const refused = await steps.startNext(payload, attempt)
      if (refused) await replies.notice({ ...payload, inboundId: refused, runId: null, busy: false, created: false, isPrivate: true })
    }, docs.needsConverter)
    platform.outbox.on<RawFile>(RAW_FILE_TOPIC, async message => void (await removeRawFile(platform, message.payload)))
    platform.outbox.on<Notice>(NOTICE_TOPIC, conversation.endsItsSend(message => replies.notice(message.payload), notice => [keyOfNotice(notice)], rest))
    askAboutQuiet(platform, conversation)
    answerStrangers(platform)
    const held = createHeld(platform, accounts.addSender)
    platform.outbox.on<RunWaiting>(WAITING_TOPIC, conversation.endsItsSend(message => replies.waiting(message.payload), ({ runId, gone }) => [gone ? goneKey(runId) : waitingKey(runId)], rest))
    answerInChat(platform, bots, conversation, kit)
    tellPeople(platform, kinds, conversation)
    joinConversation({ platform, conversation, channels: kinds, sender, steps, work, records, docs: use(documents), accounts, replies })

    const processNext = async (): Promise<boolean> => {
      const claim = await queue.claimNextInbound()
      if (!claim) {
        await queue.tellStuck()
        return false
      }
      try {
        await processClaim(claim)
      } catch (error) {
        if (error instanceof DatabaseTimeout) await queue.giveBack(claim, error.retryAfterMs).catch(() => false)
        platform.log.warn('channels.process_failed', { inboundId: claim.id, attempt: claim.attempt, accountId: claim.accountId, error: error instanceof Error ? error.message : String(error) })
      }
      return true
    }
    if (c.worker) {
      startWorker(platform, processNext)
      startRenewing(platform, bots)
      startDeleting(platform, startCopy(platform, createCopy(platform, conversation, kinds)))
    }

    return {
      erase: eraseRules(platform, bots),
      inboundNotifyChannel: INBOUND_NOTIFY,
      processNext,
      ...queue,
      openRawEmail: (accountId, inboundId) => openRawEmail(platform, 'email', accountId, inboundId),
      ...accounts,
      connectTelegram: bots.connect,
      disconnectTelegram: async accountId => (await bots.disconnect(accountId)) !== null,
      routes(app) {
        for (const [, channel] of kinds.all()) channel.adapter.routes(app)

        app.get('/channels', async ctx => ctx.json(await accounts.state(await connectionOwner(ctx))))

        app.post('/channels/app/messages', async ctx => {
          const accountId = await signedIn.requireAccount(ctx)
          const said = messageBody.parse(whole(await ctx.req.json()))
          const { stored: isNew } = await receiveApp(platform, conversation, stored, accountId, said, () => signedIn.requireReader(ctx))
          return ctx.json({ stored: isNew }, isNew ? 201 : 200)
        })

        app.post('/channels/email/senders', async ctx => {
          const accountId = await connectionOwner(ctx)
          const { address } = senderBody.parse(await ctx.req.json())
          return ctx.json({ sender: await accounts.addSender(accountId, address) }, 201)
        })

        app.get('/channels/email/held', async ctx => ctx.json({ held: await held.list(await connectionOwner(ctx)) }))

        app.post('/channels/email/held/:id/allow', async ctx => {
          const accountId = await connectionOwner(ctx)
          const allowed = await held.allow(accountId, ctx.req.param('id'))
          if (!allowed) throw NOT_FOUND()
          return ctx.json({ sender: allowed }, 201)
        })

        app.delete('/channels/email/senders/:address', async ctx => {
          const accountId = await connectionOwner(ctx)
          if (!(await accounts.removeSender(accountId, ctx.req.param('address')))) throw NOT_FOUND()
          return ctx.body(null, 204)
        })

        app.get('/channels/telegram/bot/points', async ctx => ctx.json({ points: await bots.points(await connectionOwner(ctx)) }))

        app.post('/channels/telegram/bot', async ctx => {
          const accountId = await connectionOwner(ctx)
          const { token } = botBody.parse(await ctx.req.json())
          return ctx.json({ bot: await bots.connect(accountId, token, signedIn.account) }, 201)
        })

        app.delete('/channels/telegram/bot', async ctx => {
          const accountId = await connectionOwner(ctx)
          if (!(await bots.disconnect(accountId))) throw NOT_FOUND()
          return ctx.body(null, 204)
        })
      },
    }
  },
})

export const channels: Module<ChannelsHandle> = channelsWith(CHANNELS)

function startCopy(platform: Platform, copy: () => Promise<void>): Promise<void> {
  let running: Promise<void> | null = null
  const run = () => {
    running ??= copy()
      .catch(error => platform.log.warn('channels.copy_failed', { error: error instanceof Error ? error.message : String(error) }))
      .finally(() => {
        running = null
      })
    return running
  }
  platform.every(COPY_MS, run)
  return new Promise(ended => setImmediate(() => void run().then(ended)))
}

function startRenewing(platform: Platform, bots: Pick<Bots, 'renewNext'>): void {
  let running = false
  platform.every(RENEW_MS, async () => {
    if (running) return
    running = true
    try {
      await bots.renewNext()
    } finally {
      running = false
    }
  })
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
