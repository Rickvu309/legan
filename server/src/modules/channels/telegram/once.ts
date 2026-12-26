import type { AccountId, Platform, Queryable } from '../../../platform/index.ts'
import type { BotHandle } from '../../bot/index.ts'
import type { SendKit } from '../channel.ts'
import { telegramRef } from '../refs.ts'
import { TelegramError } from './telegram-api.ts'

type Once = { accountId: AccountId; key: string; botId: number; chatId: number }

export type OnceKit = { platform: Pick<Platform, 'db' | 'log'>; kit: Pick<SendKit, 'intent' | 'refused' | 'sent'>; conversation: Pick<BotHandle, 'holdBack' | 'sent'> }

const takeRefused = async (db: Queryable, key: string): Promise<boolean> =>
  (await db.query("update channels_sends set payload = payload - 'refused' where key = $1 and status = 'sending' and text_deleted_at is null and payload ? 'refused'", [key])).rowCount === 1

export async function sendOnce({ platform: { db, log }, kit, conversation }: OnceKit, { accountId, key, botId, chatId }: Once, send: () => Promise<number>): Promise<void> {
  const lost = async (error?: TelegramError) => {
    log.warn('channels.telegram_send_unknown', { part: key, ...(error && { error: error.message }) })
    await conversation.holdBack(db, accountId, key, 'lost_contact')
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
  await conversation.sent(db, accountId, key, telegramRef(botId, chatId, messageId))
  await kit.sent(key)
}
