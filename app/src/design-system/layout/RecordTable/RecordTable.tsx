import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Menu } from '../../overlays/Menu/Menu.tsx'
import { hasOpenLayer } from '../../overlays/layers.ts'
import { useBoxWidth } from '../../hooks/useBoxWidth.ts'
import { useHotkey } from '../../hooks/useHotkey.ts'
import type { DataTableKey, DataTableProps } from '../DataTable/DataTable.tsx'
import { fitColumns, isPhone, placeColumns, tracksOf, type RecordTableColumn, type RecordTableLayout } from './record/columns.ts'
import { NONE_TALLER, PHONE_ROW_HEIGHT, RECORD_ROW_HEIGHT, TOUCH_ROW_HEIGHT, useLatest, usePlacedRows, type Heights } from './record/rows.ts'
import { useNeeds } from './record/needs.ts'
import { useRowDrag, type RowDragSource } from './record/rowDrag.ts'
import type { RecordTableMove } from './record/moves.ts'
import { useTouch } from './record/touch.ts'
import { RecordHead } from './record/RecordHead.tsx'
import { RecordRows } from './record/RecordRows.tsx'
import { CellText, useRowAlone, useRowStop, type CellTextProps, type RowHandlers } from './record/RecordRow.tsx'
import './RecordTable.css'

export { CellText, useRowAlone, useRowStop, RECORD_ROW_HEIGHT }
export type { CellTextProps, RecordTableColumn, RecordTableLayout, RecordTableMove }
export type { RecordTableMenu } from './record/columns.ts'

export interface RecordTableProps<T extends object> extends Omit<DataTableProps<T>, 'columns' | 'stackOnNarrow'> {
  columns: RecordTableColumn<T>[]
  onSortClear?: () => void
  layout?: RecordTableLayout
  onLayoutChange?: (layout: RecordTableLayout) => void
  ruled?: boolean
  fill?: boolean
  growOnPhone?: boolean
  onSelect?: (ids: DataTableKey[]) => void
  openId?: DataTableKey | null
  depth?: (row: T) => number
  footer?: ReactNode
  onRowMove?: (move: RecordTableMove) => void
  canRowMove?: (move: RecordTableMove) => true | string
}

interface Picking {
  key: DataTableKey
  column: string
  anchor: HTMLElement
}

type TableStyle = CSSProperties & { '--rt-columns': string, '--rt-width': string, '--rt-floor': string | undefined, '--rt-view': string | undefined }
type RootStyle = CSSProperties & { '--rt-head': string, '--rt-group': string, '--rt-row': string }

const NO_ROWS: never[] = []
const NO_LAYOUT: RecordTableLayout = {}

export function RecordTable<T extends object>({
  label, columns, rows = NO_ROWS, groups, rowKey = 'id', sort, onSort, onSortClear, onRowClick, rowActions, selectedIds, empty = 'No results', className = '', minWidth, showActions = true,
  layout = NO_LAYOUT, onLayoutChange, ruled = false, fill = false, growOnPhone = false, onSelect, openId, depth, footer, onRowMove, canRowMove,
}: RecordTableProps<T>) {
  const root = useRef<HTMLDivElement>(null)
  const scroller = useRef<HTMLDivElement>(null)
  const table = useRef<HTMLDivElement>(null)
  const tableWidth = useBoxWidth(scroller)
  const touch = useTouch()
  const [news, setNews] = useState('')
  const [active, setActive] = useState<DataTableKey | null>(null)
  const [picking, setPicking] = useState<Picking | null>(null)
  const wanted = useRef<{ key: DataTableKey, column: string | null } | null>(null)
  const held = useRef(false)
  const from = useRef<DataTableKey | null>(null)

  const rowHeight = isPhone(tableWidth) ? PHONE_ROW_HEIGHT : touch ? TOUCH_ROW_HEIGHT : ruled ? 39 : RECORD_ROW_HEIGHT
  const grows = growOnPhone && isPhone(tableWidth)
  const [taller, setTaller] = useState<Heights>(NONE_TALLER)
  const placedRows = usePlacedRows(rows, groups, rowKey, rowHeight, ruled, grows ? taller : NONE_TALLER)
  const sizes: RootStyle = { '--rt-head': placedRows.headHeight + 'px', '--rt-group': placedRows.groupHeight + 'px', '--rt-row': rowHeight + 'px' }
  const { sections, list, at } = placedRows
  const drawn = useMemo(() => list.map(item => item.row), [list])
  const reveal = useRef<((top: number, height: number) => void) | null>(null)
  const selected = useMemo(() => new Set(selectedIds), [selectedIds])
  const interactive = !!(onRowClick || rowActions || onSelect)
  const actions = !!rowActions && showActions
  const needs = useNeeds(scroller, columns, drawn, depth)
  const placed = useMemo(() => fitColumns(placeColumns(columns, layout, tableWidth), needs, tableWidth, actions, layout.widths), [columns, layout, tableWidth, needs, actions])
  const tracks = tracksOf(placed, tableWidth, actions)
  const stop = active != null && at.has(active) ? active : openId != null && at.has(openId) ? openId : list[0]?.key ?? null
  const chosen = list.filter(item => selected.has(item.key)).length

  const nodeOf = (key: DataTableKey) => [...table.current?.querySelectorAll<HTMLElement>('[data-row]') ?? []].find(node => node.dataset['row'] === String(key))
  const focusRow = (key: DataTableKey, column: string | null = null) => {
    const spot = at.get(key)
    if (spot == null) return
    wanted.current = { key, column }
    setActive(key)
    reveal.current?.(list[spot]!.top, list[spot]!.height)
    if (key === active) settleFocus()
  }
  const settleFocus = () => {
    const lost = held.current && active != null && at.has(active) && document.activeElement === document.body && !picking
    const want = wanted.current ?? (lost ? { key: active, column: null } : null)
    wanted.current = null
    if (!want) return
    const node = nodeOf(want.key)
    const target = want.column == null ? null : node?.querySelector<HTMLElement>(`[data-column="${CSS.escape(want.column)}"]`)
    ;(target ?? node)?.focus({ preventScroll: true })
    if (!fill) node?.scrollIntoView({ block: 'nearest' })
  }

  const measure = () => {
    if (!grows) return
    const next = new Map(taller)
    for (const node of table.current?.querySelectorAll<HTMLElement>('[data-row]') ?? []) {
      const height = Math.ceil(node.getBoundingClientRect().height)
      if (height > rowHeight) next.set(node.dataset['row']!, height)
      else next.delete(node.dataset['row']!)
    }
    if (next.size !== taller.size || [...next].some(([key, height]) => taller.get(key) !== height)) setTaller(next)
  }

  const measured = useLatest(measure)
  useEffect(() => {
    if (!grows) return
    let here = true
    void document.fonts.ready.then(() => { if (here) measured.current() })
    return () => { here = false }
  }, [grows, measured])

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

  const enter = (event: globalThis.KeyboardEvent) => {
    if (active != null) step(event, active)
    else if (stop != null) { event.preventDefault(); focusRow(stop) }
  }
  useHotkey(['j', 'k'], enter, { within: root, enabled: interactive && list.length > 0 && openId == null })
  const fromPage = useLatest((event: globalThis.KeyboardEvent) => {
    if (event.defaultPrevented || event.target !== document.body || !interactive || hasOpenLayer() || !['ArrowDown', 'ArrowUp'].includes(event.key)) return
    enter(event)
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

  const movable = !!onRowMove && (!sort || !!groups)
  const nameOf = (id: DataTableKey) => (list[at.get(id) ?? -1]?.row as { name?: string } | undefined)?.name ?? String(id)
  const source = useLatest<RowDragSource<T>>({
    placed: placedRows, fill, sorted: !!sort, allows: canRowMove, refuse: setNews,
    drop: move => {
      const group = groups?.find(each => each.id === move.group)?.label
      setNews(nameOf(move.id) + (typeof group === 'string' ? ' moved to ' + group : ' moved'))
      onRowMove?.(move)
    },
  })
  const { lifted, press, ghost, reason, line } = useRowDrag(table, scroller, movable, source)

  const pickedRow = picking && list[at.get(picking.key) ?? -1]
  const menu = pickedRow && placed.find(item => item.column.key === picking.column)?.column.menu?.(pickedRow.row)
  const style: TableStyle = { '--rt-columns': tracks.columns, '--rt-width': tracks.width, '--rt-view': tableWidth == null ? undefined : tableWidth + 'px', '--rt-floor': typeof minWidth === 'number' ? minWidth + 'px' : minWidth }
  const gutter = placedRows.headed || !!onSelect

  return (
    <div ref={root} className={['rtable', onRowClick && 'opens', ruled && 'ruled', fill && 'fill', gutter && 'has-gutter', chosen > 0 && 'selecting', isPhone(tableWidth) && 'narrow', grows && 'grows', movable && 'can-move', lifted && 'moving', className].filter(Boolean).join(' ')} style={sizes}
      onFocus={() => { held.current = true }}
      onBlur={event => { if (!event.relatedTarget && event.target.isConnected && document.hasFocus()) held.current = false; else if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget) && !event.relatedTarget.closest('.popover')) held.current = false }}>
      <div ref={scroller} className="rt-scroll" onScroll={onScroll}>
        <div ref={table} role="table" aria-label={label} aria-rowcount={placedRows.ariaCount} className="rt-table" style={style} onKeyDown={rowKeys} onPointerDown={press}>
          <RecordHead columns={columns} placed={placed} table={table} scroller={scroller} tableWidth={tableWidth} actions={actions} layout={layout} onLayoutChange={onLayoutChange}
            sort={sort} onSort={onSort} onSortClear={onSortClear} touch={touch} onNews={setNews} onLeaveDown={() => { if (stop != null) focusRow(stop) }}
            picked={onSelect && list.length ? { all: chosen === list.length, some: chosen > 0, onAll: () => choose(new Set(chosen === list.length ? [] : list.map(item => item.key))) } : null} />
          {sections.length === 0 && <div role="rowgroup"><div role="row" aria-rowindex={2} className="rt-empty"><div role="cell">{empty}</div></div></div>}
          <RecordRows ruled={ruled} placed={placedRows} scroller={scroller} fill={fill} reveal={reveal} onDrawn={() => { settleFocus(); measure() }} columns={placed} handlers={handlers}
            interactive={interactive} selectable={!!onSelect} actions={actions} stop={stop} lifted={lifted?.key ?? null} selected={selected} openId={openId} depth={depth} picking={picking} />
          <div ref={line} className="rt-line" aria-hidden="true" hidden />
        </div>
      </div>
      <div className="sr-only" role="status">{news}</div>
      {footer != null && <div className="rt-footer">{footer}</div>}
      {menu && <Menu anchor={picking.anchor} onClose={() => setPicking(null)} label={menu.label} items={menu.items} {...(menu.search && { search: true })} {...(menu.placeholder && { placeholder: menu.placeholder })} />}
      {lifted && createPortal(
        <div ref={ghost} className="rt-ghost" aria-hidden="true">
          <div className="rt-ghost-row">{placed[0]?.column.render?.(lifted.row, lifted.index) ?? nameOf(lifted.key)}</div>
          <div ref={reason} className="rt-reason" hidden />
        </div>, document.body)}
    </div>
  )
}
