import { useEffect, useId, useState } from 'react'
import { ActionMenu, Button, Icon } from '../../../design-system/index.ts'
import type { Slide, SlideTable } from '../../../../../shared/index.ts'
import { columnItems, rowItems, useTableActions } from './tableActions.ts'
import { canAddColumn, canAddRow, rowsMove, rowsOver } from './tableEdits.ts'

const counted = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

function useFocusedCell() {
  const [at, setAt] = useState({ row: 0, column: 0 })
  useEffect(() => {
    const seen = (e: FocusEvent) => {
      const key = (e.target as Partial<Element> | null)?.closest?.<HTMLElement>('.dk-canvas-wrap [data-cell]')?.dataset['cell']
      if (!key) return
      const [row, column] = key.split(',').map(Number) as [number, number]
      setAt({ row, column })
    }
    document.addEventListener('focusin', seen)
    return () => document.removeEventListener('focusin', seen)
  }, [])
  return at
}

type Props = {
  slide: Slide
  onChange: (changes: { table: SlideTable }) => void
  onMove: () => void
  over?: number
}

export function TableData({ slide, onChange, onMove, over = 0 }: Props) {
  const id = useId()
  const table = slide.table!
  const at = useFocusedCell()
  const row = Math.min(at.row, table.rows.length - 1)
  const column = Math.min(at.column, table.columns.length - 1)
  const act = useTableActions(table, next => onChange({ table: next }), slide.id)
  const rowName = row < 0 ? 'Heading row' : `Row ${row + 1}`
  const columnName = `Column ${column + 1}`
  return (
    <section className="dk-data" aria-labelledby={id}>
      <h2 id={id} className="dk-data-title"><Icon name="dkLayoutTable" />Table</h2>
      <div className="dk-data-bar">
        <span className="dk-data-size">{counted(table.columns.length, 'column')}, {counted(table.rows.length, 'row')}</span>
        <Button kind="ghost" size="sm" icon="plus" disabled={!canAddRow(table)} onClick={() => act.addRow(table.rows.length, 0)}>Add row</Button>
        <Button kind="ghost" size="sm" icon="plus" disabled={!canAddColumn(table)} onClick={() => act.addColumn(table.columns.length, -1)}>Add column</Button>
        <span className="dk-data-gap" />
        <ActionMenu label={rowName} items={() => rowItems(table, act, row, column)}>
          <Button kind="ghost" size="sm">{rowName}<Icon name="caretDown" /></Button>
        </ActionMenu>
        <ActionMenu label={columnName} items={() => columnItems(table, act, row, column)}>
          <Button kind="ghost" size="sm">{columnName}<Icon name="caretDown" /></Button>
        </ActionMenu>
      </div>
      {(!canAddRow(table) || !canAddColumn(table)) && <p className="dk-data-hint">A table holds up to 5,000 rows and 50 columns.</p>}
      <div className="dk-data-overrow">
        <p className="dk-data-over" role="status">{over > 0 ? rowsOver(over) : ''}</p>
        {over > 0 && <Button kind="secondary" size="sm" onClick={onMove}>{rowsMove(over)}</Button>}
      </div>
      <p className="dk-data-hint">Tab at the last cell adds a row. Alt and the up or down arrow move a row. Shift and F10 on a cell opens its menu.</p>
    </section>
  )
}
