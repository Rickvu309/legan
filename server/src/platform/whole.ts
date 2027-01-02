type Data = Record<string, unknown>

const isData = (value: unknown): value is Data => typeof value === 'object' && value !== null && !Array.isArray(value)

const wholeText = (text: string) => text.toWellFormed().replaceAll('\0', '')

export const nfc = (text: string): string => text.replace(/\p{M}(?<=\p{M}{31})/gu, '').normalize('NFC')

export const folded = (text: string): string => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replaceAll('đ', 'd')

const isPlain = (value: unknown): value is Data => isData(value) && [Object.prototype, null].includes(Object.getPrototypeOf(value))

const signs = new Intl.Segmenter('und', { granularity: 'grapheme' })
const LONGEST_SIGN = 100
const NEAR = 1_000

const isLow = (text: string, at: number) => /^[\uDC00-\uDFFF]/.test(text.charAt(at))
const isFlagHalf = (text: string, at: number) => text.charCodeAt(at) === 0xd83c && text.charCodeAt(at + 1) >= 0xdde6 && text.charCodeAt(at + 1) <= 0xddff

function nearStart(text: string, max: number): number {
  const near = Math.max(0, max - NEAR)
  const from = near > 0 && isLow(text, near) ? near - 1 : near
  let flags = from
  while (flags >= 2 && isFlagHalf(text, flags - 2)) flags -= 2
  return from - ((from - flags) % 4)
}

function signStart(text: string, max: number): number {
  const from = nearStart(text, max)
  const sign = signs.segment(text.slice(from, max + LONGEST_SIGN + 2)).containing(max - from)
  return sign && sign.segment.length <= LONGEST_SIGN ? from + sign.index : max
}

const withoutHalf = (text: string): string => text.replace(/[\uD800-\uDBFF]$/, '')

export function cut(text: string, max: number): string {
  const whole = text.length > max && max > 0 ? withoutHalf(text.slice(0, signStart(text, max))) : ''
  const most = text.slice(0, max)
  return whole || withoutHalf(most) || most
}

export function shortened(text: string, max: number): string {
  if (text.length <= max) return text
  let kept = ''
  for (const { segment } of signs.segment(text.slice(0, max + 1))) {
    if (kept.length + segment.length >= max) break
    kept += segment
  }
  const space = /\s/.test(text.charAt(kept.length)) ? -1 : kept.search(/\s\S*$/)
  return (space > max / 2 ? kept.slice(0, space) : kept).replace(/[\s,;:–—\-“"‘'([«]+$/u, '') + '…'
}

export function whole<T>(value: T): T
export function whole(value: unknown): unknown {
  if (typeof value === 'string') return wholeText(value)
  if (Array.isArray(value)) return value.map(inner => whole(inner))
  return isPlain(value) ? Object.fromEntries(Object.entries(value).map(([key, inner]) => [wholeText(key), whole(inner)])) : value
}
