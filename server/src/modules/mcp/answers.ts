import { createCipheriv, createDecipheriv, createHmac, randomBytes } from 'node:crypto'
import { cut, ToolRefused } from '../../platform/index.ts'

export type Answer = {
  text: string
  data: Readonly<Record<string, unknown>>
  page?: { total: number; next: string | null }
}

export type Sent = {
  content: [{ type: 'text'; text: string }]
  structuredContent?: Readonly<Record<string, unknown>>
  isError?: true
}

type Shown = { text: string; data: Readonly<Record<string, unknown>> }

export type Listing<T> = readonly T[] | ((last: string | null) => { rows: readonly T[]; from: number })

export type Page = <T>(listing: Listing<T>, idOf: (row: T) => string, show: (row: T) => Shown | Promise<Shown>, most?: number) => Promise<{ answer: Answer; shown: readonly T[] }>

const MOST = 40_000
const SPARE = 4_000
export const ROOM = MOST - SPARE
const LONGEST_CURSOR = 2_000
const CUT = '\n\nThis answer was too long and was cut here. Ask for less at a time.'

export const lengthOf = (value: unknown): number => JSON.stringify(value).length

const packed = (text: string, structuredContent?: Sent['structuredContent']): Sent => ({ content: [{ type: 'text', text }], ...(structuredContent && { structuredContent }) })

export function fitted(text: string, most: number): string {
  let [fits, tooMany] = [0, Math.min(text.length, most) + 1]
  while (tooMany - fits > 1) {
    const middle = Math.floor((fits + tooMany) / 2)
    if (lengthOf(text.slice(0, middle)) - 2 <= most) fits = middle
    else tooMany = middle
  }
  return cut(text, fits)
}

export function sentOf({ text, data, page }: Answer): { sent: Sent; isWhole: boolean } {
  const whole = packed(text, { ...data, ...page })
  if (lengthOf(whole) <= MOST) return { sent: whole, isWhole: true }
  const kept = [{ ...data, ...page, cut: true }, { ...page, cut: true }].find(one => lengthOf(packed(CUT, one)) <= ROOM) ?? { cut: true }
  return { sent: packed(fitted(text, MOST - lengthOf(packed(CUT, kept))) + CUT, kept), isWhole: false }
}

export const refusal = (text: string): Sent => ({ ...packed(fitted(text, ROOM)), isError: true })

export function createPages(secret: string | undefined) {
  const key = secret ? createHmac('sha256', secret).update('legan.mcp.cursor.v1').digest() : randomBytes(32)

  function seal(place: readonly [number, string], about: Buffer): string {
    const iv = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', key, iv).setAAD(about)
    return Buffer.concat([iv, cipher.update(JSON.stringify(place)), cipher.final(), cipher.getAuthTag()]).toString('base64url')
  }

  function open(cursor: string, about: Buffer): [number, string] {
    try {
      const bytes = Buffer.from(cursor.slice(0, LONGEST_CURSOR), 'base64url')
      const cipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(0, 12), { authTagLength: 16 }).setAAD(about)
      cipher.setAuthTag(bytes.subarray(-16))
      return JSON.parse(Buffer.concat([cipher.update(bytes.subarray(12, -16)), cipher.final()]).toString())
    } catch {
      throw new ToolRefused('This cursor belongs to another question. Ask again without a cursor.')
    }
  }

  return (connection: string, tool: string, { cursor, ...query }: Readonly<Record<string, unknown>>): Page => {
    const about = Buffer.from(JSON.stringify([connection, tool, query]))
    return async (listing, idOf, show, most = Infinity) => {
      const [at, last] = typeof cursor === 'string' ? open(cursor, about) : [0, null]
      const placed = () => {
        if (typeof listing === 'function') return listing(last)
        const found = last === null ? -1 : listing.findIndex(row => idOf(row) === last)
        return { rows: listing, from: found < 0 ? at : found + 1 }
      }
      const { rows, from } = placed()
      const items: Shown[] = []
      let size = 0
      for (const row of rows.slice(from, from + most * 2)) {
        const one = await show(row)
        size += lengthOf(one.text) + lengthOf(one.data) + 2
        if (items.length && size > ROOM) break
        items.push(one)
      }
      const shown = rows.slice(from, from + items.length)
      const end = from + items.length
      const final = shown.at(-1)
      const next = final !== undefined && end < rows.length ? seal([end, idOf(final)], about) : null
      return { answer: { text: items.map(({ text }) => text).join('\n'), data: { items: items.map(({ data }) => data) }, page: { total: rows.length, next } }, shown }
    }
  }
}
