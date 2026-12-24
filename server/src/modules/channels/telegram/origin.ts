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

const FORWARDED = ['forward_origin', 'forward_date', 'forward_from', 'forward_from_chat', 'forward_sender_name']

type Mark = { type?: unknown; offset?: unknown; length?: unknown } | null

export function wordsBesideTheirs({ raw, text, caption }: TelegramMessage): string | null {
  if (FORWARDED.some(field => raw[field] !== undefined)) return ''
  const marks: unknown = raw[text === undefined ? 'caption_entities' : 'entities']
  const blocks = (Array.isArray(marks) ? (marks as Mark[]) : []).filter(mark => BLOCKQUOTE.has(String(mark?.type)))
  if (!blocks.length) return null
  const letters = (text ?? caption ?? '').split('')
  for (const mark of blocks) letters.fill('', Number(mark?.offset), Number(mark?.offset) + Number(mark?.length))
  return letters.join('').trim()
}
