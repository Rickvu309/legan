import type { Platform, Tx } from '../../../platform/index.ts'
import type { BotHandle } from '../../bot/index.ts'
import type { Origin } from '../channel.ts'
import type { Hook } from './bots.ts'
import { sameSecret } from '../crypto.ts'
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

export const ARMED_MS: number = 30 * 60_000

type Effect = (tx: Tx) => Promise<boolean>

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
    if (hook.chatId === null && m.chat.type === 'private' && message.kind === 'start' && message.code && hook.startCode && sameSecret(message.code, hook.startCode)) {
      const from = m.from
      return {
        decision: { status: 'ignored', reason: 'linked', accountId, kind: 'start', continuesItemId: null },
        effect: async t => {
          const bound = await t.query(
            'update channels_telegram_bots set chat_id = $3, telegram_user_id = $4, chat_username = $5, linked_at = $6 where account_id = $1 and bot_id = $2 and chat_id is null',
            [accountId, hook.botId, m.chat.id, from.id, from.username ?? null, platform.clock.now()],
          )
          if (!bound.rowCount) return false
          return say('linked', 'linked')(t)
        },
      }
    }
    const reason = m.chat.type !== 'private' ? 'not_private' : message.kind === 'start' ? 'link_code_invalid' : 'unknown_sender'
    return { decision: held(reason, message.kind), effect: say(hook.chatId === null ? 'unlinked' : 'private', String(m.chat.id)) }
  }

  if (message.kind === 'unsupported') {
    return {
      decision: { status: 'ignored', reason: 'unsupported', accountId, kind: message.kind, continuesItemId: null },
      effect: say(message.what, `${message.what}:${m.media_group_id ?? update.update_id}`, m.message_id),
    }
  }
  if (message.kind === 'other' || message.kind === 'start') return { decision: { status: 'ignored', reason: 'empty', accountId, kind: message.kind, continuesItemId: null } }

  if (route === 'command') return { decision: { status: 'processed', reason: null, accountId, kind: 'command', continuesItemId: null } }
  if (route === 'question') return { decision: { status: 'processed', reason: null, accountId, kind: message.kind, continuesItemId: null } }

  const now = platform.clock.now()
  const cutoff = new Date(now.getTime() - ARMED_MS)
  if (message.kind === 'new' && !message.text) {
    return {
      decision: { status: 'ignored', reason: 'armed', accountId, kind: 'new', continuesItemId: null },
      effect: async t => {
        const fresh = await t.query(
          'update channels_telegram_bots set new_armed_at = $3 where account_id = $1 and bot_id = $2 and (new_armed_at is null or new_armed_at <= $4)',
          [accountId, hook.botId, now, cutoff],
        )
        if (!fresh.rowCount) {
          await t.query('update channels_telegram_bots set new_armed_at = $3 where account_id = $1 and bot_id = $2', [accountId, hook.botId, now])
          return true
        }
        return say('armed', `armed:${update.update_id}`)(t)
      },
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
  const state = await tx.query<{ new_armed_at: Date | null }>('select new_armed_at from channels_telegram_bots where account_id = $1 and bot_id = $2 for update', [accountId, hook.botId])
  const armedAt = state.rows[0]?.new_armed_at ?? null
  const armed = continuesItemId === null && armedAt !== null && armedAt > cutoff
  const chat = route === 'turn' && !armed && !continuesItemId
  const apart = conversation.isOn(accountId) && !chat && !continuesItemId && route !== 'needs_claude'
  const kind = armed || apart ? 'new' : message.kind === 'reply' && !continuesItemId ? 'text' : message.kind
  const decision: Decision = { status: chat ? 'processed' : 'accepted', reason: null, accountId, kind, continuesItemId }
  if (!armed) return { decision }
  return {
    decision,
    effect: async t => {
      await t.query('update channels_telegram_bots set new_armed_at = null where account_id = $1 and bot_id = $2', [accountId, hook.botId])
      return true
    },
  }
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
  const route = typed === null ? 'work' : await conversation.route(hook.accountId, typed, m && message?.kind === 'reply' ? [telegramRef(hook.botId, m.chat.id, message.repliedMessageId)] : [])
  return platform.db.tx(async tx => {
    if (m && isOwner(hook, m)) await conversation.lock(tx, hook.accountId)
    const { decision, effect } = await decide(tx, platform, conversation, hook, update, message, route)
    const result = await storeInbound(tx, conversation, { channel: 'telegram', sourceId: `${hook.botId}:${update.update_id}`, rawFileKey: null, payload, receivedAt: platform.clock.now(), album }, decision, heard && { ...heard, origin })
    if (result.stored && effect && !(await effect(tx))) throw new RaceLost('The chat was linked at the same moment.')
    if (result.stored && decision.accountId) {
      if (decision.status === 'processed' || (route === 'needs_claude' && decision.kind === 'text')) await conversation.hear(tx, decision.accountId, result.id, route, writtenAt)
      else if (decision.status === 'accepted') await conversation.hear(tx, decision.accountId, result.id, 'work', writtenAt)
    }
    return result
  })
}
