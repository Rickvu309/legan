export type Range = [start: number, end: number]

export function renderedIndexes(count: number, [start, end]: Range, pinned: readonly number[]): number[] {
  const set = new Set<number>()
  for (let i = start; i < Math.min(end, count); i++) set.add(i)
  for (const i of pinned) if (i >= 0 && i < count) set.add(i)
  return [...set].sort((a, b) => a - b)
}
