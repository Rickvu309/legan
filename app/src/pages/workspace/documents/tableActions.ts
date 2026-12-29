import { useLayoutEffect, useRef, type ClipboardEvent, type ComponentProps } from 'react'
import type { SlideTable } from '../../../../../shared/index.ts'
import { toast, type Menu } from '../../../design-system/index.ts'
import {
  TABLE_COLUMNS, TABLE_ROWS, canAddColumn, canAddRow, canRemoveColumn, canRemoveRow, movedTableColumn, movedTableRow, withoutTableColumn, withoutTableRow, withTableColumn, withTableRow,
} from './tableEdits.ts'
import { pastedCells, withCells, withoutCells } from './slidePaste.ts'
import { enterAddsNoLine } from './oneLineKeys.ts'

type MenuItem = Extract<NonNullable<ComponentProps<typeof Menu>['items']>, unknown[]>[number]
type KeyPress = Parameters<typeof enterAddsNoLine>[0]

export const cellKey = (row: number, column: number) => `${row},${column}`
const focusCell = (slide: string | undefined, key: string) => requestAnimationFrame(() => document.querySelector<HTMLElement>(`.dk-canvas-wrap [data-table="${slide}"] [data-cell="${key}"]`)?.focus())

const cellsOf = (n: number) => `${n} ${n === 1 ? 'cell' : 'cells'}`

let structure = 0
let pending: ReturnType<typeof toast>
let ours: SlideTable | null = null
const endUndo = () => {
  structure += 1
  pending?.()
  pending = undefined
}

export function tableActions(table: SlideTable, setTable: (next: SlideTable) => void, { latest = () => table, slide }: { latest?: () => SlideTable; slide?: string } = {}) {
  const save = (next: SlideTable) => {
    ours = next
    setTable(next)
  }
  const write = (next: SlideTable, row: number, column: number) => {
    endUndo()
    save(next)
    focusCell(slide, cellKey(row, column))
  }
  const undoable = (message: string, undo: () => void) => {
    const stamp = structure
    pending = toast(message, { replaceKey: 'dk-table-delete', action: 'Undo', onAction: () => stamp === structure && undo() })
  }
  return {
    edit: save,
    paste: (text: string, row: number, column: number) => {
      const cells = pastedCells(text)
      if (!cells) return false
      const { table: next, kept, cut } = withCells(table, cells, row, column)
      write(next, row, column)
      undoable(cut ? `Pasted ${cellsOf(kept)}. ${cellsOf(cut)} didn’t fit: a table holds up to ${TABLE_ROWS} rows and ${TABLE_COLUMNS} columns.` : `Pasted ${cellsOf(kept)}`,
        () => write(withoutCells(latest(), next, table), row, column))
      return true
    },
    addRow: (at: number, column = 0) => canAddRow(table) && write(withTableRow(table, at), at, column),
    addColumn: (at: number, row = -1) => canAddColumn(table) && write(withTableColumn(table, at), row, at),
    moveRow: (from: number, to: number, column: number) => to >= 0 && to < table.rows.length && write(movedTableRow(table, from, to), to, column),
    moveColumn: (from: number, to: number, row: number) => to >= 0 && to < table.columns.length && write(movedTableColumn(table, from, to), row, to),
    removeRow: (at: number, column = 0) => {
      if (!canRemoveRow(table)) return
      write(withoutTableRow(table, at), Math.min(at, table.rows.length - 2), column)
      const cells = table.rows[at]
      undoable(`Deleted row ${at + 1}`, () => write(withTableRow(latest(), at, cells), at, column))
    },
    removeColumn: (at: number, row = -1) => {
      if (!canRemoveColumn(table)) return
      write(withoutTableColumn(table, at), row, Math.min(at, table.columns.length - 2))
      const heading = table.columns[at], cells = table.rows.map(r => r[at])
      undoable(`Deleted column ${at + 1}`, () => write(withTableColumn(latest(), at, heading, cells), row, at))
    },
  }
}

type Actions = ReturnType<typeof tableActions>

const sameTable = (a: SlideTable, b: SlideTable | null) => a === b || JSON.stringify(a) === JSON.stringify(b)

export function useTableActions(table: SlideTable, setTable: (next: SlideTable) => void, slide: string, active = true) {
  const latest = useRef(table)
  const seen = useRef(table)
  useLayoutEffect(() => {
    latest.current = table
    if (active && table !== seen.current && !sameTable(table, ours)) endUndo()
    seen.current = table
  })
  useLayoutEffect(() => active ? endUndo : undefined, [active])
  return tableActions(table, setTable, { latest: () => latest.current, slide })
}

export function rowItems(table: SlideTable, act: Actions, row: number, column: number): MenuItem[] {
  const body = row >= 0
  return [
    ...(body ? [{ id: 'row-above', label: 'Insert row above', disabled: !canAddRow(table), onSelect: () => act.addRow(row, column) }] : []),
    { id: 'row-below', label: 'Insert row below', disabled: !canAddRow(table), onSelect: () => act.addRow(row + 1, column) },
    ...(body ? [
      { id: 'row-up', label: 'Move row up', shortcut: '⌥ ↑', disabled: row === 0, onSelect: () => act.moveRow(row, row - 1, column) },
      { id: 'row-down', label: 'Move row down', shortcut: '⌥ ↓', disabled: row === table.rows.length - 1, onSelect: () => act.moveRow(row, row + 1, column) },
      { id: 'row-delete', label: 'Delete row', icon: 'trash', danger: true, disabled: !canRemoveRow(table), onSelect: () => act.removeRow(row, column) },
    ] : []),
  ]
}

export function columnItems(table: SlideTable, act: Actions, row: number, column: number): MenuItem[] {
  return [
    { id: 'column-left', label: 'Insert column left', disabled: !canAddColumn(table), onSelect: () => act.addColumn(column, row) },
    { id: 'column-right', label: 'Insert column right', disabled: !canAddColumn(table), onSelect: () => act.addColumn(column + 1, row) },
    { id: 'column-back', label: 'Move column left', disabled: column === 0, onSelect: () => act.moveColumn(column, column - 1, row) },
    { id: 'column-on', label: 'Move column right', disabled: column === table.columns.length - 1, onSelect: () => act.moveColumn(column, column + 1, row) },
    { id: 'column-delete', label: 'Delete column', icon: 'trash', danger: true, disabled: !canRemoveColumn(table), onSelect: () => act.removeColumn(column, row) },
  ]
}

export const cellItems = (table: SlideTable, act: Actions, row: number, column: number): MenuItem[] => [...rowItems(table, act, row, column), { separator: true }, ...columnItems(table, act, row, column)]

export { enterAddsNoLine, oneLine } from './oneLineKeys.ts'

const rowMoveKey = (e: KeyPress) => e.altKey && !e.shiftKey && !e.ctrlKey && !e.metaKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')

export const cellPaste = (e: ClipboardEvent, act: Actions, row: number, column: number) => {
  if (act.paste(e.clipboardData.getData('text/plain'), row, column)) e.preventDefault()
}

export function cellKeyDown(e: KeyPress, table: SlideTable, act: Actions, row: number, column: number) {
  enterAddsNoLine(e)
  const last = row === table.rows.length - 1 && column === table.columns.length - 1
  if (e.key === 'Tab' && !e.shiftKey && !e.altKey && !e.metaKey && !e.ctrlKey && last && canAddRow(table)) {
    e.preventDefault()
    act.addRow(table.rows.length, 0)
  } else if (row >= 0 && rowMoveKey(e)) {
    e.preventDefault()
    act.moveRow(row, row + (e.key === 'ArrowUp' ? -1 : 1), column)
  }
}
