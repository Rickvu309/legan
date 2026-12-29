export type RangeStep = 1 | -1 | 'first' | 'last'

type Range = { ids: readonly string[]; selected: ReadonlySet<string>; anchor: string | null; current: string }

export function extendRange({ ids, selected, anchor, current }: Range, step: RangeStep): { selected: Set<string>; anchor: string; focus: string } {
  const next = new Set(selected)
  const at = ids.indexOf(current)
  const kept = selected.has(current) && anchor !== null && ids.includes(anchor)
  const start = kept ? anchor : current
  const toEdge = step === 'first' || step === 'last'
  if (!kept && !toEdge) return { selected: next.add(current), anchor: start, focus: current }
  const last = ids.length - 1
  const to = step === 'first' ? 0 : step === 'last' ? last : Math.min(last, Math.max(0, at + step))
  const from = ids.indexOf(start)
  const span = (end: number) => ids.slice(Math.min(from, end), Math.max(from, end) + 1)
  for (const id of span(at)) next.delete(id)
  for (const id of span(to)) next.add(id)
  return { selected: next, anchor: start, focus: ids[to]! }
}
