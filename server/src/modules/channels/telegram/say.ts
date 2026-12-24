import type { AccountId, Platform } from '../../../platform/index.ts'
import type { Bots } from './bots.ts'
import { TelegramError } from './telegram-api.ts'
import { cannotUse, type Unsupported } from './telegram.ts'

export const SAY_TOPIC = 'channels.telegram.say'

const SAY = {
  linked: 'Linked. Send a message here and Legan makes it a new task. While Legan works on a task or waits for your answer, your next messages add to it. To add to an earlier task, reply to a Legan message about it. To start a new task at any time, begin with /new.',
  unlinked: 'This bot is not linked to Legan yet. If it is yours, open Settings in Legan and press the Start link there.',
  private: 'This bot is private. It only works for the person who connected it to Legan.',
  armed: 'Send your request in the next message and Legan starts a new task.',
}

export type Say = { accountId: AccountId; botId: number; chatId: number; what: keyof typeof SAY | Unsupported; replyTo?: number | null }

const MAX_SAY_ATTEMPTS = 5

const textOf = (what: Say['what']): string => (what in SAY ? SAY[what as keyof typeof SAY] : cannotUse(what as Unsupported))

export function answerInChat(platform: Platform, bots: Bots): void {
  platform.outbox.on<Say>(SAY_TOPIC, async message => {
    const { accountId, botId, chatId, what, replyTo } = message.payload
    const bot = await bots.own(accountId)
    if (!bot || bot.botId !== botId) return
    try {
      await bot.api.sendMessage(chatId, textOf(what), replyTo ?? null)
    } catch (error) {
      const final = error instanceof TelegramError && error.definite && error.status !== null && error.status !== 429
      if (final || message.attempt >= MAX_SAY_ATTEMPTS) {
        platform.log.warn('channels.telegram_say_dropped', { botId, what, status: error instanceof TelegramError ? error.status : null })
        return
      }
      throw error
    }
  })
}
