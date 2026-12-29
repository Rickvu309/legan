import { cellHtmlOf } from './docxText.ts'
import { blockRuns, plainRuns, tableOf } from './richText.ts'
import type { Run, Table } from './richText.ts'

export function cellRuns(table: Table): (row: number, column: number) => Run[] {
  const html = cellHtmlOf(table)
  return (row, column) => {
    const own = html(row, column)
    return blockRuns({ text: table.rows[row]?.[column] ?? '', ...(own ? { html: own } : {}) })
  }
}

export const cellsOf = (table: Table): Run[][][] => {
  const runs = cellRuns(table)
  return table.rows.map((row, r) => row.map((_, c) => runs(r, c)))
}

export function withCells<B extends Partial<Table>>(b: B, cells: Run[][][]): B {
  const { cellHtml, ...rest } = b
  return { ...rest, ...tableOf(cells) } as B
}

export const withCell = <B extends Table>(b: B, row: number, column: number, runs: Run[]): B =>
  withCells(b, cellsOf(b).map((cells, r) => (r === row ? cells.map((own, c) => (c === column ? runs : own)) : cells)))
export function withBlock<B extends Table>(b: B, row: number, column: number, block: Run[][][]): B {
  const own = cellsOf(b)
  const height = Math.max(own.length, row + block.length)
  const width = Math.max(...own.map(cells => cells.length), column + Math.max(...block.map(cells => cells.length)))
  return withCells(b, Array.from({ length: height }, (_, r) => Array.from({ length: width }, (_, c) => block[r - row]?.[c - column] ?? own[r]?.[c] ?? [])))
}
export const withRow = <B extends Table>(b: B): B => withCells(b, [...cellsOf(b), (b.rows[0] ?? []).map(() => [])])
export const withColumn = <B extends Table>(b: B): B => withCells(b, cellsOf(b).map(row => [...row, []]))

export const tabbedCells = (text: string): Run[][][] | null =>
  text.includes('\t') ? text.replace(/\r\n?/g, '\n').replace(/\n$/, '').split('\n').map(line => line.split('\t').map(cell => plainRuns(cell.trim()))) : null

const MARK = '|'
export const cellId = (table: string, row: number, column: number) => [table, row, column].join(MARK)
export function cellAt(id: string): { table: string; row: number; column: number } | null {
  const [table, row, column] = id.split(MARK)
  return table && column !== undefined ? { table, row: Number(row), column: Number(column) } : null
}
