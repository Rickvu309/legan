import type { AccountId, Platform, Tx } from '../../platform/index.ts'
import { sha256 } from './crypto.ts'
import { storeInbound, type Decision, type Stored } from './store.ts'
import { classify, type Classified, type TelegramUpdate } from './telegram.ts'

export type TelegramPayload = {
  updateId: number
  chatId: number | null
  userId: number | null
  username: string | null
  messageId: number | null
  message: Classified | null
}

type Effect = (tx: Tx) => Promise<boolean>

const held = (reason: Decision['reason'], kind: string, accountId: AccountId | null = null): Decision => ({ status: 'held', reason, accountId, kind, continuesItemId: null })

async function decide(tx: Tx, platform: Platform, update: TelegramUpdate, message: Classified | null): Promise<{ decision: Decision; effect?: Effect }> {
  const m = update.message
  if (!m || !message) return { decision: { status: 'ignored', reason: 'unsupported', accountId: null, kind: 'other', continuesItemId: null } }
  if (!m.from || m.from.is_bot || m.chat.type !== 'private') return { decision: held('not_private', message.kind) }
  const userId = m.from.id
  const now = platform.clock.now()

  if (message.kind === 'start') {
    if (!message.code) return { decision: held('link_code_invalid', 'start') }
    const codeHash = sha256(message.code)
    const { rows } = await tx.query<{ account_id: AccountId }>(
      'select account_id from channels_telegram_codes where code_hash = $1 and used_at is null and expires_at > $2',
      [codeHash, now],
    )
    const accountId = rows[0]?.account_id
    if (!accountId) return { decision: held('link_code_invalid', 'start') }
    return {
      decision: { status: 'ignored', reason: 'linked', accountId, kind: 'start', continuesItemId: null },
      effect: async t => {
        const used = await t.query('update channels_telegram_codes set used_at = $2 where code_hash = $1 and used_at is null', [codeHash, now])
        if (!used.rowCount) return false
        await t.query('delete from channels_telegram_links where account_id = $1 or telegram_user_id = $2', [accountId, userId])
        await t.query(
          'insert into channels_telegram_links (account_id, telegram_user_id, chat_id, username, linked_at) values ($1, $2, $3, $4, $5)',
          [accountId, userId, m.chat.id, m.from?.username ?? null, now],
        )
        return true
      },
    }
  }

  const link = await tx.query<{ account_id: AccountId }>('select account_id from channels_telegram_links where telegram_user_id = $1', [userId])
  const accountId = link.rows[0]?.account_id
  if (!accountId) return { decision: held('unknown_sender', message.kind) }
  if (message.kind === 'other') return { decision: { status: 'ignored', reason: 'empty', accountId, kind: 'other', continuesItemId: null } }

  const repliedTo = message.kind === 'reply' || message.kind === 'document' ? message.repliedMessageId : null
  let continuesItemId: string | null = null
  if (repliedTo !== null) {
    const sent = await tx.query<{ work_item_id: string }>(
      "select work_item_id from channels_outbound where account_id = $1 and channel = 'telegram' and chat_id = $2 and telegram_message_id = $3",
      [accountId, m.chat.id, repliedTo],
    )
    continuesItemId = sent.rows[0]?.work_item_id ?? null
  }
  const kind = message.kind === 'reply' && !continuesItemId ? 'text' : message.kind
  return { decision: { status: 'accepted', reason: null, accountId, kind, continuesItemId } }
}

export class RaceLost extends Error {}

export async function receiveTelegram(platform: Platform, botId: string, update: TelegramUpdate): Promise<Stored> {
  const m = update.message
  const message = m ? classify(m, platform.config.channels.telegramBotName) : null
  const payload: TelegramPayload = {
    updateId: update.update_id,
    chatId: m?.chat.id ?? null,
    userId: m?.from?.id ?? null,
    username: m?.from?.username ?? null,
    messageId: m?.message_id ?? null,
    message: message?.kind === 'start' ? { kind: 'start', code: null } : message,
  }
  return platform.db.tx(async tx => {
    const { decision, effect } = await decide(tx, platform, update, message)
    const result = await storeInbound(tx, { channel: 'telegram', sourceId: `${botId}:${update.update_id}`, rawFileKey: null, payload, receivedAt: platform.clock.now() }, decision)
    if (result.stored && effect && !(await effect(tx))) throw new RaceLost('The link code was used at the same moment.')
    return result
  })
}
