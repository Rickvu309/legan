type Data = Record<string, unknown>

const isData = (value: unknown): value is Data => typeof value === 'object' && value !== null && !Array.isArray(value)

const wholeText = (text: string) => text.toWellFormed().replaceAll('\0', '')

export const nfc = (text: string): string => text.replace(/\p{M}(?<=\p{M}{31})/gu, '').normalize('NFC')

const isPlain = (value: unknown): value is Data => isData(value) && [Object.prototype, null].includes(Object.getPrototypeOf(value))

export const cut = (text: string, max: number): string => text.slice(0, max).replace(/[\uD800-\uDBFF]$/, '')

export function whole<T>(value: T): T
export function whole(value: unknown): unknown {
  if (typeof value === 'string') return wholeText(value)
  if (Array.isArray(value)) return value.map(inner => whole(inner))
  return isPlain(value) ? Object.fromEntries(Object.entries(value).map(([key, inner]) => [wholeText(key), whole(inner)])) : value
}
