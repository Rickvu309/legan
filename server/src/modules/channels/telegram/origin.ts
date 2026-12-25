import { whole } from '../../../platform/index.ts'
import type { Origin } from '../channel.ts'
import type { TelegramMessage } from './telegram.ts'

const TYPED = new Set(['message_id', 'from', 'chat', 'date', 'text', 'entities', 'link_preview_options', 'reply_to_message'])
const FORWARDED = ['forward_origin', 'forward_date', 'forward_from', 'forward_from_chat', 'forward_sender_name']
const QUOTED = ['quote', 'external_reply']
const BLOCKQUOTE = new Set(['blockquote', 'expandable_blockquote'])

type Mark = { type?: unknown; offset?: unknown; length?: unknown } | null

export type Voice = { origin: 'own'; bare: false } | { origin: 'outside'; bare: boolean }

export function voiceOf({ raw, text, reply_to_message: repliedTo }: TelegramMessage): Voice {
  const has = (field: string) => raw[field] !== undefined
  const marks = raw[text === undefined ? 'caption_entities' : 'entities']
  const quotes = (Array.isArray(marks) ? (marks as Mark[]) : []).filter(mark => BLOCKQUOTE.has(String(mark?.type)))
  if (text !== undefined && !quotes.length && Object.keys(raw).every(field => TYPED.has(field))) return { origin: 'own', bare: false }
  if (FORWARDED.some(has)) return { origin: 'outside', bare: true }
  if (repliedTo?.from?.is_bot || (!quotes.length && !QUOTED.some(has))) return { origin: 'outside', bare: false }
  const said = String(raw[text === undefined ? 'caption' : 'text'] ?? '')
  const own = [...Array(said.length).keys()].filter(at => !quotes.some(mark => at >= Number(mark?.offset) && at < Number(mark?.offset) + Number(mark?.length))).map(at => said[at]).join('')
  return { origin: 'outside', bare: !whole(own).replace(/^\s*\/new(?:@\w+)?(?=\s|$)/i, '').trim() }
}

export const originOf = (message: TelegramMessage): Origin => voiceOf(message).origin
