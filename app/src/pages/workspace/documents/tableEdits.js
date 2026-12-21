import { movedRow, withoutRow, withRowAt } from './rowEdits.js'

export const TABLE_ROWS = 5000
export const TABLE_COLUMNS = 50

export const canAddRow = table => table.rows.length < TABLE_ROWS
export const canAddColumn = table => table.columns.length < TABLE_COLUMNS
export const canRemoveRow = table => table.rows.length > 1
export const canRemoveColumn = table => table.columns.length > 1

export const withTableRow = ({ columns, rows }, at, cells = []) => ({ columns, rows: withRowAt(rows, Math.min(at, rows.length), columns.map((_, i) => cells[i] ?? '')) })
export const withoutTableRow = ({ columns, rows }, at) => ({ columns, rows: withoutRow(rows, at) })
export const movedTableRow = ({ columns, rows }, from, to) => ({ columns, rows: movedRow(rows, from, to) })

export function withTableColumn({ columns, rows }, at, heading = '', cells = []) {
  const to = Math.min(at, columns.length)
  return { columns: withRowAt(columns, to, heading), rows: rows.map((r, i) => withRowAt(r, to, cells[i] ?? '')) }
}
export const withoutTableColumn = ({ columns, rows }, at) => ({ columns: withoutRow(columns, at), rows: rows.map(r => withoutRow(r, at)) })
export const movedTableColumn = ({ columns, rows }, from, to) => ({ columns: movedRow(columns, from, to), rows: rows.map(r => movedRow(r, from, to)) })

export const rowsMore = n => `+${n} ${n === 1 ? 'row' : 'rows'}`

export const rowsOff = n => `${n} ${n === 1 ? 'row' : 'rows'}`

export const rowsOver = n => n === 1
  ? '1 row isn’t on this slide. Remove it, or move it to a new slide.'
  : `${n} rows aren’t on this slide. Remove some, or move them to a new slide.`

export const rowsMove = n => `Move ${rowsOff(n)} to a new slide`

export const CONTINUED = ' (continued)'

export function splitTableSlide(slide, keep) {
  const { columns, rows } = slide.table
  const title = slide.title.endsWith(CONTINUED) ? slide.title : slide.title + CONTINUED
  return [
    { ...slide, table: { columns: [...columns], rows: rows.slice(0, keep) } },
    { ...slide, title, notes: '', table: { columns: [...columns], rows: rows.slice(keep) } },
  ]
}
