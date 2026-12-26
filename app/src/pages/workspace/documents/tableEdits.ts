import type { Slide, SlideTable } from '../../../../../shared/index.ts'
import { CONTINUED, withoutContinued } from './documentLanguage.ts'
import type { DocumentLanguage } from './documentLanguage.ts'
import { movedRow, withoutRow, withRowAt } from './rowEdits.ts'

export const TABLE_ROWS = 5000
export const TABLE_COLUMNS = 50

export const canAddRow = (table: SlideTable) => table.rows.length < TABLE_ROWS
export const canAddColumn = (table: SlideTable) => table.columns.length < TABLE_COLUMNS
export const canRemoveRow = (table: SlideTable) => table.rows.length > 1
export const canRemoveColumn = (table: SlideTable) => table.columns.length > 1

export const withTableRow = ({ columns, rows }: SlideTable, at: number, cells: readonly (string | undefined)[] = []): SlideTable => ({ columns, rows: withRowAt(rows, Math.min(at, rows.length), columns.map((_, i) => cells[i] ?? '')) })
export const withoutTableRow = ({ columns, rows }: SlideTable, at: number): SlideTable => ({ columns, rows: withoutRow(rows, at) })
export const movedTableRow = ({ columns, rows }: SlideTable, from: number, to: number): SlideTable => ({ columns, rows: movedRow(rows, from, to) })

export function withTableColumn({ columns, rows }: SlideTable, at: number, heading = '', cells: readonly (string | undefined)[] = []): SlideTable {
  const to = Math.min(at, columns.length)
  return { columns: withRowAt(columns, to, heading), rows: rows.map((r, i) => withRowAt(r, to, cells[i] ?? '')) }
}
export const withoutTableColumn = ({ columns, rows }: SlideTable, at: number): SlideTable => ({ columns: withoutRow(columns, at), rows: rows.map(r => withoutRow(r, at)) })
export const movedTableColumn = ({ columns, rows }: SlideTable, from: number, to: number): SlideTable => ({ columns: movedRow(columns, from, to), rows: rows.map(r => movedRow(r, from, to)) })

export const rowsMore = (n: number) => `+${n} ${n === 1 ? 'row' : 'rows'}`

export const rowsOff = (n: number) => `${n} ${n === 1 ? 'row' : 'rows'}`

export const rowsOver = (n: number) => (n === 1 ? '1 row isn’t on this slide.' : `${n} rows aren’t on this slide.`)

export const rowsMove = (n: number) => `Move ${rowsOff(n)} to a new slide`

type TableSlide<S extends Slide> = S & { table: SlideTable }

export function splitTableSlide<S extends Slide>(slide: S, keep: number, language: DocumentLanguage): [TableSlide<S>, TableSlide<S>] {
  const { columns, rows } = slide.table!
  const title = withoutContinued(slide.title) === slide.title ? slide.title + CONTINUED[language] : slide.title
  return [
    { ...slide, table: { columns: [...columns], rows: rows.slice(0, keep) } },
    { ...slide, title, notes: '', table: { columns: [...columns], rows: rows.slice(keep) } },
  ]
}
