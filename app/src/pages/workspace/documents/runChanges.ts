import type { Block, DocumentVersion } from '../../../../../shared/index.ts'
import type { AnySlide } from './anySlide.ts'
import { changeCount, diffBlocks, diffWords } from './docDiff.ts'

type RunSpan = { run: string | null; after: DocumentVersion; before: DocumentVersion | null; current: boolean; kept?: boolean }

type SlideEntry = { kind: 'added' | 'same' | 'changed' | 'removed'; slide: AnySlide }

type Entry = { kind: string; slide: AnySlide; block?: undefined } | { kind: string; block: Block; slide?: undefined }

type Anchor = { id: string; edge: 'start' | 'end' }

type RemovedStep = { kind: 'removed'; anchor: Anchor | null; items: (AnySlide | Block)[]; id?: undefined; entry?: undefined }

type EntryStep<E> = E extends { kind: infer K } ? { kind: Exclude<K, 'removed' | 'same'>; id: string; entry: E; anchor?: undefined; items?: undefined } : never

type WordPart = ReturnType<typeof diffWords>[number]

type BlockEntry = ReturnType<typeof diffBlocks>[number]

const appliedOnly = (versions: DocumentVersion[] | null | undefined): DocumentVersion[] => (Array.isArray(versions) ? versions : []).filter(v => v && Number.isInteger(v.n) && v.applied !== false).toSorted((a, b) => b.n - a.n)

export function runSpan(versions: DocumentVersion[] | null | undefined, n: number | null = null): RunSpan | null {
  const applied = appliedOnly(versions)
  const kept = n == null ? null : (Array.isArray(versions) ? versions : []).find(v => v && v.n === n && v.applied === false)
  if (kept) return applied.length ? { run: kept.run ?? null, after: kept, before: applied[0]!, current: false, kept: true } : null
  const after = n == null ? applied.find(v => v.reason === 'agent' && v.run) : applied.find(v => v.n === n && v.run)
  if (!after) return null
  const first = Math.min(...applied.filter(v => v.run === after.run).map(v => v.n))
  const before = applied.find(v => v.n < first) ?? null
  return { run: after.run, after, before, current: applied[0]!.n === after.n }
}

const slideKey = (slide: AnySlide | undefined): string => JSON.stringify(slide)

export function diffSlides(before: readonly AnySlide[] = [], after: readonly AnySlide[] = []): SlideEntry[] {
  const old = new Map(before.map(s => [s.id, s]))
  const kept = new Set(after.map(s => s.id))
  const out = after.map((slide): SlideEntry => ({
    kind: !old.has(slide.id) ? 'added' : slideKey(old.get(slide.id)) === slideKey(slide) ? 'same' : 'changed',
    slide,
  }))
  let anchor: string | null = null
  const removedAfter = new Map<string | null, SlideEntry[]>()
  for (const slide of before) {
    if (kept.has(slide.id)) { anchor = slide.id; continue }
    const list = removedAfter.get(anchor) ?? []
    list.push({ kind: 'removed', slide })
    removedAfter.set(anchor, list)
  }
  return [
    ...(removedAfter.get(null) ?? []),
    ...out.flatMap(entry => [entry, ...(removedAfter.get(entry.slide.id) ?? [])]),
  ]
}

export function runEntries(kind: string, before: readonly AnySlide[] | readonly Block[], after: readonly AnySlide[] | readonly Block[]): (SlideEntry | BlockEntry)[] {
  return kind === 'deck' ? diffSlides(before as readonly AnySlide[], after as readonly AnySlide[]) : diffBlocks(before as readonly Block[], after as readonly Block[])
}

export const markedIds = (entries: readonly Entry[] | null | undefined): Set<string> => new Set((entries ?? [])
  .filter(e => e.kind === 'changed' || e.kind === 'added' || e.kind === 'moved')
  .map(e => (e.slide ?? e.block).id)
  .filter(Boolean))

export { changeCount }

const idOf = (entry: Entry): string => (entry.slide ?? entry.block).id

export function reviewSteps<E extends Entry>(entries: readonly E[] | null | undefined, present: ReadonlySet<string> | null = null): (RemovedStep | EntryStep<E>)[] {
  const steps: (RemovedStep | EntryStep<E>)[] = []
  let gone: (AnySlide | Block)[] = []
  let last: string | null = null
  const place = (anchor: Anchor | null) => {
    if (gone.length) steps.push({ kind: 'removed', anchor, items: gone })
    gone = []
  }
  for (const entry of entries ?? []) {
    if (entry.kind === 'removed') { gone.push(entry.slide ?? entry.block); continue }
    const id = idOf(entry)
    if (present && !present.has(id)) continue
    place({ id, edge: 'start' })
    if (entry.kind !== 'same') steps.push({ kind: entry.kind, id, entry } as EntryStep<E>)
    last = id
  }
  place(last == null ? null : { id: last, edge: 'end' })
  return steps
}

const lead = (text: string): string => text.match(/^[\s\p{P}]*/u)![0]
const tail = (text: string): string => text.match(/(?<![\s\p{P}])[\s\p{P}]*$/u)![0]

export function insertedSpans(parts: readonly WordPart[]): [number, number][] {
  const spans: [number, number][] = []
  let pos = 0
  parts.forEach((part, i) => {
    if (part.kind === 'del') return
    if (part.kind === 'ins') {
      const old = parts[i - 1]?.kind === 'del' ? parts[i - 1]!.text : ''
      const head = lead(part.text), end = tail(part.text)
      const keepHead = old && lead(old) === head ? head.length : head.match(/^\s*/)![0].length
      const keepEnd = old && tail(old) === end ? end.length : end.match(/(?<!\s)\s*$/)![0].length
      const start = pos + keepHead, stop = pos + part.text.length - keepEnd
      if (stop > start) spans.push([start, stop])
    }
    pos += part.text.length
  })
  return spans
}

export const stepCount = (entries: readonly Entry[] | null | undefined): number => reviewSteps(entries).length

export const changesText = (n: number): string => (n === 1 ? '1 change' : `${n} changes`)

export const REVIEWED_PREFIX = 'legan.reviewed.'

export const reviewedKey = (documentId: string): string => REVIEWED_PREFIX + documentId

export function parseReviewed(raw: string | null | undefined): number {
  const n = Number(raw)
  return raw != null && Number.isInteger(n) && n > 0 ? n : 0
}

export function overflowKeys(keys: readonly string[], keep: string, limit: number = 500): string[] {
  const ours = keys.filter(k => k.startsWith(REVIEWED_PREFIX) && k !== keep)
  return ours.slice(0, Math.max(0, ours.length - (limit - 1)))
}
