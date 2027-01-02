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

export type Key = readonly (string | number)[]

export type Cursor = { given(): Key | null; next(place: Key): string }

export type Page = <T>(rows: readonly T[], keyOf: (row: T, last: Key | null) => Key, show: (row: T) => Shown | Promise<Shown>, most?: number) => Promise<{ answer: Answer; shown: readonly T[] }>

const MOST = 40_000
const LEAST_TEXT = 4_000
export const ROOM = MOST - LEAST_TEXT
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

const refused = (text: string, code?: string): Sent => ({ ...packed(text, code === undefined ? code : { code }), isError: true })

export const refusal = (text: string, code?: string): Sent => refused(fitted(text, MOST - lengthOf(refused('', code))), code)

function compare(one: Key, other: Key): number {
  for (const [at, part] of one.entries()) {
    const against = other[at]
    if (against === undefined || part > against) return 1
    if (part < against) return -1
  }
  return one.length - other.length
}

export function createCursors(secret: string | undefined) {
  const key = secret ? createHmac('sha256', secret).update('legan.mcp.cursor.v1').digest() : randomBytes(32)

  function seal(place: Key, about: Buffer): string {
    const iv = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', key, iv).setAAD(about)
    return Buffer.concat([iv, cipher.update(JSON.stringify(place)), cipher.final(), cipher.getAuthTag()]).toString('base64url')
  }

  function open(cursor: string, about: Buffer): Key {
    try {
      const bytes = Buffer.from(cursor, 'base64url')
      const cipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(0, 12), { authTagLength: 16 }).setAAD(about)
      cipher.setAuthTag(bytes.subarray(-16))
      return JSON.parse(Buffer.concat([cipher.update(bytes.subarray(12, -16)), cipher.final()]).toString())
    } catch {
      throw new ToolRefused('This cursor belongs to another question. Ask again without a cursor.')
    }
  }

  return (connection: string, tool: string, { cursor, ...query }: Readonly<Record<string, unknown>>): Cursor => {
    const about = Buffer.from(JSON.stringify([connection, tool, query]))
    return { given: () => (typeof cursor === 'string' ? open(cursor, about) : null), next: place => seal(place, about) }
  }
}

export function createPages(secret: string | undefined) {
  const cursors = createCursors(secret)
  return (...asked: Parameters<typeof cursors>): Page => {
    const cursor = cursors(...asked)
    return async (rows, keyOf, show, most = Infinity) => {
      const last = cursor.given()
      const ordered = rows.map(row => ({ row, place: keyOf(row, last) })).toSorted((one, other) => compare(one.place, other.place))
      if (ordered.some(({ place }, at) => at && !compare(place, ordered[at - 1]!.place))) throw new Error('Two rows of a list have the same key, so a page could end between them. End each key with the id.')
      const rest = last ? ordered.filter(({ place }) => compare(place, last) > 0) : ordered
      const answerOf = (items: readonly Shown[], next: string | null): Answer => ({ text: items.map(({ text }) => text).join('\n'), data: { items: items.map(({ data }) => data) }, page: { total: rows.length, next } })
      const items: Shown[] = []
      let size = lengthOf(sentOf(answerOf([], null)).sent)
      for (const { row, place } of rest) {
        const one = await show(row)
        size += lengthOf(one.text) + lengthOf(one.data) + 1
        if (items.length === most || (items.length && size + cursor.next(place).length > MOST)) break
        items.push(one)
      }
      const final = rest[items.length - 1]
      const next = final && items.length < rest.length ? cursor.next(final.place) : null
      return { answer: answerOf(items, next), shown: rest.slice(0, items.length).map(({ row }) => row) }
    }
  }
}
