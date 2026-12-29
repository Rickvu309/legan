import type { Platform, Tx } from '../../../platform/index.ts'
import type { BotHandle } from '../../bot/index.ts'
import type { Origin } from '../channel.ts'
import type { Hook } from './bots.ts'
import { askedFor } from '../new.ts'
import { storeInbound, type Decision, type Stored } from '../store.ts'
import { telegramHeard } from './heard.ts'
import { voiceOf, wordsBesideTheirs } from './origin.ts'
import { telegramRef } from '../refs.ts'
import { SAY_TOPIC, type Say } from './say.ts'
import { classify, type Classified, type TelegramMessage, type TelegramUpdate } from './telegram.ts'

export type TelegramPayload = {
  botId: number
  updateId: number
  chatId: number | null
  userId: number | null
  username: string | null
  messageId: number | null
  message: Classified | null
  origin?: Origin
  sentAt?: number
  bare?: true
  viaBot?: true
  own?: string
}

type Effect = (tx: Tx) => Promise<boolean>

const SAID_AGAIN_MS = 60 * 60_000

const held = (reason: Decision['reason'], kind: string): Decision => ({ status: 'held', reason, accountId: null, kind, continuesItemId: null })

type Route = Awaited<ReturnType<BotHandle['route']>>

const isOwner = (hook: Hook, m: TelegramMessage) => hook.chatId !== null && m.chat.type === 'private' && m.chat.id === hook.chatId && !!m.from && !m.from.is_bot

async function decide(tx: Tx, platform: Platform, conversation: BotHandle, hook: Hook, update: TelegramUpdate, message: Classified | null, route: Route): Promise<{ decision: Decision; effect?: Effect }> {
  const m = update.message
  if (!m || !message) return { decision: { status: 'ignored', reason: 'unsupported', accountId: null, kind: 'other', continuesItemId: null } }
  if (!m.from || m.from.is_bot) return { decision: held('not_private', message.kind) }
  const accountId = hook.accountId
  const say = (what: Say['what'], key: string, replyTo: number | null = null): Effect => async t => {
    await platform.outbox.add(t, SAY_TOPIC, `${hook.botId}:${hook.connectedAt.getTime()}:${key}`, { accountId, botId: hook.botId, chatId: m.chat.id, what, replyTo, ...(what === 'linked' && conversation.isOn(accountId) && { conversation: true }) } satisfies Say)
    return true
  }
  if (!isOwner(hook, m)) {
    if (hook.chatId === null && m.chat.type === 'private' && message.kind === 'start' && message.code && hook.links(message.code)) {
      const from = m.from
      return {
        decision: { status: 'ignored', reason: 'linked', accountId, kind: 'start', continuesItemId: null },
        effect: async t => {
          const bound = await t.query(
            'update channels_telegram_bots set chat_id = $3, telegram_user_id = $4, chat_username = $5, linked_at = $6 where account_id = $1 and bot_id = $2 and hook_id = $7 and chat_id is null',
            [accountId, hook.botId, m.chat.id, from.id, from.username ?? null, platform.clock.now(), hook.hookId],
          )
          if (!bound.rowCount) return false
          return say('linked', 'linked')(t)
        },
      }
    }
    const reason = m.chat.type !== 'private' ? 'not_private' : message.kind === 'start' ? 'link_code_invalid' : 'unknown_sender'
    if (hook.chatId === null && reason === 'link_code_invalid' && message.kind === 'start' && message.code) return { decision: held(reason, message.kind), effect: say('old_link', `old_link:${m.chat.id}:${Math.floor(platform.clock.now().getTime() / SAID_AGAIN_MS)}`) }
    return { decision: held(reason, message.kind), effect: say(hook.chatId === null ? 'unlinked' : 'private', String(m.chat.id)) }
  }

  if (message.kind === 'unsupported') {
    return {
      decision: { status: 'ignored', reason: 'unsupported', accountId, kind: message.kind, continuesItemId: null },
      effect: say(message.what, `${message.what}:${m.media_group_id ?? update.update_id}`, m.message_id),
    }
  }
  if (message.kind === 'other' || message.kind === 'start') {
    return {
      decision: { status: 'ignored', reason: 'empty', accountId, kind: message.kind, continuesItemId: null },
      ...(message.kind === 'start' && { effect: say('linked_already', `linked_already:${update.update_id}`) }),
    }
  }

  if (route === 'command' || route === 'stop_told') return { decision: { status: 'processed', reason: null, accountId, kind: 'command', continuesItemId: null } }
  if (route === 'question') return { decision: { status: 'processed', reason: null, accountId, kind: message.kind, continuesItemId: null } }

  const isNew = message.kind === 'new' || (message.kind === 'document' && message.isNew === true)
  const asked = await askedFor(tx, { accountId, channel: 'telegram', now: platform.clock.now(), since: hook.connectedAt }, isNew, message.kind === 'new' && !message.text)
  if (asked === 'asks' || asked === 'waits') {
    return {
      decision: { status: 'ignored', reason: 'armed', accountId, kind: 'new', continuesItemId: null },
      ...(asked === 'asks' && { effect: say('armed', `armed:${update.update_id}`) }),
    }
  }

  const repliedTo = message.kind === 'reply' || message.kind === 'document' ? message.repliedMessageId : null
  let continuesItemId: string | null = null
  if (repliedTo !== null) {
    const sent = await tx.query<{ work_item_id: string }>(
      "select work_item_id from channels_outbound where account_id = $1 and channel = 'telegram' and bot_id = $2 and chat_id = $3 and telegram_message_id = $4",
      [accountId, hook.botId, m.chat.id, repliedTo],
    )
    continuesItemId = sent.rows[0]?.work_item_id ?? (conversation.isOn(accountId) ? (await conversation.byRef(tx, accountId, [telegramRef(hook.botId, m.chat.id, repliedTo)]))?.itemId : null) ?? null
  }
  const armed = continuesItemId === null && asked === 'new'
  const chat = route === 'turn' && !armed && !continuesItemId
  const apart = conversation.isOn(accountId) && !chat && !continuesItemId && route !== 'needs_claude'
  const kind = armed || apart ? 'new' : message.kind === 'reply' && !continuesItemId ? 'text' : message.kind
  return { decision: { status: chat ? 'processed' : 'accepted', reason: null, accountId, kind, continuesItemId } }
}

const wordsOf = (message: Classified): string | null => {
  if (message.kind === 'new') return `/new ${message.text}`
  if (message.kind === 'document') return message.isNew ? `/new ${message.text}` : message.text
  return message.kind === 'text' || message.kind === 'reply' ? message.text : null
}

async function sayEdited(tx: Tx, platform: Platform, conversation: BotHandle, hook: Hook, m: TelegramMessage): Promise<void> {
  const { accountId, botId } = hook
  const words = wordsOf(classify(m, hook.username))
  const entry = words === null ? null : await conversation.byRef(tx, accountId, [telegramRef(botId, m.chat.id, m.message_id)])
  if (!entry) return
  const { rows } = await tx.query<{ message: Classified | null }>(
    `select payload->'message' as message from channels_inbound
     where account_id = $1 and text_deleted_at is null and (id = $2 or album = (select album from channels_inbound where account_id = $1 and id = $2))
       and payload->>'botId' = $3 and payload->>'chatId' = $4 and payload->>'messageId' = $5 limit 1`,
    [accountId, entry.key, String(botId), String(m.chat.id), String(m.message_id)],
  )
  const before = rows[0]?.message ? wordsOf(rows[0].message) : null
  if (before === null || before === words) return
  await platform.outbox.add(tx, SAY_TOPIC, `${botId}:${m.chat.id}:edited:${m.message_id}`, { accountId, botId, chatId: m.chat.id, what: 'edited', replyTo: m.message_id } satisfies Say)
}

export class RaceLost extends Error {}

export async function receiveTelegram(platform: Platform, conversation: BotHandle, hook: Hook, update: TelegramUpdate): Promise<Stored> {
  const m = update.message
  const message = m ? classify(m, hook.username) : null
  const { origin, bare } = m ? voiceOf(m) : { origin: 'outside' as const, bare: false }
  const own = m ? wordsBesideTheirs(m) : null
  const payload: TelegramPayload = {
    botId: hook.botId,
    updateId: update.update_id,
    chatId: m?.chat.id ?? null,
    userId: m?.from?.id ?? null,
    username: m?.from?.username ?? null,
    messageId: m?.message_id ?? null,
    message: message?.kind === 'start' ? { kind: 'start', code: null } : message,
    origin,
    ...(m?.date && { sentAt: m.date }),
    ...(bare && { bare }),
    ...(m?.raw['via_bot'] !== undefined && { viaBot: true }),
    ...(own !== null && { own }),
  }
  const album = m?.media_group_id ? `${hook.botId}:${m.chat.id}:${m.media_group_id}` : null
  const heard = telegramHeard(payload)
  const typed = m && origin === 'own' && isOwner(hook, m) && (message?.kind === 'text' || message?.kind === 'reply') ? message.text : null
  const writtenAt = m?.date ? new Date(m.date * 1000) : null
  const route = typed === null ? 'work' : await conversation.route(hook.accountId, typed, m && message?.kind === 'reply' ? [telegramRef(hook.botId, m.chat.id, message.repliedMessageId)] : [], { channel: 'telegram', writtenAt })
  return platform.db.tx(async tx => {
    if (m && isOwner(hook, m)) await conversation.lock(tx, hook.accountId)
    const { decision, effect } = await decide(tx, platform, conversation, hook, update, message, route)
    const result = await storeInbound(tx, conversation, { channel: 'telegram', sourceId: `${hook.botId}:${update.update_id}`, rawFileKey: null, payload, receivedAt: platform.clock.now(), album }, decision, heard && { ...heard, origin })
    if (result.stored && effect && !(await effect(tx))) throw new RaceLost('The chat was linked at the same moment.')
    if (result.stored && update.edited && isOwner(hook, update.edited)) await sayEdited(tx, platform, conversation, hook, update.edited)
    if (result.stored && decision.accountId) {
      if (decision.status === 'processed' || (route === 'needs_claude' && decision.kind === 'text')) await conversation.hear(tx, decision.accountId, result.id, route, writtenAt)
      else if (decision.status === 'accepted') await conversation.hear(tx, decision.accountId, result.id, 'work', writtenAt)
    }
    return result
  })
}
