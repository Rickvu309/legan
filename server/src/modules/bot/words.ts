import { withoutAddresses } from './addresses.ts'

export const TITLE_CHARS = 120

export const tokens = (text: string): number => Math.ceil(Buffer.byteLength(text) / 3)

export const oneLine = (text: string): string => text.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\s]+/gu, ' ').trim()

export const whole = (text: string): string => text.replace(/[\uD800-\uDBFF]$/, '')

export const SUBJECT_CHARS = 150

export const short = (text: string, chars: number): string => (text.length > chars ? `${whole(text.slice(0, chars - 1)).trimEnd()}…` : text)

export const safeTitle = (title: string): string => short(oneLine(withoutAddresses(oneLine(title), () => false, '[link]')), TITLE_CHARS)

export type Item = { id: string | null; title: string; key?: string }

export const lineOf = (item: Item): string => (item.id === null ? `“${safeTitle(item.title)}”` : `${item.id} ${safeTitle(item.title)}`.trim())

export const folded = (text: string): string => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replaceAll('đ', 'd')

export const firstWords = (text: string | null): string => short(oneLine(text ?? ''), 80)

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

export const QUESTION_CLOSED = 'This question is closed already, so nothing has changed.'
export const QUESTION_EXPIRED = 'This question ran out of time, so nothing has changed. Send a new message instead.'
