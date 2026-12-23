import { useLayoutEffect, useMemo, type RefObject } from 'react'
import { GroupHead } from '../../List/GroupHead.tsx'
import type { DataTableKey } from '../../DataTable/DataTable.tsx'
import type { PlacedColumn } from './columns.ts'
import { RecordRow, type RowHandlers } from './RecordRow.tsx'
import { rowsIn, useRowWindow, type PlacedRows } from './rows.ts'

export interface RecordRowsProps<T> {
  placed: PlacedRows<T>
  scroller: RefObject<HTMLElement | null>
  ruled: boolean
  fill: boolean
  rowHeight: number
  reveal: RefObject<((top: number) => void) | null>
  onDrawn: () => void
  columns: PlacedColumn<T>[]
  handlers: RefObject<RowHandlers<T>>
  interactive: boolean
  selectable: boolean
  actions: boolean
  stop: DataTableKey | null
  lifted: DataTableKey | null
  selected: ReadonlySet<DataTableKey>
  openId: DataTableKey | null | undefined
  depth: ((row: T) => number) | undefined
  picking: { key: DataTableKey, column: string } | null
}

const DEEPEST = 6

export function RecordRows<T extends object>({ placed, scroller, ruled, fill, rowHeight, reveal, onDrawn, columns, handlers, interactive, selectable, actions, stop, lifted, selected, openId, depth, picking }: RecordRowsProps<T>) {
  const { sections, list, at, headed } = placed
  const view = useRowWindow(scroller, fill, list.length, headed, rowHeight, placed.headHeight, placed.groupHeight)
  const pinned = [stop, lifted].flatMap(key => key == null ? [] : list[at.get(key) ?? -1] ?? [])
  const heads = useMemo(() => sections.map(section => {
    const { id: _id, rows, keepEmpty: _keepEmpty, ...head } = section.group
    return section.headed && (
      <div key="head" role="row" aria-rowindex={section.ariaIndex} className="rt-group"><div role="rowheader" className="rt-grouphead"><GroupHead chevron={ruled} count={rows.length} {...head} /></div></div>
    )
  }), [sections, ruled])
  useLayoutEffect(() => {
    reveal.current = view.reveal
    onDrawn()
  })
  return sections.map((section, index) => (
    <div key={section.group.id} role="rowgroup" aria-label={typeof section.group.label === 'string' ? section.group.label : undefined} className="rt-section" data-group={section.group.id} style={{ height: section.height }}>
      {heads[index]}
      {rowsIn(section, view.range, pinned, rowHeight).map(item => (
        <RecordRow key={item.key} item={item} top={item.top - section.top} columns={columns} handlers={handlers} interactive={interactive} selectable={selectable} actions={actions}
          stop={item.key === stop} lifted={item.key === lifted} selected={selected.has(item.key)} open={item.key === openId} depth={Math.min(DEEPEST, depth?.(item.row) ?? 0)}
          picking={picking?.key === item.key ? picking.column : null} />
      ))}
    </div>
  ))
}
