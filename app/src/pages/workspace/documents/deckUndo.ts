import type { Slide, SlideTable } from '../../../../../shared/index.ts'
import { AS_LINES, SHOWS, same } from './deckSlides.ts'

export function withSlideBack(slides: readonly Slide[], removed: Slide, { after, at }: { after: string | undefined; at: number }): Slide[] {
  if (slides.some(s => s.id === removed.id)) return [...slides]
  const before = slides.findIndex(s => s.id === after)
  const to = after === undefined ? 0 : before < 0 ? Math.min(at, slides.length) : before + 1
  return [...slides.slice(0, to), removed, ...slides.slice(to)]
}

const wide = (cells: readonly string[], width: number) => Array.from({ length: width }, (_, i) => cells[i] ?? '')

function keepsColumns(now: SlideTable, then: SlideTable) {
  if (now.columns.length < then.columns.length) return false
  return then.columns.every((heading, i) => {
    if (heading && now.columns[i] === heading) return true
    if (heading && now.columns.some((other, j) => other === heading && then.columns[j] !== heading)) return false
    const values = then.rows.map(row => row[i]).filter(Boolean)
    const holds = (column: number) => now.rows.some(row => values.includes(row[column]))
    return !values.length || holds(i) || (!heading && !now.columns.some((_, j) => holds(j)))
  })
}

export function withRowsBack(slides: readonly Slide[], left: Slide, moved: Slide): Slide[] | null {
  const kept = slides.find(s => s.id === left.id), next = slides.find(s => s.id === moved.id)
  if (!kept?.table || !next?.table || !keepsColumns(kept.table, left.table!) || !keepsColumns(next.table, moved.table!)) return null
  const width = Math.max(kept.table.columns.length, next.table.columns.length)
  const then = wide(moved.table!.columns, width), here = wide(kept.table.columns, width), there = wide(next.table.columns, width)
  const columns = here.map((heading, i) => heading === then[i] ? there[i]! : heading)
  if (columns.some((heading, i) => i >= moved.table!.columns.length && heading && there[i] && heading !== there[i])) return null
  const table: SlideTable = { columns, rows: [...kept.table.rows, ...next.table.rows].map(row => wide(row, width)) }
  const stays = next.title !== moved.title || next.source !== moved.source || there.some((heading, i) => heading !== then[i] && heading !== columns[i])
  const notes = stays ? kept.notes : [kept.notes, next.notes].filter(Boolean).join('\n')
  return slides.flatMap(s => {
    if (s.id === kept.id) return [{ ...kept, notes, table }]
    if (s.id !== next.id) return [s]
    return stays ? [{ ...next, table: { columns: next.table!.columns, rows: [next.table!.columns.map(() => '')] } }] : []
  })
}

function without(lines: readonly string[], taken: readonly string[]) {
  const left = [...taken]
  return lines.filter(line => {
    const at = left.indexOf(line.trim())
    if (at < 0) return true
    left.splice(at, 1)
    return false
  })
}

const PARTS = ['chart', 'columns', 'table'] as const

export function withLayoutBack(now: Slide, before: Slide, after: Slide): Slide {
  if (now.layout !== after.layout) return now
  const shows = SHOWS[before.layout]
  const back: Slide = { ...before, title: now.title, notes: now.notes }
  const kept: string[] = []
  if (!same(now.source, after.source)) {
    if (shows.includes('source')) back.source = now.source
    else kept.push(...AS_LINES.source(now))
  }
  if (!same(now.body, after.body)) {
    const body = without(now.body.split('\n'), without(AS_LINES.body(after), AS_LINES.body(before)))
    if (shows.includes('body')) back.body = body.join('\n')
    else kept.push(...without(body, AS_LINES.body(before)).filter(line => line.trim()))
  }
  for (const part of PARTS) {
    if (same(now[part], after[part])) continue
    if (same(before[part], after[part])) Object.assign(back, { [part]: now[part] })
    else kept.push(...without(AS_LINES[part](now), AS_LINES[part](after)))
  }
  const field = shows.includes('body') ? 'body' : 'notes'
  if (kept.length) back[field] = [back[field], ...kept].filter(Boolean).join('\n')
  return back
}
