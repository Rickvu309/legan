import type { Slide, SlideTable } from '../../../../../shared/index.ts'

export function withSlideBack(slides: readonly Slide[], removed: Slide, { after, at }: { after: string | undefined; at: number }): Slide[] {
  if (slides.some(s => s.id === removed.id)) return [...slides]
  const before = slides.findIndex(s => s.id === after)
  const to = after === undefined ? 0 : before < 0 ? Math.min(at, slides.length) : before + 1
  return [...slides.slice(0, to), removed, ...slides.slice(to)]
}

const wide = (cells: readonly string[], width: number) => Array.from({ length: width }, (_, i) => cells[i] ?? '')

export function withRowsBack(slides: readonly Slide[], keptId: string, moved: Slide): Slide[] | null {
  const kept = slides.find(s => s.id === keptId), next = slides.find(s => s.id === moved.id)
  if (!kept?.table || !next?.table) return null
  const width = Math.max(kept.table.columns.length, next.table.columns.length)
  const then = wide(moved.table!.columns, width), here = wide(kept.table.columns, width), there = wide(next.table.columns, width)
  const columns = here.map((heading, i) => heading === then[i] ? there[i]! : heading)
  const table: SlideTable = { columns, rows: [...kept.table.rows, ...next.table.rows].map(row => wide(row, width)) }
  const stays = next.title !== moved.title || next.source !== moved.source || there.some((heading, i) => heading !== then[i] && heading !== columns[i])
  const notes = stays ? kept.notes : [kept.notes, next.notes].filter(Boolean).join('\n')
  return slides.flatMap(s => {
    if (s.id === kept.id) return [{ ...kept, notes, table }]
    if (s.id !== next.id) return [s]
    return stays ? [{ ...next, table: { columns: next.table!.columns, rows: [next.table!.columns.map(() => '')] } }] : []
  })
}
