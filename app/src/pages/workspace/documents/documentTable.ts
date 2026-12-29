import type { SlideTable } from '../../../../../shared/index.ts'
import type { Run, Table } from './richText.ts'
import { movedRow, withoutRow, withRowAt } from './rowEdits.ts'
import { cellsOf, withCells } from './tableCells.ts'
import { TABLE_COLUMNS, TABLE_ROWS } from './tableEdits.ts'

type Cells = Run[][][]
type Write<B> = (table: B, row: number, column: number) => void

export type Press = { pointer: string; selected: boolean }
type Asked = { keyboard: boolean; pointer: string | undefined; press: Press | null; selected: boolean; link: boolean }

export function opensCellMenu({ keyboard, pointer, press, selected, link }: Asked): boolean {
  if (keyboard) return true
  const touch = (pointer || press?.pointer) === 'touch'
  return !touch && !link && !(selected && (press?.selected ?? true))
}

export const asSlideTable = ({ rows: [columns = [], ...rows] }: Table): SlideTable => ({ columns, rows })

export function documentTableActions<B extends Table>(table: B, write: Write<B>) {
  const height = table.rows.length, width = table.rows[0]?.length ?? 0
  const put = (change: (cells: Cells) => Cells, row: number, column: number) => write(withCells(table, change(cellsOf(table))), row, column)
  const each = (change: (row: Run[][]) => Run[][]) => (cells: Cells) => cells.map(change)
  return {
    edit() {},
    addRow: (at: number, column = 0) => height < TABLE_ROWS && put(cells => withRowAt(cells, at + 1, Array.from({ length: width }, () => [])), at + 1, column),
    addColumn: (at: number, row = -1) => width < TABLE_COLUMNS && put(each(row => withRowAt(row, at, [])), row + 1, at),
    moveRow: (from: number, to: number, column: number) => from >= 0 && to >= 0 && to < height - 1 && put(cells => movedRow(cells, from + 1, to + 1), to + 1, column),
    moveColumn: (from: number, to: number, row: number) => to >= 0 && to < width && put(each(row => movedRow(row, from, to)), row + 1, to),
    removeRow: (at: number, column = 0) => { if (at >= 0 && height > 2) put(cells => withoutRow(cells, at + 1), Math.min(at + 1, height - 2), column) },
    removeColumn: (at: number, row = -1) => { if (width > 1) put(each(row => withoutRow(row, at)), row + 1, Math.min(at, width - 2)) },
  }
}
