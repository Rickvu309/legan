import type { Origin } from '../channel.ts'
import type { TelegramMessage } from './telegram.ts'

const TYPED = new Set(['message_id', 'from', 'chat', 'date', 'text', 'entities', 'link_preview_options', 'reply_to_message'])

const BLOCKQUOTE = new Set(['blockquote', 'expandable_blockquote'])

const quotes = (raw: TelegramMessage['raw']): boolean => {
  const marks: unknown = raw['entities']
  return Array.isArray(marks) && marks.some((mark: { type?: unknown } | null) => BLOCKQUOTE.has(String(mark?.type)))
}

export function originOf(message: TelegramMessage): Origin {
  return message.text !== undefined && Object.keys(message.raw).every(field => TYPED.has(field)) && !quotes(message.raw) ? 'own' : 'outside'
}
