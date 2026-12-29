import type { CSSProperties } from 'react'

export const withRow = <T>(rows: readonly T[], index: number, row: T) => rows.map((r, i) => i === index ? row : r)
export const withoutRow = <T>(rows: readonly T[], index: number) => rows.filter((_, i) => i !== index)
export const withRowAt = <T>(rows: readonly T[], index: number, row: T) => [...rows.slice(0, index), row, ...rows.slice(index)]

export function movedRow<T>(rows: readonly T[], from: number, to: number) {
  const next = [...rows]
  const [row] = next.splice(from, 1)
  next.splice(to, 0, row as T)
  return next
}

const count = (text: string, mark: string) => text.split(mark).length - 1

function decimalMark(digits: string, locale: string) {
  const dots = count(digits, '.')
  const commas = count(digits, ',')
  if (dots && commas) return digits.lastIndexOf('.') > digits.lastIndexOf(',') ? '.' : ','
  if (!dots && !commas) return null
  const mark = dots ? '.' : ','
  if (dots + commas > 1) return null
  const [whole = '', part = ''] = digits.split(mark)
  if (/^[1-9]\d{0,2}$/.test(whole.replace('-', '')) && part.length === 3) return mark === (locale.startsWith('en') ? '.' : ',') ? mark : null
  return mark
}

export function numberFrom(text: string | number, locale = 'vi-VN') {
  const digits = String(text).replace(/[\s\u00a0\u202f]/g, '').replace('\u2212', '-')
  if (!/^-?[.,]*\d[\d.,]*$/.test(digits)) return null
  const decimal = decimalMark(digits, locale)
  const [whole = '', part = ''] = decimal ? digits.split(decimal) : [digits]
  if (part.includes('.') || part.includes(',')) return null
  const groups = whole.replace('-', '').split(/[.,]/)
  if (groups.length > 1 && (!/^\d{1,3}$/.test(groups[0] ?? '') || groups.slice(1).some(g => !/^\d{3}$/.test(g)))) return null
  const value = Number((whole.startsWith('-') ? '-' : '') + groups.join('') + (part ? '.' + part : ''))
  return Number.isFinite(value) ? value : null
}

const formats = new Map<string, Intl.NumberFormat>()
export function numberText(value: number, locale = 'vi-VN') {
  if (!formats.has(locale)) formats.set(locale, new Intl.NumberFormat(locale, { useGrouping: false, maximumFractionDigits: 20 }))
  return formats.get(locale)!.format(value)
}

const MOST_ROOM = 24
type AmountStyle = CSSProperties & { '--amount': string }

export function amountStyle(texts: readonly string[]): AmountStyle {
  let longest = 0
  for (const text of texts) longest = Math.max(longest, text.length)
  return { '--amount': `calc(${Math.min(MOST_ROOM, longest)} * .68 * var(--text-xs) + 2 * var(--space-2))` }
}
