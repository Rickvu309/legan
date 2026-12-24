import type { Origin } from '../channel.ts'
import type { TelegramMessage } from './telegram.ts'

const TYPED = new Set(['message_id', 'from', 'chat', 'date', 'text', 'entities', 'link_preview_options', 'reply_to_message'])

export function originOf(message: TelegramMessage): Origin {
  return message.text !== undefined && Object.keys(message.raw).every(field => TYPED.has(field)) ? 'own' : 'outside'
}
