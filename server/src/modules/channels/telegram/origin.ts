import type { Origin } from '../channel.ts'
import type { TelegramMessage } from './telegram.ts'

const TYPED = new Set(['message_id', 'from', 'chat', 'date', 'text', 'entities', 'link_preview_options', 'reply_to_message'])

export function originOf(message: TelegramMessage): Origin {
  return message.text !== undefined && Object.keys(message.raw).every(field => TYPED.has(field)) ? 'own' : 'outside'
}

const FORWARDED = ['forward_origin', 'forward_date', 'forward_from', 'forward_from_chat', 'forward_sender_name']
const QUOTED = ['quote', 'external_reply']
const BLOCKQUOTE = new Set(['blockquote', 'expandable_blockquote'])

type Mark = { type?: unknown; offset?: unknown; length?: unknown }

export function saysNothingOwn({ raw, text, caption }: TelegramMessage): boolean {
  const has = (field: string) => raw[field] !== undefined
  if (FORWARDED.some(has)) return true
  const marks = raw[text === undefined ? 'caption_entities' : 'entities']
  const quotes = (Array.isArray(marks) ? (marks as Mark[]) : []).filter(mark => BLOCKQUOTE.has(String(mark?.type)))
  if (!quotes.length && !QUOTED.some(has)) return false
  const said = text ?? caption ?? ''
  const own = [...Array(said.length).keys()].filter(at => !quotes.some(({ offset, length }) => at >= Number(offset) && at < Number(offset) + Number(length))).map(at => said[at]).join('')
  return !own.replace(/^\s*\/new(?:@\w+)?(?=\s|$)/i, '').trim()
}
