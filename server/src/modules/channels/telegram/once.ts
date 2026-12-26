import type { AccountId, Platform, Queryable } from '../../../platform/index.ts'
import type { BotHandle } from '../../bot/index.ts'
import type { SendKit } from '../channel.ts'
import { telegramRef } from '../refs.ts'
import { TelegramError } from './telegram-api.ts'

type Once = { accountId: AccountId; key: string; botId: number; chatId: number }

export type OnceKit = { platform: Pick<Platform, 'db' | 'log' | 'clock'>; kit: Pick<SendKit, 'intent' | 'refused'>; conversation: Pick<BotHandle, 'holdBack' | 'sent'> }

const takeRefused = async (db: Queryable, key: string): Promise<boolean> =>
  (await db.query("update channels_sends set payload = payload - 'refused' where key = $1 and status = 'sending' and text_deleted_at is null and payload ? 'refused'", [key])).rowCount === 1

export async function giveUp({ platform: { db }, conversation }: { platform: Pick<Platform, 'db'>; conversation: Pick<BotHandle, 'holdBack'> }, { accountId, key }: Pick<Once, 'accountId' | 'key'>, whenNotSent: 'refused' | 'not_connected' | 'lost_contact'): Promise<void> {
  await db.tx(async tx => {
    await conversation.holdBack(tx, accountId, key, 'lost_contact')
    const { rows } = await tx.query<{ sent: boolean; refused: boolean }>("select status = 'sent' as sent, payload ? 'refused' as refused from channels_sends where key = $1", [key])
    const [row] = rows
    if (row?.sent) await conversation.holdBack(tx, accountId, key, null)
    else if (!row || row.refused) await conversation.holdBack(tx, accountId, key, whenNotSent)
  })
}

export async function sendOnce({ platform: { db, log, clock }, kit, conversation }: OnceKit, { accountId, key, botId, chatId }: Once, send: () => Promise<number>): Promise<void> {
  const lost = async (error?: TelegramError) => {
    log.warn('channels.telegram_send_unknown', { part: key, ...(error && { error: error.message }) })
    await giveUp({ platform: { db }, conversation }, { accountId, key }, 'lost_contact')
  }
  const { status } = await kit.intent(key, key, { accountId, workItemId: null, channel: 'telegram', address: { chatId } }, {})
  if (status === 'sent' || status === 'deleted') return
  if (status === 'sending' && !(await takeRefused(db, key))) return lost()
  let messageId: number
  try {
    messageId = await send()
  } catch (error) {
    if (!(error instanceof TelegramError)) throw error
    if (!error.definite) return lost(error)
    await kit.refused(key)
    throw error
  }
  await db.tx(async tx => {
    await conversation.sent(tx, accountId, key, telegramRef(botId, chatId, messageId))
    await conversation.holdBack(tx, accountId, key, null)
    await tx.query("update channels_sends set status = 'sent', sent_at = $2 where key = $1", [key, clock.now()])
  })
}
