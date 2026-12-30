import type { AccountId, Platform } from '../../../platform/index.ts'
import type { BotHandle } from '../../bot/index.ts'
import type { SendKit } from '../channel.ts'
import { ASKS_FOR_REQUEST } from '../new.ts'
import { telegramRef } from '../refs.ts'
import { recordOnce, sendBegan } from '../store.ts'
import type { Bots } from './bots.ts'
import { giveUp, sendOnce } from './once.ts'
import { TelegramError } from './telegram-api.ts'
import { cannotUse, type Unsupported } from './telegram.ts'

export const SAY_TOPIC = 'channels.telegram.say'

const SAY = {
  linked: 'Linked. Send a message here and Legan makes it a new task. While Legan works on a task or waits for your answer, your next messages add to it. To add to an earlier task, reply to a Legan message about it. To start a new task at any time, begin with /new.',
  unlinked: 'This bot is not linked to Legan yet. If it is yours, open Bot settings in Legan, choose Telegram and press Start in Telegram there.',
  old_link: 'This link no longer works. If this bot is yours, open Bot settings in Legan, choose Telegram and press Start in Telegram there.',
  private: 'This bot is private. It only works for the person who connected it to Legan.',
  linked_already: 'This chat is linked. Write what you need, or send /now to see your work.',
  edited: 'I can’t read changes to a message. Please send it again as a new message.',
  armed: ASKS_FOR_REQUEST,
}

export type Say = { accountId: AccountId; botId: number; chatId: number; what: keyof typeof SAY | Unsupported; conversation?: true; replyTo?: number | null }

const MAX_SAY_ATTEMPTS = 5
const MAX_SAY_WAITS = 20

const LINKED_TO_CONVERSATION = 'Linked. This chat is your conversation with Legan, the same one as in the app. Ask a question or send a request. To add to an issue, reply to a Legan message about it. To always start a new issue, begin with /new and your request.'

const textOf = ({ what, conversation }: Say): string => {
  if (what === 'linked' && conversation) return LINKED_TO_CONVERSATION
  return what in SAY ? SAY[what as keyof typeof SAY] : cannotUse(what as Unsupported)
}

export function answerInChat(platform: Platform, bots: Bots, conversation: BotHandle, kit: SendKit): void {
  platform.outbox.on<Say>(SAY_TOPIC, async message => {
    const { accountId, botId, chatId, what, replyTo } = message.payload
    const key = `channels:say:${message.key}`
    const bot = await bots.own(accountId)
    if (!bot || bot.botId !== botId) return giveUp({ platform, conversation }, { accountId, key }, 'not_connected')
    const linked = bot.chatId === chatId
    const text = textOf(message.payload)
    const repliesTo = replyTo ? [telegramRef(botId, chatId, replyTo)] : []
    if (linked && !(await recordOnce(platform, conversation, accountId, { key, channel: 'telegram', kind: 'message', author: 'legan', origin: 'legan', text, content: { files: [] }, ownOnly: true, repliesTo, at: platform.clock.now() }))) return
    try {
      const send = () => bot.api.sendMessage(chatId, text, replyTo ?? null)
      if (linked || (await sendBegan(platform.db, key))) await sendOnce({ platform, kit, conversation }, { accountId, key, botId, chatId }, send)
      else await send()
    } catch (error) {
      const refused = error instanceof TelegramError && error.definite && error.status !== null
      const isOver = error instanceof TelegramError && error.retryAfterMs !== null ? message.waits + 1 >= MAX_SAY_WAITS : message.attempt >= MAX_SAY_ATTEMPTS
      if ((refused && error.status !== 429) || isOver) {
        platform.log.warn('channels.telegram_say_dropped', { botId, what, status: error instanceof TelegramError ? error.status : null })
        await giveUp({ platform, conversation }, { accountId, key }, refused ? 'refused' : 'lost_contact')
        return
      }
      throw error
    }
  })
}
