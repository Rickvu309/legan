import type { ChangeEntry } from './entries.ts'

export const ROW = 20
export const HUNK_HEAD = 24
export const HUNK_GAP = 4
export const CODE_PAD = 4
export const CODE_FOOT = 12
export const NARROW = 560
const GAP = 8
const EDGE = 1

export type EntryLayout = {
  open: boolean
  height: number
  head: number
  note: number
  paths: string[]
  code: number
  hunkTops: number[]
}

export type ChangesLayout = { narrow: boolean; tops: number[]; entries: EntryLayout[]; height: number; rows: number }

function pathRows({ path, from }: ChangeEntry, width: number, narrow: boolean): string[] {
  const room = (width - (narrow ? 60 : 230)) / 7.3
  const shown = path.length + (from ? from.length + 3 : 0)
  if (shown <= room) return []
  return from ? ['From ' + from, 'To ' + path] : [path]
}

function layoutEntry(entry: ChangeEntry, open: boolean, width: number, narrow: boolean): EntryLayout {
  const head = narrow ? 56 : 36
  const note = narrow ? 56 : 36
  const shut: EntryLayout = { open: false, height: head + EDGE, head, note, paths: [], code: 0, hunkTops: [] }
  if (!open || entry.shown === 'waiting') return shut
  const paths = pathRows(entry, width, narrow)
  const hunkTops: number[] = []
  let at = CODE_PAD + paths.length * ROW + (paths.length ? HUNK_GAP : 0)
  for (const hunk of entry.hunks) {
    hunkTops.push(at)
    at += HUNK_HEAD + hunk.lines.length * ROW + HUNK_GAP
  }
  const code = paths.length || entry.hunks.length ? at + CODE_FOOT : 0
  const notes = entry.notes.length + (entry.cut && entry.hunks.length ? 1 : 0)
  return { ...shut, open: true, height: head + EDGE + notes * note + code, paths, code, hunkTops }
}

export function layoutChanges(entries: readonly ChangeEntry[], isOpen: (entry: ChangeEntry) => boolean, width: number): ChangesLayout {
  const narrow = width < NARROW
  const tops: number[] = []
  let at = 0, rows = 0
  const placed = entries.map(entry => {
    const layout = layoutEntry(entry, isOpen(entry), width, narrow)
    tops.push(at)
    at += layout.height + GAP
    if (layout.open) rows += entry.lines + entry.hunks.length
    return layout
  })
  return { narrow, tops, entries: placed, height: Math.max(0, at - GAP), rows }
}

export function lastAtOrBefore(tops: readonly number[], at: number): number {
  let low = 0, high = tops.length
  while (low < high) {
    const middle = (low + high) >> 1
    if (tops[middle]! <= at) low = middle + 1
    else high = middle
  }
  return low - 1
}
