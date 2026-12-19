import { useLayoutEffect, useRef } from 'react'
import { toast } from '../../../design-system'
import {
  canAddColumn, canAddRow, canRemoveColumn, canRemoveRow, movedTableColumn, movedTableRow, withoutTableColumn, withoutTableRow, withTableColumn, withTableRow,
} from './tableEdits.js'

export const cellKey = (row, column) => `${row},${column}`
const focusCell = (slide, key) => requestAnimationFrame(() => document.querySelector(`.dk-canvas [data-table="${slide}"] [data-cell="${key}"]`)?.focus())

let structure = 0
let pending
let ours = null
const endUndo = () => {
  structure += 1
  pending?.()
  pending = undefined
}

export function tableActions(table, setTable, { latest = () => table, slide } = {}) {
  const save = next => {
    ours = next
    setTable(next)
  }
  const write = (next, row, column) => {
    endUndo()
    save(next)
    focusCell(slide, cellKey(row, column))
  }
  const undoable = (message, undo) => {
    const stamp = structure
    pending = toast(message, { replaceKey: 'dk-table-delete', action: 'Undo', onAction: () => stamp === structure && undo() })
  }
  return {
    edit: save,
    addRow: (at, column = 0) => canAddRow(table) && write(withTableRow(table, at), at, column),
    addColumn: (at, row = -1) => canAddColumn(table) && write(withTableColumn(table, at), row, at),
    moveRow: (from, to, column) => to >= 0 && to < table.rows.length && write(movedTableRow(table, from, to), to, column),
    moveColumn: (from, to, row) => to >= 0 && to < table.columns.length && write(movedTableColumn(table, from, to), row, to),
    removeRow: (at, column = 0) => {
      if (!canRemoveRow(table)) return
      write(withoutTableRow(table, at), Math.min(at, table.rows.length - 2), column)
      const cells = table.rows[at]
      undoable(`Deleted row ${at + 1}`, () => write(withTableRow(latest(), at, cells), at, column))
    },
    removeColumn: (at, row = -1) => {
      if (!canRemoveColumn(table)) return
      write(withoutTableColumn(table, at), row, Math.min(at, table.columns.length - 2))
      const heading = table.columns[at], cells = table.rows.map(r => r[at])
      undoable(`Deleted column ${at + 1}`, () => write(withTableColumn(latest(), at, heading, cells), row, at))
    },
  }
}

const sameTable = (a, b) => a === b || JSON.stringify(a) === JSON.stringify(b)

export function useTableActions(table, setTable, slide, active = true) {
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

export function rowItems(table, act, row, column) {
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

export function columnItems(table, act, row, column) {
  return [
    { id: 'column-left', label: 'Insert column left', disabled: !canAddColumn(table), onSelect: () => act.addColumn(column, row) },
    { id: 'column-right', label: 'Insert column right', disabled: !canAddColumn(table), onSelect: () => act.addColumn(column + 1, row) },
    { id: 'column-back', label: 'Move column left', disabled: column === 0, onSelect: () => act.moveColumn(column, column - 1, row) },
    { id: 'column-on', label: 'Move column right', disabled: column === table.columns.length - 1, onSelect: () => act.moveColumn(column, column + 1, row) },
    { id: 'column-delete', label: 'Delete column', icon: 'trash', danger: true, disabled: !canRemoveColumn(table), onSelect: () => act.removeColumn(column, row) },
  ]
}

export const cellItems = (table, act, row, column) => [...rowItems(table, act, row, column), { separator: true }, ...columnItems(table, act, row, column)]

export const oneLine = value => value.replace(/\r?\n/g, ' ')

export function enterAddsNoLine(e) {
  if (e.key === 'Enter' && !(e.nativeEvent ?? e).isComposing) e.preventDefault()
}

const rowMoveKey = e => e.altKey && !e.shiftKey && !e.ctrlKey && !e.metaKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')

export function cellKeyDown(e, table, act, row, column) {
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
