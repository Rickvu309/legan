import type { Block } from '../../../../../shared/index.ts'
import { common, diffWords, related, wordsIn } from './docDiff.ts'

type Rows = Extract<Block, { type: 'table' }>['rows']
type Pair = [number | null, number | null]
export type CellChange = { kind: 'same' | 'added' | 'removed' | 'changed'; row: number; column: number; text: string; parts: ReturnType<typeof diffWords> }

function align<T>(a: readonly T[], b: readonly T[], same: (p: T, q: T) => boolean, alike: (p: T, q: T) => boolean): Pair[] {
  const out: Pair[] = []
  const between = (from: Pair, to: Pair, tests: readonly ((p: T, q: T) => boolean)[]) => {
    const [i, j] = from as [number, number], [x, y] = to as [number, number]
    const [test, ...rest] = tests
    if (!test) {
      const paired = x - i === y - j
      for (let k = i; k < x; k++) out.push([k, paired ? j + k - i : null])
      if (!paired) for (let k = j; k < y; k++) out.push([null, k])
      return
    }
    let at = from
    for (const [p, q] of common(a.slice(i, x), b.slice(j, y), test)) {
      between(at, [i + p, j + q], rest)
      out.push([i + p, j + q])
      at = [i + p + 1, j + q + 1]
    }
    between(at, to, rest)
  }
  between([0, 0], [a.length, b.length], [same, alike])
  return out
}

export function diffTables(before: Rows, after: Rows): CellChange[][] {
  const at = (rows: Rows, row: number, column: number) => rows[row]?.[column] ?? ''
  const keys = (rows: Rows) => rows.map(row => row.map(text => text.normalize('NFC')))
  const left = keys(before), right = keys(after)
  const columnsOf = (rows: Rows) => Array.from({ length: Math.max(0, ...rows.map(row => row.length)) }, (_, c) => {
    const cells = rows.map((_, r) => at(rows, r, c))
    return { key: JSON.stringify(cells), head: cells[0]?.trim(), words: wordsIn(cells.join(' ')) }
  })
  const columns = align(columnsOf(left), columnsOf(right), (p, q) => p.key === q.key, (p, q) => (!!p.head && p.head === q.head) || related(p.words, q.words))
  const kept = columns.filter((pair): pair is [number, number] => pair[0] !== null && pair[1] !== null)
  const rowsOf = (rows: Rows, side: 0 | 1) => rows.map((_, r) => {
    const cells = kept.map(pair => at(rows, r, pair[side]))
    return { key: JSON.stringify(cells), words: wordsIn(cells.join(' ')) }
  })
  return align(rowsOf(left, 0), rowsOf(right, 1), (p, q) => p.key === q.key, (p, q) => related(p.words, q.words)).map(([r, s]) => columns.flatMap(([c, d]): CellChange[] => {
    if (s !== null && d !== null) {
      const text = at(after, s, d)
      if (r === null || c === null) return [{ kind: 'added', row: s, column: d, text, parts: [{ kind: 'ins', text }] }]
      const old = at(before, r, c)
      return [{ kind: at(left, r, c) === at(right, s, d) ? 'same' : 'changed', row: s, column: d, text, parts: diffWords(old, text) }]
    }
    if (r === null || c === null) return [{ kind: 'same', row: s ?? r ?? 0, column: d ?? c ?? 0, text: '', parts: [] }]
    const text = at(before, r, c)
    return [{ kind: 'removed', row: r, column: c, text, parts: [{ kind: 'del', text }] }]
  }))
}
