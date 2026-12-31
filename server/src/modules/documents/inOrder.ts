const CELLS_MOST = 16_000_000
const [BOTH, OLD, NEW] = [0, 1, 2]

export type InOrder = { same: Map<number, number>; instead: Map<number, number> }

export function inOrder(was: readonly string[], now: readonly string[]): InOrder {
  const same = new Map<number, number>()
  const instead = new Map<number, number>()
  let first = 0
  while (first < Math.min(was.length, now.length) && was[first] === now[first]) same.set(first, first++)
  let [oldEnd, newEnd] = [was.length, now.length]
  while (oldEnd > first && newEnd > first && was[oldEnd - 1] === now[newEnd - 1]) same.set(--newEnd, --oldEnd)
  const [rows, columns] = [oldEnd - first, newEnd - first]
  if (!rows || !columns || rows * columns > CELLS_MOST) return { same, instead }

  const ways = new Uint8Array(rows * columns)
  let above = new Int32Array(columns + 1)
  for (let row = 0; row < rows; row++) {
    const scores = new Int32Array(columns + 1)
    for (let column = 0; column < columns; column++) {
      const both = (above[column] ?? 0) + (was[first + row] === now[first + column] ? 1 : 0)
      const [withoutOld, withoutNew] = [above[column + 1] ?? 0, scores[column] ?? 0]
      const best = Math.max(both, withoutOld, withoutNew)
      scores[column + 1] = best
      ways[row * columns + column] = best === both ? BOTH : best === withoutOld ? OLD : NEW
    }
    above = scores
  }
  for (let [row, column] = [rows - 1, columns - 1]; row >= 0 && column >= 0;) {
    const way = ways[row * columns + column]
    if (way === BOTH) (was[first + row] === now[first + column] ? same : instead).set(first + column, first + row)
    if (way !== NEW) row--
    if (way !== OLD) column--
  }
  return { same, instead }
}
