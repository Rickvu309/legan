import type { SlideTable } from '../../../../../shared/index.ts'
import { TABLE_COLUMNS, TABLE_ROWS } from './tableEdits.ts'

const MARK = /^\s*(?:[•\u25cf\u25aa\u25e6\u2023\u00b6-\u00b8*–-]\s+)?/
const most = (numbers: readonly number[]) => numbers.reduce((a, b) => Math.max(a, b), 0)
const whole = (text: string) => text.replace(/\r\n?/g, '\n').replace(/\n$/, '')

export function pastedPoints(text: string): string[] | null {
  const points = whole(text).split('\n').map(line => line.replace(MARK, '').trim()).filter(Boolean)
  return points.length > 1 ? points : null
}

export function withPoints(lines: readonly string[], at: number, from: number, to: number, points: readonly string[]) {
  const was = lines[at] ?? ''
  const added = points.map((point, i) => (i ? '' : was.slice(0, from)) + point + (i === points.length - 1 ? was.slice(to) : ''))
  return { lines: [...lines.slice(0, at), ...added, ...lines.slice(at + 1)], added }
}

export function withoutPoints(lines: readonly string[], at: number, added: readonly string[], was: string): string[] | null {
  const places = lines.map((_, i) => i).filter(i => added.every((point, n) => lines[i + n] === point))
  const [place] = places.toSorted((a, b) => Math.abs(a - at) - Math.abs(b - at))
  return place === undefined ? null : [...lines.slice(0, place), was, ...lines.slice(place + added.length)]
}

const CELL = /(?:"((?:[^"]|"")*)"(?=[\t\n]|$)|([^\t\n]*))([\t\n]|$)/y

export function pastedCells(text: string): string[][] | null {
  const from = whole(text)
  const rows: string[][] = [[]]
  CELL.lastIndex = 0
  for (;;) {
    const [all, quoted, plain = '', end] = CELL.exec(from)!
    const cell = quoted === undefined ? plain : /[\t\n]|""/.test(quoted) ? quoted.replaceAll('""', '"') : `"${quoted}"`
    rows.at(-1)!.push(cell.replace(/\s+/g, ' ').trim())
    if (!end) break
    if (end === '\n') rows.push([])
    if (!all) break
  }
  return rows.length > 1 || rows[0]!.length > 1 ? rows : null
}

const gridOf = ({ columns, rows }: SlideTable) => [columns, ...rows]
const tableOf = ([columns = [], ...rows]: string[][]): SlideTable => ({ columns, rows })

export function withCells(table: SlideTable, cells: readonly (readonly string[])[], row: number, column: number) {
  const now = gridOf(table)
  const top = row + 1
  const width = Math.min(TABLE_COLUMNS, Math.max(table.columns.length, column + most(cells.map(line => line.length))))
  const height = Math.min(TABLE_ROWS + 1, Math.max(now.length, top + cells.length))
  const next = Array.from({ length: height }, (_, r) => Array.from({ length: width }, (_, c) => cells[r - top]?.[c - column] ?? now[r]?.[c] ?? ''))
  const kept = cells.slice(0, height - top).reduce((sum, line) => sum + Math.min(line.length, width - column), 0)
  return { table: tableOf(next), kept, cut: cells.reduce((sum, line) => sum + line.length, 0) - kept }
}

export function withoutCells(now: SlideTable, pasted: SlideTable, before: SlideTable): SlideTable {
  const [grid, then, old] = [gridOf(now), gridOf(pasted), gridOf(before)]
  const typed = (r: number, c: number) => grid[r]![c] !== then[r]?.[c]
  const height = Math.max(old.length, most(grid.map((line, r) => line.some((_, c) => typed(r, c)) ? r + 1 : 0)))
  const width = Math.max(before.columns.length, most(grid.map((line, r) => line.findLastIndex((_, c) => typed(r, c)) + 1)))
  return tableOf(Array.from({ length: height }, (_, r) => Array.from({ length: width }, (_, c) => typed(r, c) ? grid[r]![c]! : old[r]?.[c] ?? '')))
}
