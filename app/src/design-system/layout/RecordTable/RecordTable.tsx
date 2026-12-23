import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react'
import { Menu } from '../../overlays/Menu/Menu.tsx'
import { hasOpenLayer } from '../../overlays/layers.ts'
import { useBoxWidth } from '../../hooks/useBoxWidth.ts'
import { GroupHead } from '../List/GroupHead.tsx'
import type { DataTableKey, DataTableProps } from '../DataTable/DataTable.tsx'
import { isPhone, placeColumns, tracksOf, type RecordTableColumn, type RecordTableLayout } from './record/columns.ts'
import { HEAD, ROW, TALL_ROW, rowsIn, useLatest, usePlacedRows, useRowWindow } from './record/rows.ts'
import { RecordHead } from './record/RecordHead.tsx'
import { CellText, RecordRow, type CellTextProps, type RowHandlers } from './record/RecordRow.tsx'
import './RecordTable.css'

export { CellText }
export type { CellTextProps, RecordTableColumn, RecordTableLayout }
export type { RecordTableMenu } from './record/columns.ts'

export interface RecordTableProps<T extends object> extends Omit<DataTableProps<T>, 'columns' | 'stackOnNarrow'> {
  columns: RecordTableColumn<T>[]
  layout?: RecordTableLayout
  onLayoutChange?: (layout: RecordTableLayout) => void
  fill?: boolean
  onSelect?: (ids: DataTableKey[]) => void
  openId?: DataTableKey | null
  depth?: (row: T) => number
  footer?: ReactNode
}

interface Picking {
  key: DataTableKey
  column: string
  anchor: HTMLElement
}

type TableStyle = CSSProperties & { '--rt-columns': string, '--rt-width': string, '--rt-floor': string | undefined }
type RootStyle = CSSProperties & { '--rt-head': string, '--rt-row': string, '--rt-view': string | undefined }

const NO_ROWS: never[] = []
const NO_LAYOUT: RecordTableLayout = {}
const DEEPEST = 6

export function RecordTable<T extends object>({
  label, columns, rows = NO_ROWS, groups, rowKey = 'id', sort, onSort, onRowClick, rowActions, selectedIds, empty = 'No results', className = '', minWidth, showActions = true,
  layout = NO_LAYOUT, onLayoutChange, fill = false, onSelect, openId, depth, footer,
}: RecordTableProps<T>) {
  const root = useRef<HTMLDivElement>(null)
  const scroller = useRef<HTMLDivElement>(null)
  const table = useRef<HTMLDivElement>(null)
  const tableWidth = useBoxWidth(scroller)
  const [active, setActive] = useState<DataTableKey | null>(null)
  const [picking, setPicking] = useState<Picking | null>(null)
  const wanted = useRef<{ key: DataTableKey, column: string | null } | null>(null)
  const held = useRef(false)
  const from = useRef<DataTableKey | null>(null)

  const placed = useMemo(() => placeColumns(columns, layout, tableWidth), [columns, layout, tableWidth])
  const rowHeight = isPhone(tableWidth) ? TALL_ROW : ROW
  const sizes: RootStyle = { '--rt-head': HEAD + 'px', '--rt-row': rowHeight + 'px', '--rt-view': tableWidth == null ? undefined : tableWidth + 'px' }
  const placedRows = usePlacedRows(rows, groups, rowKey, rowHeight)
  const { sections, list, at } = placedRows
  const selected = useMemo(() => new Set(selectedIds), [selectedIds])
  const { range, reveal } = useRowWindow(scroller, fill, list.length, placedRows.headed, rowHeight)
  const interactive = !!(onRowClick || rowActions || onSelect)
  const actions = !!rowActions && showActions
  const tracks = tracksOf(placed, tableWidth, actions)
  const stop = active != null && at.has(active) ? active : openId != null && at.has(openId) ? openId : list[0]?.key ?? null
  const chosen = list.filter(item => selected.has(item.key)).length

  const nodeOf = (key: DataTableKey) => [...table.current?.querySelectorAll<HTMLElement>('[data-row]') ?? []].find(node => node.dataset['row'] === String(key))
  const focusRow = (key: DataTableKey, column: string | null = null) => {
    const spot = at.get(key)
    if (spot == null) return
    wanted.current = { key, column }
    setActive(key)
    reveal(list[spot]!.top)
  }
  useLayoutEffect(() => {
    const lost = held.current && active != null && at.has(active) && document.activeElement === document.body && !picking
    const want = wanted.current ?? (lost ? { key: active, column: null } : null)
    wanted.current = null
    if (!want) return
    const node = nodeOf(want.key)
    const target = want.column == null ? null : node?.querySelector<HTMLElement>(`[data-column="${CSS.escape(want.column)}"]`)
    ;(target ?? node)?.focus({ preventScroll: true })
    if (!fill) node?.scrollIntoView({ block: 'nearest' })
  })

  const choose = (next: Set<DataTableKey>) => onSelect?.([...next])
  const toggle = (key: DataTableKey, ranged: boolean) => {
    const next = new Set(selected)
    const on = !selected.has(key)
    const a = at.get(ranged && from.current != null ? from.current : key) ?? at.get(key)!
    const b = at.get(key)!
    for (const item of list.slice(Math.min(a, b), Math.max(a, b) + 1)) {
      if (on) next.add(item.key)
      else next.delete(item.key)
    }
    from.current = key
    choose(next)
  }
  const step = (event: KeyboardEvent | globalThis.KeyboardEvent, start: DataTableKey | null, column: string | null = null) => {
    if (!list.length || event.metaKey || event.ctrlKey || event.altKey) return false
    const now = start == null ? -1 : at.get(start) ?? -1
    const pressed = event.key.toLowerCase()
    const next = pressed === 'arrowdown' || pressed === 'j' ? now + 1 : pressed === 'arrowup' || pressed === 'k' ? now - 1 : pressed === 'home' && start != null ? 0 : pressed === 'end' && start != null ? list.length - 1 : null
    if (next == null) return false
    event.preventDefault()
    const target = list[Math.max(0, Math.min(list.length - 1, next))]!
    if (event.shiftKey && onSelect && start != null && target.key !== start) {
      const picked = new Set(selected)
      if (picked.has(start) && picked.has(target.key)) picked.delete(start)
      else picked.add(start).add(target.key)
      from.current = target.key
      choose(picked)
    }
    focusRow(target.key, column)
    return true
  }
  const rowKeys = (event: KeyboardEvent<HTMLElement>) => {
    const target = event.target as HTMLElement
    if (event.defaultPrevented || event.nativeEvent.isComposing || !event.currentTarget.contains(target) || target.closest('input, textarea, select, [contenteditable=true]')) return
    const line = target.closest<HTMLElement>('[data-row]')
    const item = line && list.find(each => String(each.key) === line.dataset['row'])
    if (!item) return
    if (step(event, item.key, target.dataset['column'] ?? null)) return
    if (!onSelect || event.metaKey || event.ctrlKey || event.altKey) return
    if (event.key.toLowerCase() !== 'x' && !(event.key === ' ' && target === line)) return
    event.preventDefault()
    toggle(item.key, event.shiftKey)
  }

  const fromPage = useLatest((event: globalThis.KeyboardEvent) => {
    if (event.defaultPrevented || event.target !== document.body || !interactive || hasOpenLayer() || !['j', 'k', 'ArrowDown', 'ArrowUp'].includes(event.key)) return
    if (active != null) step(event, active)
    else if (stop != null) { event.preventDefault(); focusRow(stop) }
  })
  useEffect(() => {
    const listen = (event: globalThis.KeyboardEvent) => fromPage.current(event)
    window.addEventListener('keydown', listen)
    return () => window.removeEventListener('keydown', listen)
  }, [fromPage])

  const handlers = useLatest<RowHandlers<T>>({
    open: onRowClick, actions: rowActions, activate: setActive, toggle,
    pick: (key, column, anchor) => setPicking(now => now?.key === key && now.column === column ? null : { key, column, anchor }),
  })

  const onScroll = useCallback(() => {
    const box = scroller.current
    if (!box || !root.current) return
    root.current.toggleAttribute('data-down', box.scrollTop > 0)
    root.current.toggleAttribute('data-across', box.scrollLeft > 0)
  }, [])
  useLayoutEffect(() => {
    const box = scroller.current
    const first = table.current?.querySelector<HTMLElement>('.rt-first')
    if (!box || !first) return
    const loose = first.offsetWidth > box.clientWidth * .6
    root.current!.toggleAttribute('data-loose', loose)
    box.style.scrollPaddingLeft = loose ? '' : first.offsetWidth + 'px'
    onScroll()
  }, [tracks.columns, tableWidth, onScroll])

  const pickedRow = picking && list[at.get(picking.key) ?? -1]
  const menu = pickedRow && placed.find(item => item.column.key === picking.column)?.column.menu?.(pickedRow.row)
  const style: TableStyle = { '--rt-columns': tracks.columns, '--rt-width': tracks.width, '--rt-floor': typeof minWidth === 'number' ? minWidth + 'px' : minWidth }
  const gutter = placedRows.headed || !!onSelect

  return (
    <div ref={root} className={['rtable', fill && 'fill', gutter && 'has-gutter', chosen > 0 && 'selecting', className].filter(Boolean).join(' ')} style={sizes}
      onFocus={() => { held.current = true }}
      onBlur={event => { if (!event.relatedTarget && event.target.isConnected && document.hasFocus()) held.current = false; else if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget) && !event.relatedTarget.closest('.popover')) held.current = false }}>
      <div ref={scroller} className="rt-scroll" onScroll={onScroll}>
        <div ref={table} role="table" aria-label={label} aria-rowcount={placedRows.ariaCount} className="rt-table" style={style} onKeyDown={rowKeys}>
          <RecordHead columns={columns} placed={placed} table={table} scroller={scroller} tableWidth={tableWidth} actions={actions} layout={layout} onLayoutChange={onLayoutChange}
            sort={sort} onSort={onSort} onLeaveDown={() => { if (stop != null) focusRow(stop) }}
            picked={onSelect && list.length ? { all: chosen === list.length, some: chosen > 0, onAll: () => choose(new Set(chosen === list.length ? [] : list.map(item => item.key))) } : null} />
          {sections.length === 0 && <div role="rowgroup"><div role="row" aria-rowindex={2} className="rt-empty"><div role="cell">{empty}</div></div></div>}
          {sections.map(section => {
            const { id, rows: items, keepEmpty: _, ...head } = section.group
            return (
              <div key={id} role="rowgroup" aria-label={typeof head.label === 'string' ? head.label : undefined} className="rt-section" style={{ height: section.height }}>
                {section.headed && (
                  <div role="row" aria-rowindex={section.ariaIndex} className="rt-group"><div role="rowheader" className="rt-grouphead"><GroupHead count={items.length} {...head} /></div></div>
                )}
                {rowsIn(section, range, stop, rowHeight).map(item => (
                  <RecordRow key={item.key} item={item} top={item.top - section.top} columns={placed} handlers={handlers} interactive={interactive} selectable={!!onSelect} actions={actions}
                    stop={item.key === stop} selected={selected.has(item.key)} open={item.key === openId} depth={Math.min(DEEPEST, depth?.(item.row) ?? 0)}
                    picking={picking?.key === item.key ? picking.column : null} />
                ))}
              </div>
            )
          })}
        </div>
      </div>
      {footer != null && <div className="rt-footer">{footer}</div>}
      {menu && <Menu anchor={picking.anchor} onClose={() => setPicking(null)} label={menu.label} items={menu.items} {...(menu.search && { search: true })} {...(menu.placeholder && { placeholder: menu.placeholder })} />}
    </div>
  )
}
