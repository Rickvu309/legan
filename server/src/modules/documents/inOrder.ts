const CELLS_MOST = 16_000_000
const [BOTH, OLD, NEW] = [0, 1, 2]

export type InOrder = { same: Map<number, number>; instead: Map<number, number> }
type Pair = readonly [old: number, now: number]

function onceEach(list: readonly string[]): Map<string, number> {
  const places = new Map<string, number>()
  for (const [at, one] of list.entries()) places.set(one, places.has(one) ? -1 : at)
  return places
}

function sureOnes(was: readonly string[], now: readonly string[]): Pair[] {
  const old = onceEach(was)
  type Link = { pair: Pair; before: Link | undefined }
  const ends: Link[] = []
  for (const [one, at] of onceEach(now)) {
    const from = old.get(one) ?? -1
    if (at < 0 || from < 0) continue
    let [low, high] = [0, ends.length]
    while (low < high) {
      const middle = (low + high) >> 1
      if ((ends[middle]?.pair[0] ?? 0) < from) low = middle + 1
      else high = middle
    }
    ends[low] = { pair: [from, at], before: ends[low - 1] }
  }
  const pairs: Pair[] = []
  for (let link = ends.at(-1); link; link = link.before) pairs.push(link.pair)
  return pairs.toReversed()
}

function mostEqual(was: readonly string[], now: readonly string[]): Pair[] {
  const [rows, columns] = [was.length, now.length]
  const ways = new Uint8Array(rows * columns)
  let above = new Int32Array(columns + 1)
  for (let row = 0; row < rows; row++) {
    const scores = new Int32Array(columns + 1)
    for (let column = 0; column < columns; column++) {
      const both = (above[column] ?? 0) + (was[row] === now[column] ? 1 : 0)
      const [withoutOld, withoutNew] = [above[column + 1] ?? 0, scores[column] ?? 0]
      const best = Math.max(both, withoutOld, withoutNew)
      scores[column + 1] = best
      ways[row * columns + column] = best === both ? BOTH : best === withoutOld ? OLD : NEW
    }
    above = scores
  }
  const pairs: Pair[] = []
  for (let [row, column] = [rows - 1, columns - 1]; row >= 0 && column >= 0;) {
    const way = ways[row * columns + column]
    if (way === BOTH) pairs.push([row, column])
    if (way !== NEW) row--
    if (way !== OLD) column--
  }
  return pairs
}

export function inOrder(was: readonly string[], now: readonly string[]): InOrder {
  const same = new Map<number, number>()
  const instead = new Map<number, number>()
  let first = 0
  while (first < Math.min(was.length, now.length) && was[first] === now[first]) same.set(first, first++)
  let [oldEnd, newEnd] = [was.length, now.length]
  while (oldEnd > first && newEnd > first && was[oldEnd - 1] === now[newEnd - 1]) same.set(--newEnd, --oldEnd)

  let cells = CELLS_MOST
  const between = (oldFrom: number, oldTo: number, newFrom: number, newTo: number) => {
    const [old, next] = [was.slice(oldFrom, oldTo), now.slice(newFrom, newTo)]
    const known = new Set(old)
    let pairs: Pair[] = []
    if (!next.some(one => known.has(one))) pairs = Array.from({ length: Math.min(old.length, next.length) }, (_, at) => [old.length - 1 - at, next.length - 1 - at])
    else if (old.length * next.length <= cells) {
      cells -= old.length * next.length
      pairs = mostEqual(old, next)
    }
    for (const [from, at] of pairs) (old[from] === next[at] ? same : instead).set(newFrom + at, oldFrom + from)
  }
  const isLong = (oldEnd - first) * (newEnd - first) > cells
  const sure = isLong ? sureOnes(was.slice(first, oldEnd), now.slice(first, newEnd)).map(([from, at]): Pair => [first + from, first + at]) : []
  let [oldFrom, newFrom] = [first, first]
  for (const [from, at] of [...sure, [oldEnd, newEnd] as const]) {
    between(oldFrom, from, newFrom, at)
    if (from < oldEnd) same.set(at, from)
    ;[oldFrom, newFrom] = [from + 1, at + 1]
  }
  return { same, instead }
}
