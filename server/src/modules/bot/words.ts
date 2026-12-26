import { shortened } from '../../platform/index.ts'
import { withoutAddresses } from './addresses.ts'

export const TITLE_CHARS = 120
const TITLE_ROOM = 1_000

export const tokens = (text: string): number => Math.ceil(Buffer.byteLength(text) / 3)

export const oneLine = (text: string): string => text.replace(/(?:(?!(?<=[\p{Extended_Pictographic}\p{Emoji_Modifier}\uFE0F])\u200D(?=\p{Extended_Pictographic}))[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\s])+/gu, ' ').trim()

export const whole = (text: string): string => text.replace(/[\uD800-\uDBFF]$/, '')

export const SUBJECT_CHARS = 150

const withoutCommands = (text: string): string => text.replace(/(?<![\p{L}\p{N}_])\/(?=\w)/gu, '∕')

const cleanTitle = (title: string): string => withoutCommands(oneLine(withoutAddresses(oneLine(title), () => false, '[link]')))

export function safeTitle(title: string): string {
  const all = title.trim()
  if (all.length <= TITLE_ROOM) return shortened(cleanTitle(all), TITLE_CHARS)
  const start = whole(all.slice(0, TITLE_ROOM))
  const words = start.replace(/(?<!\S)\S+$/, '')
  return shortened(`${cleanTitle(words || start)}…`, TITLE_CHARS)
}

export type Item = { id: string | null; title: string; key?: string; hidden?: true }

export const lineOf = (item: Item): string => (item.id === null ? `“${safeTitle(item.title)}”` : `${item.id} ${safeTitle(item.title)}`.trim())

export const folded = (text: string): string => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replaceAll('đ', 'd')

export const firstWords = (text: string | null): string => shortened(oneLine(text ?? ''), 80)

export function fit(text: string, most: number): string {
  if (tokens(text) <= most) return text
  const ending = ' […]'
  let low = 0
  let high = text.length
  while (low < high) {
    const middle = Math.ceil((low + high) / 2)
    if (tokens(text.slice(0, middle) + ending) <= most) low = middle
    else high = middle - 1
  }
  return whole(text.slice(0, low)) + ending
}

export function clockTime(at: Date, now: Date, zone: string | null): string {
  const today = now.getTime() - at.getTime() < 20 * 60 * 60_000
  const said = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', ...(!today && { day: 'numeric', month: 'short' }), timeZone: zone ?? 'UTC' }).format(at)
  return zone ? said : `${said} UTC`
}

export const NOTHING_STOPPED = 'Nothing I can stop from here was running. Send /now to see all your work.'
export const CANT_SEND = 'I can’t send this here, because it may be about an issue that is private now. Open Legan to see it.'
export const QUESTION_DROPPED = 'I wanted to ask you something, but it may be about an issue that is private now, so I dropped the question. Open Legan to see it.'
export const QUESTION_CLOSED = 'This question is closed already, so nothing has changed.'
export const QUESTION_EXPIRED = 'This question ran out of time, so nothing has changed. Send a new message instead.'

const NO = /^(no|nope|no thanks?|no,? thank you|không|khong|ko|thôi|thoi|không cần)[\s.!]*$/iu
const YES = /^(yes|yes,? please|yep|yeah|ok|okay|sure|please do|có|co|vâng|vang|dạ|ừ|được)[\s.!]*$/iu

export function givenIn(text: string | null): 'yes' | 'no' | null {
  const said = text?.trim() ?? ''
  return NO.test(said) ? 'no' : YES.test(said) ? 'yes' : null
}

export const idsIn = (text: string): string[] => [...new Set((text.match(/[\p{L}\p{N}][\p{L}\p{N}_-]*/gu) ?? []).flatMap(token => {
  const plain = token.replace(/(?<![_-])[_-]+$/, '')
  return [token, plain, ...(/^[\p{L}\p{N}]+-\d+(?=[_-])/u.exec(plain) ?? [])]
}))].filter(id => /[\d-]/.test(id))
