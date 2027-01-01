import { whole } from '../../../platform/index.ts'
import type { Origin } from '../channel.ts'
import { newIn } from '../new.ts'
import type { TelegramMessage } from './telegram.ts'

const TYPED = new Set(['message_id', 'from', 'chat', 'date', 'text', 'entities', 'link_preview_options', 'reply_to_message'])
const FORWARDED = ['forward_origin', 'forward_date', 'forward_from', 'forward_from_chat', 'forward_sender_name']
const QUOTED = ['quote', 'external_reply']
const BLOCKQUOTE = new Set(['blockquote', 'expandable_blockquote'])

type Mark = { type?: unknown; offset?: unknown; length?: unknown } | null

const quotesIn = ({ raw, text }: Pick<TelegramMessage, 'raw' | 'text'>): Mark[] => {
  const marks = raw[text === undefined ? 'caption_entities' : 'entities']
  return (Array.isArray(marks) ? (marks as Mark[]) : []).filter(mark => BLOCKQUOTE.has(String(mark?.type)))
}

function beside({ raw, text }: Pick<TelegramMessage, 'raw' | 'text'>, quotes: readonly Mark[]): string {
  const said = String(raw[text === undefined ? 'caption' : 'text'] ?? '')
  return whole([...Array(said.length).keys()].filter(at => !quotes.some(mark => at >= Number(mark?.offset) && at < Number(mark?.offset) + Number(mark?.length))).map(at => said[at]).join(''))
}

const withoutNew = (said: string): string => newIn(said) ?? said.trim()

export type Voice = { origin: 'own'; bare: false } | { origin: 'outside'; bare: boolean }

export function voiceOf({ raw, text, reply_to_message: repliedTo }: TelegramMessage): Voice {
  const has = (field: string) => raw[field] !== undefined
  const quotes = quotesIn({ raw, text })
  if (text !== undefined && !quotes.length && Object.keys(raw).every(field => TYPED.has(field))) return { origin: 'own', bare: false }
  if (FORWARDED.some(has)) return { origin: 'outside', bare: true }
  if (repliedTo?.from?.is_bot || (!quotes.length && !QUOTED.some(has))) return { origin: 'outside', bare: false }
  return { origin: 'outside', bare: !withoutNew(beside({ raw, text }, quotes)) }
}

export const originOf = (message: TelegramMessage): Origin => voiceOf(message).origin

export function wordsBesideTheirs({ raw, text }: TelegramMessage): string | null {
  if ([...FORWARDED, 'via_bot'].some(field => raw[field] !== undefined)) return ''
  const quotes = quotesIn({ raw, text })
  return quotes.length ? withoutNew(beside({ raw, text }, quotes)) : null
}
