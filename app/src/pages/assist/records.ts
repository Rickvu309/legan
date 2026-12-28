import { cutText } from '../../lib/cutText.ts'
import type { actions } from '../../shell/actions.ts'
import { norm } from './snippet.ts'

export type Finding = NonNullable<ReturnType<NonNullable<typeof actions.finding>>>

export type FoundRecord = Finding['records'][number]

export const tokens = (q: unknown): string[] => norm(q).split(/[^a-z0-9-]+/).filter(Boolean)

const FOLDED = new Map<string, string>()
export function folded(text: string): string {
  const known = FOLDED.get(text)
  if (known !== undefined) return known
  if (FOLDED.size > 20000) FOLDED.clear()
  const value = norm(text)
  FOLDED.set(text, value)
  return value
}

const squeezed = (text: string): string => folded(text).replace(/[^a-z0-9]/g, '')

export const wholeKey = (q: string): ((key: string) => boolean) => {
  const written = (text: string) => folded(text).replace(/[^a-z0-9-]/g, '')
  const typed = written(q)
  const plain = typed.includes('-') ? written : squeezed
  return key => plain(key) === typed
}

export function withKey<T extends { id?: string }>(items: readonly T[], q: string): T[] {
  if (!q.trim()) return []
  const whole = wholeKey(q)
  return items.filter(item => item.id && whole(item.id))
}

export const WHOLE_KEY = 1000
const HERE = 100

function recordScore(record: FoundRecord, toks: readonly string[], typed: string, whole: (key: string) => boolean): number {
  if (whole(record.key)) return WHOLE_KEY
  const title = folded(record.title)
  const about = folded(`${record.kind} ${record.key} ${record.place}`)
  if (toks.every(t => title.includes(t) || about.includes(t))) return toks.reduce((sum, t) => sum + (title.includes(t) ? 3 : 1), 0)
  return /^[a-z]+\d+$/.test(typed) && squeezed(record.key).startsWith(typed) ? 1 : 0
}

export function findRecords(found: Finding | null | undefined, q: string): { record: FoundRecord; score: number; whole: boolean }[] {
  const toks = tokens(q)
  if (!found || !toks.length) return []
  const typed = squeezed(q)
  const whole = wholeKey(q)
  return found.records.flatMap(record => {
    const score = recordScore(record, toks, typed, whole)
    return score ? [{ record, score: score + (record.project === found.project ? HERE : 0), whole: score === WHOLE_KEY }] : []
  }).sort((a, b) => b.score - a.score || (Date.parse(b.record.updated) || 0) - (Date.parse(a.record.updated) || 0))
}

export const several = (kind: string): string => kind === 'Feedback' ? kind : `${kind}s`

export type ProjectHit = { record: FoundRecord; line: string | null }

export const hitWords = ({ record, line }: ProjectHit): string[] => [record.key, record.kind, record.place, line ?? '']

const TEXT_FROM = 2
const TEXT_UNDER = 100
const AROUND = 28
const characters = new Intl.Segmenter(undefined, { granularity: 'grapheme' })

function placeIn(line: string, at: number): number {
  let seen = 0
  for (const { index, segment } of characters.segment(line)) if ((seen += norm(segment).length) > at) return index
  return line.length
}

function around(line: string, words: string): string {
  const found = folded(line).indexOf(words)
  const [at, end] = [placeIn(line, found), placeIn(line, found + words.length)]
  const from = Math.max(0, at - AROUND)
  const start = characters.segment(line).containing(from)?.index ?? 0
  return (start ? '…' : '') + cutText(line.slice(start), end + 2 * AROUND - from + 1).trim()
}

const closeness = (title: string, words: string): number => title === words ? 3 : title.startsWith(words) ? 2 : title.includes(words) ? 1 : 0

export function searchProject(found: Finding, q: string, kind: string | null = null, most = TEXT_UNDER): ProjectHit[] {
  const words = folded(q.trim())
  if (!words) return []
  const fits = ({ record, whole = false }: { record: FoundRecord; whole?: boolean }) => (whole || !found.project || record.project === found.project) && (!kind || record.kind === kind)
  const named = findRecords(found, q).filter(fits)
  const hits: ProjectHit[] = named
    .toSorted((a, b) => Number(b.whole) - Number(a.whole) || closeness(folded(b.record.title), words) - closeness(folded(a.record.title), words))
    .map(({ record }) => ({ record, line: null }))
  if (words.length < TEXT_FROM || hits.length >= most) return hits
  const shown = new Set(hits.map(one => one.record.id))
  for (const record of found.records) {
    if (shown.has(record.id) || !fits({ record })) continue
    const line = record.lines().find(one => folded(one).includes(words))
    if (line) hits.push({ record, line: around(line, words) })
    if (hits.length >= most) break
  }
  return hits
}

export const searchElsewhere = (found: Finding, q: string): ProjectHit[] =>
  findRecords(found, q).filter(({ record, whole }) => !whole && record.project !== found.project).map(({ record }) => ({ record, line: null }))
