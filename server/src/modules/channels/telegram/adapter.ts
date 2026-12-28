import { cut, HttpError, takesUpTo, type AccountId, type FileId, type Queryable } from '../../../platform/index.ts'
import { readCapped } from '../body.ts'
import { defineChannel, NEW_REQUEST, NO_THREAD, placeByNewest, type Attachment, type ChannelDeps, type Claim, type Descriptor, type Outgoing, type SendResult } from '../channel.ts'
import { matchesHash } from '../crypto.ts'
import { chunks, TELEGRAM_CAPTION_LIMIT, TELEGRAM_TEXT_LIMIT, titleFrom, withLink } from '../text.ts'
import { telegramMessageIn } from '../refs.ts'
import { dropRest, firstCut } from '../firstCut.ts'
import { howItWent } from '../store.ts'
import { pagesOf, type Page } from './drawing.ts'
import { telegramHeard } from './heard.ts'
import { giveUp, sendOnce } from './once.ts'
import { takePress } from './press.ts'
import { receiveTelegram, type TelegramPayload } from './receive.ts'
import type { OwnBot } from './bots.ts'
import { TELEGRAM_UPLOAD_LIMIT, TelegramError, type MessageButton } from './telegram-api.ts'
import { MAX_UPDATE_BYTES, parseUpdate } from './telegram.ts'
import { sentTogether } from './together.ts'

const MAX_HOOK_BODY = 1_000_000

export const TELEGRAM: Descriptor = { label: 'Telegram', noun: 'a Telegram message', via: 'on Telegram' }

export type TelegramAddress = { chatId: number | null; personMessageId: number | null }

const wordsOf = (p: TelegramPayload): string => (p.message && 'text' in p.message ? p.message.text : '')

const repliedIn = ({ message }: TelegramPayload): number[] => (message && 'repliedMessageId' in message && message.repliedMessageId !== null ? [message.repliedMessageId] : [])

const canOpen = (address: string): boolean => address.startsWith('https://')

const buttonsOf = async (bot: OwnBot, { open, buttons }: Pick<Outgoing, 'open' | 'buttons'>): Promise<MessageButton[]> => [
  ...(open && canOpen(open) ? [{ label: 'Open', url: open }] : []),
  ...((bot.takesPresses && (await buttons?.())) || []),
]

const WRITTEN_AGAIN_MS = 1000

type Whole = { parts: readonly TelegramPart[]; titled: readonly string[] }

type TelegramPart = ({ kind: 'text'; text: string; closed?: true } | ({ kind: 'blocks' } & Page) | { kind: 'file'; fileId: FileId; name: string; caption: string }) & { more?: true; whole?: Whole }

const inOrder = (key: string, parts: readonly TelegramPart[], { more, whole }: Pick<TelegramPart, 'more' | 'whole'> = {}): Array<[string, TelegramPart]> =>
  parts.map((part, n) => [`${key}:${n}`, { ...part, ...((more || n < parts.length - 1) && { more: true, ...(n === 0 && whole && { whole }) }) }])

export const telegram = defineChannel<TelegramPayload, TelegramAddress>({
  descriptor: TELEGRAM,
  adapter({ id, platform, bots, kit, stored, newestInChat, conversation }: ChannelDeps) {
    const { db, log } = platform

    async function workOfOwn({ accountId, payload }: Claim<TelegramPayload>, messageIds: readonly number[], q: Queryable = db): Promise<string | null> {
      const { rows } = await q.query<{ item: string | null }>(
        `select coalesce(work_item_id, waits_for) as item from channels_inbound
         where account_id = $1 and channel = $2 and payload->>'botId' = $3 and payload->>'chatId' = $4 and payload->>'messageId' = any($5) order by seq desc limit 1`,
        [accountId, id, String(payload.botId), String(payload.chatId), messageIds.map(String)],
      )
      return rows[0]?.item ?? null
    }

    async function chatAddress(accountId: AccountId, replyTo: readonly string[]): Promise<TelegramAddress | null> {
      const bot = await bots.own(accountId)
      return bot?.chatId ? { chatId: bot.chatId, personMessageId: telegramMessageIn(replyTo, bot.botId, bot.chatId) } : null
    }

    return {
      confirmsEveryMessage: true,
      chats: true,
      repliesByMessage: true,

      noticeAddress: accountId => chatAddress(accountId, []),
      chatAddress,

      async typing(accountId) {
        const bot = await bots.own(accountId)
        if (bot?.chatId) await bot.api.sendTyping(bot.chatId)
      },

      async showChoice(accountId, { refs, text, choice, ...more }) {
        const bot = await bots.own(accountId)
        const messageId = bot?.chatId ? telegramMessageIn(refs.toReversed(), bot.botId, bot.chatId) : null
        if (!bot?.chatId || messageId === null) return
        const chosen = `${chunks(text).at(-1)}\n\nYour answer: ${choice}`
        try {
          await bot.api.editMessage(bot.chatId, messageId, choice === null || chosen.length > TELEGRAM_TEXT_LIMIT ? null : chosen, await buttonsOf(bot, more))
        } catch (error) {
          if (!(error instanceof TelegramError) || error.status === null || error.status === 429 || error.status >= 500) throw error
          log.warn('channels.telegram_choice_not_shown', { accountId, status: error.status, why: error.why })
        }
      },

      repeats: 'files',
      followsItem: () => false,

      heard: telegramHeard,

      said: (_address, outgoing) => ({ kind: 'message', text: outgoing.text, content: { files: outgoing.files }, refs: [], repliesTo: [] }),

      saidBefore(payloads) {
        const parts = payloads as Array<Partial<TelegramPart>>
        if (!parts.every(part => part.kind)) return null
        return {
          kind: 'message',
          text: parts.flatMap(part => (part.kind === 'text' || part.kind === 'blocks' ? [part.text] : [])).join('\n\n') || null,
          content: { files: parts.flatMap(part => (part.kind === 'file' && part.fileId && part.name ? [{ fileId: part.fileId, name: part.name }] : [])) },
          refs: [],
          repliesTo: [],
        }
      },

      async read(claim) {
        const t = claim.payload
        const sent = [t, ...claim.album].toSorted((a, b) => (a.messageId ?? 0) - (b.messageId ?? 0))
        const notes: string[] = []
        const attachments: Attachment[] = []
        const files = sent.flatMap(p => (p.message?.kind === 'document' ? [{ ...p.message.file, messageId: p.messageId }] : []))
        const bot = files.length ? await bots.own(claim.accountId) : null
        const api = bot && bot.botId === t.botId ? bot.api : null
        for (const doc of files) {
          if (!api) break
          if ((doc.size ?? 0) > 20 * 1024 * 1024) notes.push(`${doc.name ?? 'The file'} is over 20 MB, which Telegram does not let bots download. Send it by email or upload it in Legan.`)
          else {
            const info = await api.getFile(doc.fileId)
            const body = await api.download(info.path)
            attachments.push({ name: doc.name ?? info.path.split('/').at(-1) ?? 'file', body, key: `channels:${claim.id}:file:${doc.messageId}` })
          }
        }
        return {
          notes,
          message: {
            channel: id,
            from: t.username ? `@${t.username}` : `telegram:${t.userId ?? ''}`,
            name: t.username ?? null,
            text: sent.map(wordsOf).filter(Boolean).join('\n\n'),
            subject: null,
            origin: sent.every(p => p.origin === 'own') ? 'own' : 'outside',
            at: claim.receivedAt,
            attachments,
            bare: claim.kind !== 'step' && sent.every(p => p.bare),
            thread: { chatId: t.chatId, personMessageId: claim.kind === 'step' ? sent.at(-1)?.messageId ?? t.messageId : t.messageId },
          },
        }
      },

      async continues(claim, message, tx) {
        const together = await sentTogether(tx ?? db, conversation, claim, Boolean(message.bare))
        if (together || claim.kind === 'new' || claim.kind === 'step') return together ?? NEW_REQUEST
        const newest = await newestInChat(claim.accountId, id, message.thread.chatId, tx)
        const repliedTo = [claim.payload, ...claim.album].flatMap(repliedIn)
        if (repliedTo.length) return { continues: await workOfOwn(claim, repliedTo, tx), instead: newest?.id ?? null }
        return placeByNewest(newest, Boolean(message.text && !message.bare && !claim.payload.viaBot))
      },

      columns: a => ({ ...NO_THREAD, chatId: a.chatId, personMessageId: a.personMessageId }),
      address: row => ({ chatId: row.chatId, personMessageId: row.personMessageId }),

      about: payload => titleFrom(null, wordsOf(payload) || (payload.message?.kind === 'document' ? (payload.message.file.name ?? '') : ''), '') || null,

      ownWords: payload => payload.own ?? wordsOf(payload),

      told: (payload, text) => ({ kind: 'message', text, content: { files: [] }, refs: [], repliesTo: telegramHeard(payload)?.refs ?? [] }),

      async tell({ accountId, payload, key }, text) {
        const bot = await bots.own(accountId)
        if (!bot || bot.botId !== payload.botId || payload.chatId === null || bot.chatId !== payload.chatId) return giveUp({ platform, conversation }, { accountId, key }, 'not_connected')
        const { chatId, messageId } = payload
        try {
          await sendOnce({ platform, kit, conversation }, { accountId, key, botId: bot.botId, chatId }, () => bot.api.sendMessage(chatId, text, messageId))
        } catch (error) {
          if (!(error instanceof TelegramError)) throw error
          if (error.status === null || error.status === 429) throw error
          await giveUp({ platform, conversation }, { accountId, key }, 'refused')
          log.warn('channels.telegram_tell_dropped', { key, status: error.status })
        }
      },

      async send(key, thread, outgoing) {
        const bot = await bots.own(thread.accountId)
        const chatId = thread.address.chatId
        if (!bot || chatId === null || bot.chatId !== chatId) {
          log.warn('channels.telegram_reply_unconfigured', { workItemId: thread.workItemId })
          await dropRest(db, thread.accountId, key)
          return 'skipped'
        }
        let over = !outgoing.closed && (await kit.wasClosed(key))
        const before = over ? null : await howItWent(db, thread.accountId, key)
        if (before?.how === 'whole') {
          await dropRest(db, thread.accountId, key)
          if (outgoing.closed) await kit.onlyArrived(thread.accountId, key)
          return before.isUnsure ? 'unknown' : 'sent'
        }
        const cutNow = async (): Promise<TelegramPart[]> => {
          const { fit, left } = await kit.fitFiles(thread.accountId, outgoing.files, TELEGRAM_UPLOAD_LIMIT, true)
          const pages = outgoing.drawn && !left.length ? pagesOf(outgoing.drawn, outgoing.text) : null
          return [
            ...(pages?.map(page => ({ kind: 'blocks' as const, ...page })) ?? chunks((outgoing.open && !canOpen(outgoing.open) ? withLink(kit.textWith(outgoing, fit), outgoing.open) : kit.textWith(outgoing, fit)) + kit.tooLarge(left)).map(text => ({ kind: 'text' as const, text, ...(outgoing.closed && { closed: outgoing.closed }) }))),
            ...fit.map(file => ({ kind: 'file' as const, fileId: file.fileId, name: file.name, caption: cut(file.name, TELEGRAM_CAPTION_LIMIT) })),
          ]
        }
        const stands = (before?.how === 'part' && !outgoing.closed && (await firstCut<Whole>(db, thread.accountId, key))) || { parts: await cutNow(), titled: outgoing.titled ?? [] }
        const { parts, titled } = stands
        const whole = outgoing.closed ? {} : { whole: stands }
        let hasBegun = before?.how === 'part'

        const post = async (part: TelegramPart, under: readonly MessageButton[]): Promise<number | null> => {
          if (part.kind === 'text') return bot.api.sendMessage(chatId, part.text, thread.address.personMessageId, under)
          if (part.kind === 'blocks') return bot.api.sendBlocks(chatId, part.blocks, thread.address.personMessageId, under)
          const opened = await stored.open(thread.accountId, part.fileId)
          return opened && bot.api.sendDocument(chatId, { name: part.name, bytes: await kit.bytesOf(opened.stream) }, part.caption, thread.address.personMessageId)
        }

        const isOver = async (): Promise<boolean> => {
          if (over || outgoing.closed) return over
          over = !!(await outgoing.isClosed?.())
          if (over || (await conversation.areReadable(thread.accountId, titled))) return over
          if (!hasBegun) throw Object.assign(new Error('A document was closed before the message that names it went out. The message is written again.'), { notDueMs: WRITTEN_AGAIN_MS })
          return (over = true)
        }

        const deliver = async (partKey: string, part: TelegramPart): Promise<SendResult> => {
          const told = { workItemId: thread.workItemId, part: partKey }
          const under = !part.more && part.kind !== 'file' ? await buttonsOf(bot, outgoing) : []
          const { rows } = await db.query<{ key: string }>('select key from channels_sends where key in ($1, $2)', [partKey, `${partKey}:0`])
          if (rows.length && !rows.some(row => row.key === partKey)) return 'refused'
          hasBegun ||= rows.length > 0
          if (over || (!rows.length && (await isOver()))) return 'cut'
          const { status } = await kit.intent(key, partKey, thread, part)
          if (status === 'new' && rows.length && (await isOver())) {
            await db.query('delete from channels_sends where key = $1', [partKey])
            return 'cut'
          }
          if (status === 'sent' || status === 'deleted') return status
          if (status === 'sending') {
            log.warn('channels.telegram_send_unknown', told)
            return 'unknown'
          }
          try {
            const messageId = await post(part, under)
            if (messageId !== null) await kit.recordSent(thread.accountId, { key, channel: id, workItemId: thread.workItemId, botId: bot.botId, chatId, telegramMessageId: messageId })
            await kit.sent(partKey)
            hasBegun = true
            return 'sent'
          } catch (error) {
            if (!(error instanceof TelegramError) || !error.definite) {
              log.warn('channels.telegram_send_unknown', { ...told, error: error instanceof Error ? error.message : String(error) })
              hasBegun = true
              return 'unknown'
            }
            await db.query('delete from channels_sends where key = $1', [partKey])
            if (error.status === null || error.status === 429) throw error
            log.warn(part.kind === 'blocks' ? 'channels.telegram_blocks_refused' : 'channels.telegram_send_refused', { ...told, status: error.status, why: error.why })
            return 'refused'
          }
        }

        const deliverAll = async (all: ReadonlyArray<[string, TelegramPart]>): Promise<SendResult> => {
          let result: SendResult = 'sent'
          for (const [partKey, part] of all) {
            let sent = await deliver(partKey, part)
            if (sent === 'refused' && part.kind === 'blocks') sent = await deliverAll(inOrder(partKey, chunks(part.text).map(text => ({ kind: 'text', text })), { ...(part.more && { more: part.more }), ...(partKey === `${key}:0` && whole) }))
            if (sent === 'cut' && result === 'unknown') return result
            if (sent === 'refused' || sent === 'deleted' || sent === 'cut') return sent
            if (sent === 'unknown') result = 'unknown'
          }
          return result
        }

        const result = await deliverAll(inOrder(key, parts, whole))
        await dropRest(db, thread.accountId, key)
        if (outgoing.closed || over) await kit.onlyArrived(thread.accountId, key)
        if (result === 'refused' || result === 'deleted' || result === 'cut') return result
        log.info('channels.telegram_sent', { workItemId: thread.workItemId, parts: parts.length })
        return result
      },

      routes(app) {
        app.post(`/channels/${id}/hook/:hookId`, takesUpTo(MAX_HOOK_BODY), async ctx => {
          const hook = await bots.byHook(ctx.req.param('hookId'))
          if (!hook) throw new HttpError(404, 'not_found', 'Nothing is here.')
          if (!hook.secretHashes.some(hash => matchesHash(ctx.req.header('x-telegram-bot-api-secret-token'), hash))) {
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
          if (update.press) {
            await takePress(platform, bots, conversation, hook, update.press)
            return ctx.json({ ok: true })
          }
          const result = await receiveTelegram(platform, conversation, hook, update)
          ctx.get('log').info('channels.telegram_received', { botId: hook.botId, stored: result.stored, status: result.status, reason: result.reason })
          return ctx.json({ ok: true, duplicate: !result.stored, status: result.status, reason: result.reason })
        })
      },
    }
  },
})
