import type { Platform } from '../../../platform/index.ts'
import type { BotHandle } from '../../bot/index.ts'
import { telegramRef } from '../refs.ts'
import type { Bots, Hook } from './bots.ts'
import { TelegramError } from './telegram-api.ts'
import type { TelegramPress } from './telegram.ts'

const NOT_YOURS = 'Only the person who connected this bot can use its buttons.'
const TOO_OLD = 'This button no longer works.'
const OFF = 'Buttons are off right now, so nothing has changed. Write to me or open Legan instead.'
const FAILED = 'That didn’t work, so nothing has changed. Press again.'

const isOwner = (hook: Hook, { from, message }: TelegramPress): boolean =>
  hook.chatId !== null && !from.is_bot && from.id === hook.userId && (!message || (message.chat.type === 'private' && message.chat.id === hook.chatId))

export async function takePress({ config, log }: Pick<Platform, 'config' | 'log'>, bots: Pick<Bots, 'own'>, conversation: Pick<BotHandle, 'press'>, hook: Hook, press: TelegramPress): Promise<void> {
  const { accountId, botId } = hook
  const bot = await bots.own(accountId)
  async function said(): Promise<string> {
    if (!isOwner(hook, press)) return NOT_YOURS
    if (!config.channels.telegramButtons) return OFF
    if (!press.message || !press.data) return TOO_OLD
    try {
      return await conversation.press(accountId, { data: press.data, channel: 'telegram', ref: telegramRef(botId, press.message.chat.id, press.message.message_id) })
    } catch (error) {
      log.warn('channels.telegram_press_failed', { accountId, botId, error })
      return FAILED
    }
  }
  const text = await said()
  try {
    await bot?.api.answerPress(press.id, text)
  } catch (error) {
    if (!(error instanceof TelegramError)) throw error
    log.warn('channels.telegram_press_unanswered', { accountId, botId, status: error.status })
  }
}
