type Data = Record<string, unknown>

const isData = (value: unknown): value is Data => typeof value === 'object' && value !== null && !Array.isArray(value)

const wholeText = (text: string) => text.toWellFormed().replaceAll('\0', '')

export const nfc = (text: string): string => text.replace(/\p{M}(?<=\p{M}{31})/gu, '').normalize('NFC')

const isPlain = (value: unknown): value is Data => isData(value) && [Object.prototype, null].includes(Object.getPrototypeOf(value))

export const cut = (text: string, max: number): string => text.slice(0, max).replace(/[\uD800-\uDBFF]$/, '')

const signs = new Intl.Segmenter('und', { granularity: 'grapheme' })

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
