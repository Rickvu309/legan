import { cut, type RunId } from '../../platform/index.ts'
import { MOST_ROUNDS } from './limits.ts'

export type Point = { number: number; text: string }
export type Verdict = { isAgreed: boolean; points: readonly Point[] }
export type Round = { run: RunId; verdict: Verdict | null; forgets?: ReadonlySet<RunId> }
export type Standing = { is: 'new' | 'open' | 'agreed' | 'undecided'; round: number; last: RunId | null; points: readonly Point[]; open: { run: RunId; points: readonly Point[] } | null; stuck: readonly number[]; next: number }

const MOST_POINTS = 30
const POINT_CHARS = 1_000
const AGREED = /^(\*\*|__)?agreed\.?\1\.?$/i
const HEADING = /^[\s>#*_`-]*open points\b[\s*_`]*:?[\s*_`]*(.*)$/i
const NONE = /^(?:none|nothing)[\s.*_`]*$/i
const NUMBERED = /^(\s*)(?:[-*]\s+)?(?:\*\*|__)?(\d{1,3})[.)](?:\*\*|__)?\s+(\S.*)$/

type Line = { text: string; at: number }

function linesOf(text: string): Line[] {
  let at = 0
  return text.split('\n').map(line => {
    const found = { text: line.replace(/\r$/, ''), at }
    at += line.length + 1
    return found
  })
}

const headingIn = (lines: readonly Line[]): number => lines.findLastIndex(({ text }) => {
  const rest = HEADING.exec(text)?.[1]
  return rest !== undefined && !NONE.test(rest)
})

const isAgreement = (lines: readonly Line[]): boolean => AGREED.test(lines.findLast(({ text }) => text.trim())?.text.trim() ?? '')

function pointsIn(lines: readonly string[]): Point[] {
  const points = new Map<number, string>()
  let [current, indent]: [number | null, number] = [null, 0]
  for (const line of lines) {
    const found = NUMBERED.exec(line)
    if (found && (current === null || found[1]!.length <= indent)) {
      if (current === null) indent = found[1]!.length
      current = Number(found[2])
      points.set(current, [points.get(current), found[3]!].filter(Boolean).join('\n'))
    } else if (current !== null && line.trim()) points.set(current, `${points.get(current)}\n${line.trim()}`)
  }
  return [...points].slice(0, MOST_POINTS).map(([number, text]) => ({ number, text: cut(text.trim(), POINT_CHARS) }))
}

export function verdictIn(text: string): Verdict {
  const lines = linesOf(text)
  const heading = headingIn(lines)
  if (heading < 0) return { isAgreed: isAgreement(lines), points: [] }
  return { isAgreed: false, points: pointsIn([HEADING.exec(lines[heading]!.text)![1]!, ...lines.slice(heading + 1).map(line => line.text)]) }
}

export function wordsBefore(text: string): string {
  const { isAgreed, points } = verdictIn(text)
  if (!isAgreed && !points.length) return text.trim()
  const lines = linesOf(text)
  const end = isAgreed ? lines.findLastIndex(line => line.text.trim()) : headingIn(lines)
  return text.slice(0, lines[end]!.at).trim()
}

export function standingOf(rounds: readonly Round[]): Standing {
  const answered = rounds.flatMap(({ run, verdict, forgets }) => (verdict ? [{ run, verdict, forgets }] : []))
  const last = answered.at(-1)
  const next = 1 + Math.max(0, ...answered.flatMap(({ verdict }) => verdict.points.map(({ number }) => number)))
  if (!last) return { is: 'new', round: 0, last: null, points: [], open: null, stuck: [], next }
  const { isAgreed, points } = last.verdict
  const listed = answered.filter(({ verdict }) => verdict.points.length > 0)
  const before = listed.findLast(({ run }) => run !== last.run)
  const known = before && !last.forgets?.has(before.run) ? before : undefined
  const given = new Set(known?.verdict.points.map(({ number }) => number))
  const newest = isAgreed ? undefined : points.length ? last : known
  const stuck = points.flatMap(({ number }) => (given.has(number) ? [number] : []))
  const isOver = answered.length >= MOST_ROUNDS || stuck.length > 0
  return { is: isAgreed ? 'agreed' : isOver ? 'undecided' : 'open', round: answered.length, last: last.run, points, open: newest ? { run: newest.run, points: newest.verdict.points } : null, stuck, next }
}

const GAP = '\n[…]\n'

export function withItsEnd(text: string, max: number): string {
  if (text.length <= max) return text
  const lines = linesOf(text)
  const heading = headingIn(lines)
  const from = heading >= 0 ? lines[heading]!.at : lines.findLast(line => line.text.trim())?.at ?? 0
  const end = cut(text.slice(from), Math.floor(max * 0.7))
  const start = max - end.length - GAP.length
  return start > 0 && from > start ? `${cut(text, start)}${GAP}${end}` : cut(text, max)
}
