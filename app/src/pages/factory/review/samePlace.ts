import type { PageShot } from '../../../../../shared/index.ts'

type Measured = Pick<PageShot, 'height' | 'marks'>

export function samePlace(y: number, from: Measured, to: Measured): number {
  if (from === to) return y
  const pairs: [number, number][] = [[0, 0]]
  if (from.marks.length === to.marks.length) {
    for (const [i, a] of from.marks.entries()) {
      const b = to.marks[i]
      const [lastA, lastB] = pairs.at(-1)!
      if (a !== null && b != null && a > lastA && b > lastB && a < from.height && b < to.height) pairs.push([a, b])
    }
  }
  pairs.push([from.height, to.height])
  const end = Math.max(1, pairs.findIndex(([a]) => a >= y))
  const [[a0, b0], [a1, b1]] = [pairs[end - 1]!, pairs[end]!]
  return b0 + (b1 - b0) * Math.min(1, (y - a0) / (a1 - a0))
}
