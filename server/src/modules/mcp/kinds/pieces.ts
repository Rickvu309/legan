import { createHash } from 'node:crypto'
import { cut, HttpError, ToolRefused } from '../../../platform/index.ts'
import { oneLine } from '../names.ts'
import { fitted, lengthOf, ROOM } from '../answers.ts'
import type { Span } from '../served.ts'
import type { ReadAnswer } from '../types.ts'
import { factLine, fenced, lineOf, shownFact, type Fact } from './facts.ts'

type Data = Readonly<Record<string, unknown>>

export type Part = { key: string; line: string; text: string; outside: boolean; data: Data; from?: string | null }

export type Whole = { kind: string; id: string; title: string; status: string | null; rev: number | null; outside: boolean; facts: Readonly<Record<string, Fact>>; parts: readonly Part[]; served?(span: Span): Promise<void> }

export type Piece = ReadAnswer & { rev: number | null; outside: boolean }

const LEAST = 1_000
const LONGEST_TITLE = 2_000
const JOINTS = 200
const PLACE = /^(\d+|-)\.(\d+)\.([0-9a-f]{8})\.(.+)$/s
const MOVED = 'This has changed, or it has no such place. Read it again from the start.'

export const linkPart = (part: string, { id, status, title, outside }: { id: string; status: string | null; title: string; outside: boolean }): Part =>
  ({ key: `${part} ${id}`, line: lineOf(`${part[0]?.toUpperCase()}${part.slice(1)} ${id}`, status), text: oneLine(title, LONGEST_TITLE), outside, data: { part, id, status: shownFact(status) } })

export async function textIn<T>(make: () => Promise<T>, none: T): Promise<{ made: T; note?: string }> {
  try {
    return { made: await make() }
  } catch (error) {
    if (error instanceof HttpError) return { made: none, note: error.message }
    throw error
  }
}

const signOf = (text: string): string => createHash('sha256').update(text).digest('hex').slice(0, 8)

const placeOf = (rev: number | null, { key, text }: Part, offset: number): string => `${rev ?? '-'}.${offset}.${signOf(text)}.${key}`

function startOf({ rev, parts }: Whole, from: string | null): { at: number; offset: number } {
  if (from === null) return { at: 0, offset: 0 }
  const [, known, offset, sign, key] = PLACE.exec(from) ?? []
  const at = parts.findIndex(part => part.key === key)
  const part = parts[at]
  if (!part || known !== String(rev ?? '-') || (Number(offset) > 0 && sign !== signOf(part.text))) throw new ToolRefused(MOVED)
  return { at, offset: Number(offset) }
}

function spanOf({ title, parts }: Whole, start: { at: number; offset: number }, end: { at: number; offset: number } | null): Span {
  const ends = parts.reduce<number[]>((sums, { text }) => [...sums, (sums.at(-1) ?? 0) + text.length + 1], [1])
  const placed = ({ at, offset }: { at: number; offset: number }) => (at || offset ? ends[at]! + offset : 0)
  const total = ends.at(-1)!
  return { sign: signOf(JSON.stringify([title, ...parts.map(({ key, text }) => [key, text])])), starts: placed(start), ends: end ? placed(end) : total, total }
}

export function pieceOf(whole: Whole, from: string | null): Piece {
  const { kind, id, status, rev, outside, parts } = whole
  const title = cut(whole.title, LONGEST_TITLE)
  const { at, offset } = startOf(whole, from)
  const head = [lineOf(kind, { id }, status, rev === null ? null : { own: `revision ${rev}` }), fenced(oneLine(title, LONGEST_TITLE), outside), ...Object.entries(whole.facts).map(([name, fact]) => factLine(name, fact))].join('\n')
  const facts = { kind, id, title, status: shownFact(status), rev, outside, ...Object.fromEntries(Object.entries(whole.facts).map(([name, fact]) => [name, shownFact(fact)])) }
  const texts = [head]
  const shown: Data[] = []
  let size = lengthOf(head) + lengthOf(facts) + JOINTS
  let left: { at: number; offset: number } | null = null
  for (const [n, part] of parts.slice(at).entries()) {
    const start = n ? 0 : offset
    const rest = part.text.slice(start)
    const sender = part.from && !start ? `From ${part.from}\n\n` : ''
    const around = lengthOf(part.line) + lengthOf(part.data) + lengthOf(sender) + JOINTS
    const isWhole = size + around + 2 * lengthOf(rest) <= ROOM
    const room = Math.floor((ROOM - size - around) / 2)
    if (!isWhole && shown.length && room < LEAST) {
      left = { at: at + n, offset: start }
      break
    }
    const text = isWhole ? rest : fitted(rest, Math.max(room, LEAST))
    size += around + 2 * lengthOf(text)
    texts.push(`${part.line}\n${fenced(sender + text, part.outside)}`)
    shown.push({ ...part.data, outside: part.outside, text })
    if (isWhole) continue
    left = { at: at + n, offset: start + text.length }
    break
  }
  const next = left && placeOf(rev, parts[left.at]!, left.offset)
  if (next && whole.kind !== 'requirement') texts.push(`There is more. Read ${id} again with from ${JSON.stringify(next)}.`)
  return { rev, outside, text: texts.join('\n\n'), data: { ...facts, parts: shown, ...(next && whole.kind !== 'requirement' && { from: next }) }, ...(whole.served && { served: () => whole.served!(spanOf(whole, { at, offset }, left)) }) }
}
