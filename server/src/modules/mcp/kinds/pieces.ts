import { createHash, randomBytes } from 'node:crypto'
import { cut, ToolRefused } from '../../../platform/index.ts'
import { oneLine } from '../names.ts'
import { fitted, lengthOf, ROOM } from '../answers.ts'
import type { ReadAnswer } from '../types.ts'

type Data = Readonly<Record<string, unknown>>

export type Part = { key: string; line: string; text: string; outside: boolean; data: Data; from?: string | null }

export type Marked = { id: string; name: string; outside: boolean }

export type Whole = { kind: string; id: string; title: string; status: string | null; rev: number | null; outside: boolean; data: Data; parts: readonly Part[] }

export type Piece = ReadAnswer & { rev: number | null; outside: boolean }

const LEAST = 1_000
const LONGEST_TITLE = 2_000
const JOINTS = 200
const PLACE = /^(\d+|-)\.(\d+)\.([0-9a-f]{8})\.(.+)$/s
const MOVED = 'This has changed, or it has no such place. Read it again from the start.'

const signOf = (text: string): string => createHash('sha256').update(text).digest('hex').slice(0, 8)

export function fenced(text: string, outside: boolean, joint = '\n'): string {
  if (!outside) return text
  const id = randomBytes(8).toString('hex')
  return `<<outside ${id}>>${joint}${text}${joint}<<end of outside ${id}>>`
}

const isMarked = (value: unknown): value is Marked => typeof value === 'object' && value !== null && 'outside' in value

function factLine([name, value]: readonly [string, unknown]): string {
  if (isMarked(value)) return `${name}: ${value.id} ${fenced(value.name, value.outside, ' ')}`
  return `${name}: ${typeof value === 'string' ? oneLine(value) : JSON.stringify(value)}`
}

const placeOf = (rev: number | null, { key, text }: Part, offset: number): string => `${rev ?? '-'}.${offset}.${signOf(text)}.${key}`

function startOf({ rev, parts }: Whole, from: string | null): { at: number; offset: number } {
  if (from === null) return { at: 0, offset: 0 }
  const [, known, offset, sign, key] = PLACE.exec(from) ?? []
  const at = parts.findIndex(part => part.key === key)
  const part = parts[at]
  if (!part || known !== String(rev ?? '-') || (Number(offset) > 0 && sign !== signOf(part.text))) throw new ToolRefused(MOVED)
  return { at, offset: Number(offset) }
}

export function pieceOf(whole: Whole, from: string | null): Piece {
  const { kind, id, status, rev, outside, data, parts } = whole
  const title = cut(whole.title, LONGEST_TITLE)
  const { at, offset } = startOf(whole, from)
  const head = [[kind, id, status, rev !== null && `revision ${rev}`].filter(Boolean).join(' | '), fenced(title, outside), ...Object.entries(data).map(factLine)].join('\n')
  const facts = { kind, id, title, status, rev, outside, ...data }
  const texts = [head]
  const shown: Data[] = []
  let size = lengthOf(head) + lengthOf(facts) + JOINTS
  let next: string | null = null
  for (const [n, part] of parts.slice(at).entries()) {
    const start = n ? 0 : offset
    const rest = part.text.slice(start)
    const sender = part.from && !start ? `From ${part.from}\n\n` : ''
    const around = lengthOf(part.line) + lengthOf(part.data) + lengthOf(sender) + JOINTS
    const isWhole = size + around + 2 * lengthOf(rest) <= ROOM
    const room = Math.floor((ROOM - size - around) / 2)
    if (!isWhole && shown.length && room < LEAST) {
      next = placeOf(rev, part, start)
      break
    }
    const text = isWhole ? rest : fitted(rest, Math.max(room, LEAST))
    size += around + 2 * lengthOf(text)
    texts.push(`${part.line}\n${fenced(sender + text, part.outside)}`)
    shown.push({ ...part.data, outside: part.outside, text })
    if (isWhole) continue
    next = placeOf(rev, part, start + text.length)
    break
  }
  if (next) texts.push(`There is more. Read ${id} again with from ${JSON.stringify(next)}.`)
  return { rev, outside, text: texts.join('\n\n'), data: { ...facts, parts: shown, ...(next && { from: next }) } }
}
