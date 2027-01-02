import { cut } from '../../platform/index.ts'
import { because } from './whyEnded.ts'
import type { Refusal } from './workText.ts'

const WHY_CHARS = 300

const STOPPED: Readonly<Record<string, string>> = {
  chat_stopped: 'The chat that received the work was stopped.',
  with_main: 'The chat that gave the work was stopped.',
  taken_back: 'The agent took the work back.',
  talk_stopped: 'You stopped the talk.',
}

const REFUSED: Readonly<Record<Refusal | 'plan_limit' | 'not_held' | 'not_sent', string>> = {
  subagents_off: 'Sub-agents were turned off.',
  only_named: 'Your settings let agents use only the chats that you name with @.',
  not_agreed: 'You have to agree first, and there was no yes to this.',
  said_no: 'You said no to this chat.',
  mark_unseen: 'A file of this message now holds text from someone else, so Legan didn’t send it.',
  chat_closed: 'The chat that asked may no longer use that chat.',
  chat_deleted: 'That chat was deleted.',
  files_closed: 'One of its files was deleted or is private now.',
  costs: 'Its AI may cost money for each use, and you didn’t name that chat with @.',
  not_for_work: 'That chat takes no work from other chats.',
  not_held: 'Its AI can’t take text from someone else yet.',
  not_sent: 'Legan couldn’t send it there.',
  plan_limit: 'Its AI account has reached its limit.',
}

const toYou = (text: string): string => text.replace(/\bthe person has to\b/gi, 'you have to').replace(/\bthe person\b/gi, 'you').replace(/(^|[.] )(\p{Ll})/gu, (_, start: string, letter: string) => start + letter.toUpperCase())

export function whyFor(reason: string | null, error: string | null): string | null {
  if (reason !== null && Object.hasOwn(STOPPED, reason)) return STOPPED[reason]!
  if (reason !== null && Object.hasOwn(REFUSED, reason)) return REFUSED[reason as keyof typeof REFUSED]
  const known = because(reason)
  if (known) return `${toYou(known)}.`
  return error?.trim() ? cut(error.trim(), WHY_CHARS) : null
}
