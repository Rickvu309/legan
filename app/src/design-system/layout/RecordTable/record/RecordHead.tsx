import { useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { ContextMenu } from '../../../overlays/ContextMenu/ContextMenu.tsx'
import { ActionMenu } from '../../../overlays/ActionMenu/ActionMenu.tsx'
import type { MenuItem } from '../../../overlays/Menu/Menu.tsx'
import { Checkbox } from '../../../components/forms/Checkbox/Checkbox.tsx'
import { clampSize, sizeFromKey } from '../../../hooks/useStoredSize.ts'
import { registerIcons } from '../../../icons/Icon.tsx'
import { SortButton, type DataTableSort } from '../../DataTable/DataTable.tsx'
import { OWN_WIDTHS_FROM, WIDEST, moveColumn, orderColumns, tracksOf, type ColumnSpot, type PlacedColumn, type RecordTableColumn, type RecordTableLayout } from './columns.ts'
import { useLatest } from './rows.ts'
import { recordIcons } from './record-icons.ts'

registerIcons(recordIcons)

export interface RecordHeadProps<T> {
  columns: RecordTableColumn<T>[]
  placed: PlacedColumn<T>[]
  table: RefObject<HTMLDivElement | null>
  scroller: RefObject<HTMLDivElement | null>
  tableWidth: number | null
  actions: boolean
  layout: RecordTableLayout
  onLayoutChange: ((layout: RecordTableLayout) => void) | undefined
  sort: DataTableSort | null | undefined
  onSort: ((sort: DataTableSort) => void) | undefined
  picked: { all: boolean, some: boolean, onAll: () => void } | null
  onLeaveDown: () => void
}

interface Resizing {
  key: string
  x: number
  from: number
  floor: number
  live: Record<string, number>
}

interface Lifting {
  key: string
  node: HTMLElement
  x: number
  pointer: number
  scrolled: number
  others: { key: string, left: number, right: number }[]
  frame: number
  spot: ColumnSpot | null
}

const LIFT = 5
const EDGE = 40

export function RecordHead<T>({ columns, placed, table, scroller, tableWidth, actions, layout, onLayoutChange, sort, onSort, picked, onLeaveDown }: RecordHeadProps<T>) {
  const row = useRef<HTMLDivElement>(null)
  const drop = useRef<HTMLDivElement>(null)
  const resizing = useRef<Resizing | null>(null)
  const pressed = useRef<{ key: string, x: number, node: HTMLElement } | null>(null)
  const lifting = useRef<Lifting | null>(null)
  const dragged = useRef(false)
  const wanted = useRef<string | null>(null)
  const [stop, setStop] = useState<string | null>(null)
  const [news, setNews] = useState('')
  const canResize = !!onLayoutChange && (tableWidth == null || tableWidth >= OWN_WIDTHS_FROM)
  const movable = onLayoutChange ? placed.filter(item => !item.fixed) : []
  const sortable = (item: PlacedColumn<T>) => !!onSort && !!item.column.sortable
  const reachable = placed.filter(item => sortable(item) || !item.fixed && onLayoutChange || canResize)
  const stopKey = reachable.some(item => item.column.key === stop) ? stop : reachable[0]?.column.key

  const headOf = (key: string) => [...row.current?.children ?? []].find((node): node is HTMLElement => node instanceof HTMLElement && node.dataset['column'] === key)
  const widthOf = (key: string) => headOf(key)?.offsetWidth ?? 0
  const focusHead = (key: string | undefined) => {
    if (key == null) return
    setStop(key)
    headOf(key)?.querySelector<HTMLElement>('[data-main]')?.focus()
  }

  useLayoutEffect(() => {
    for (const edge of row.current?.querySelectorAll<HTMLElement>('[role=separator]') ?? []) {
      edge.setAttribute('aria-valuenow', String(edge.parentElement!.offsetWidth))
    }
    if (wanted.current == null) return
    const key = wanted.current
    wanted.current = null
    focusHead(key)
  })

  const paint = (live?: Record<string, number>) => {
    const tracks = tracksOf(placed, tableWidth, actions, live)
    table.current?.style.setProperty('--rt-columns', tracks.columns)
    table.current?.style.setProperty('--rt-width', tracks.width)
  }
  const measured = (key: string) => {
    const live: Record<string, number> = {}
    for (const item of placed) {
      if (item.width == null || item.column.key === key) live[item.column.key] = widthOf(item.column.key)
      if (item.column.key === key) break
    }
    return live
  }
  const saveWidths = (live: Record<string, number>) => onLayoutChange?.({ ...layout, widths: { ...layout.widths, ...live } })
  const resetWidth = (key: string) => {
    const { [key]: _, ...widths } = layout.widths ?? {}
    onLayoutChange?.({ ...layout, widths })
  }

  const edgeDown = (event: PointerEvent<HTMLDivElement>, item: PlacedColumn<T>) => {
    event.stopPropagation()
    if (event.button !== 0 || resizing.current) return
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    event.currentTarget.dataset['dragging'] = ''
    const live = measured(item.column.key)
    resizing.current = { key: item.column.key, x: event.clientX, from: live[item.column.key]!, floor: item.floor, live }
  }
  const edgeMove = (event: PointerEvent<HTMLDivElement>) => {
    const now = resizing.current
    if (!now) return
    const next = clampSize(now.from + event.clientX - now.x, now.floor, WIDEST)
    if (next === now.live[now.key]) return
    now.live[now.key] = next
    paint(now.live)
  }
  const edgeUp = (event: PointerEvent<HTMLDivElement>, keep: boolean) => {
    const now = resizing.current
    if (!now) return
    resizing.current = null
    delete event.currentTarget.dataset['dragging']
    paint()
    if (keep && now.live[now.key] !== now.from) saveWidths(now.live)
  }
  const edgeKey = (event: KeyboardEvent<HTMLDivElement>, item: PlacedColumn<T>) => {
    const live = measured(item.column.key)
    const next = sizeFromKey(event, live[item.column.key]!, { min: item.floor, max: WIDEST })
    if (next == null) return
    event.preventDefault()
    event.stopPropagation()
    saveWidths({ ...live, [item.column.key]: clampSize(next, item.floor, WIDEST) })
  }

  const move = (key: string, to: ColumnSpot) => {
    const order = moveColumn(orderColumns(columns, layout.order), key, to)
    onLayoutChange?.({ ...layout, order })
    const shown = order.filter(each => placed.some(item => item.column.key === each))
    setNews(`${placed.find(item => item.column.key === key)?.name} is column ${shown.indexOf(key) + 1} of ${shown.length}`)
  }

  const drawDrag = () => {
    const now = lifting.current
    const box = scroller.current
    if (!now || !box || !drop.current) return
    const frame = box.getBoundingClientRect()
    const pull = now.pointer > frame.right - EDGE ? now.pointer - frame.right + EDGE : now.pointer < frame.left + EDGE ? now.pointer - frame.left - EDGE : 0
    if (pull) box.scrollLeft += Math.max(-12, Math.min(12, pull / 3))
    const shift = box.scrollLeft - now.scrolled
    now.node.style.transform = `translateX(${now.pointer - now.x + shift}px)`
    const at = now.pointer - frame.left + box.scrollLeft
    const next = now.others.find(other => at < (other.left + other.right) / 2)
    const last = now.others.at(-1)
    now.spot = next ? { key: next.key, side: 'before' } : last ? { key: last.key, side: 'after' } : null
    const line = next ? next.left : last?.right ?? 0
    const own = now.node.offsetLeft
    const still = Math.abs(line - own) < 2 || Math.abs(line - own - now.node.offsetWidth) < 2
    if (still) now.spot = null
    drop.current.style.transform = `translateX(${line - 1}px)`
    drop.current.hidden = still
    now.frame = requestAnimationFrame(drawDrag)
  }
  const lift = (event: globalThis.PointerEvent) => {
    if (lifting.current) { lifting.current.pointer = event.clientX; return }
    const start = pressed.current
    if (!start || Math.abs(event.clientX - start.x) < LIFT) return
    const { key, node } = start
    node.setPointerCapture(event.pointerId)
    node.dataset['lifted'] = ''
    dragged.current = true
    const others = movable.flatMap(item => {
      const head = headOf(item.column.key)
      return head ? [{ key: item.column.key, left: head.offsetLeft, right: head.offsetLeft + head.offsetWidth }] : []
    })
    lifting.current = { key, node, x: start.x, pointer: event.clientX, scrolled: scroller.current?.scrollLeft ?? 0, others, frame: 0, spot: null }
    drawDrag()
  }
  const drag = useLatest({ lift, end: (keep: boolean) => {
    const now = lifting.current
    pressed.current = null
    lifting.current = null
    listen(false)
    if (!now) return
    cancelAnimationFrame(now.frame)
    now.node.style.transform = ''
    delete now.node.dataset['lifted']
    if (drop.current) drop.current.hidden = true
    if (keep && now.spot) move(now.key, now.spot)
    setTimeout(() => { dragged.current = false })
  } })
  const [listen] = useState(() => {
    const onMove = (event: globalThis.PointerEvent) => drag.current.lift(event)
    const onUp = () => drag.current.end(true)
    const onCancel = () => drag.current.end(false)
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape' || !lifting.current) return
      event.preventDefault()
      event.stopPropagation()
      drag.current.end(false)
    }
    return (on: boolean) => {
      const bind = on ? window.addEventListener : window.removeEventListener
      bind('pointermove', onMove as EventListener)
      bind('pointerup', onUp)
      bind('pointercancel', onCancel)
      bind('keydown', onKey as EventListener, true)
    }
  })
  useLayoutEffect(() => () => {
    if (lifting.current) cancelAnimationFrame(lifting.current.frame)
    listen(false)
  }, [listen])

  const headDown = (event: PointerEvent<HTMLElement>, item: PlacedColumn<T>) => {
    if (event.button !== 0 || event.pointerType === 'touch' || item.fixed || !onLayoutChange || movable.length < 2) return
    const target = event.target as Element
    if (!event.currentTarget.contains(target) || target.closest('.rt-options')) return
    pressed.current = { key: item.column.key, x: event.clientX, node: event.currentTarget }
    listen(true)
  }

  const menuOf = (item: PlacedColumn<T>): MenuItem[] => {
    const { key } = item.column
    const items: MenuItem[] = []
    if (sortable(item)) {
      const by = (dir: 'asc' | 'desc') => ({ radio: true, checked: sort?.key === key && sort.dir === dir, onSelect: () => onSort?.({ key, dir }) })
      items.push({ id: 'asc', icon: 'sortUp', label: 'Sort ascending', ...by('asc') }, { id: 'desc', icon: 'sortDown', label: 'Sort descending', ...by('desc') })
    }
    if (!onLayoutChange || item.fixed) return items
    const at = movable.indexOf(item)
    const before = movable[at - 1], after = movable[at + 1]
    const go = (to: ColumnSpot) => { wanted.current = key; move(key, to) }
    if (items.length) items.push({ separator: true })
    items.push(
      { id: 'left', icon: 'arrowLeft', label: 'Move left', disabled: !before, onSelect: () => go({ key: before!.column.key, side: 'before' }) },
      { id: 'right', icon: 'arrowRight', label: 'Move right', disabled: !after, onSelect: () => go({ key: after!.column.key, side: 'after' }) },
      { separator: true },
      { id: 'hide', icon: 'columnHide', label: 'Hide', onSelect: () => {
        wanted.current = placed[placed.indexOf(item) + 1]?.column.key ?? placed[placed.indexOf(item) - 1]?.column.key ?? null
        onLayoutChange({ ...layout, hidden: [...(layout.hidden ?? []).filter(each => each !== key), key] })
        setNews(item.name + ' is hidden')
      } },
    )
    return items
  }
  const headKey = (event: KeyboardEvent<HTMLElement>, key: string) => {
    if (!(event.target as Element).matches('[data-main]')) return
    if (event.key === 'ArrowDown') { event.preventDefault(); onLeaveDown(); return }
    const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0
    if (!step) return
    event.preventDefault()
    focusHead(reachable[reachable.findIndex(item => item.column.key === key) + step]?.column.key)
  }

  return (
    <div role="rowgroup" className="rt-headgroup">
      <div role="row" aria-rowindex={1} className="rt-headrow" ref={row}>
        {placed.map((item, at) => {
          const { key, label, align } = item.column
          const tabIndex = key === stopKey ? 0 : -1
          const items = menuOf(item)
          const direction = sort?.key !== key ? undefined : sort.dir === 'asc' ? 'ascending' : 'descending'
          const sorts = sortable(item)
          return (
            <ContextMenu key={key} as="div" role="columnheader" aria-label={item.name} aria-sort={direction} data-column={key}
              className={'rt-head' + (at ? '' : ' rt-first') + (align === 'right' ? ' right' : '') + (items.length ? ' has-options' : '')}
              items={() => menuOf(item)} onKeyDown={event => headKey(event, key)}
              onPointerDown={event => headDown(event, item)}
              onClickCapture={event => { if (dragged.current) { event.preventDefault(); event.stopPropagation() } }}>
              {!at && picked && <span className="rt-check"><Checkbox checked={picked.all} indeterminate={picked.some && !picked.all} label={picked.all ? 'Clear selection' : 'Select all'} onChange={picked.onAll} /></span>}
              {sorts
                ? <SortButton columnKey={key} sort={sort} onSort={onSort!} tabIndex={tabIndex} data-main="" onFocus={() => setStop(key)}>{label}</SortButton>
                : <span className="rt-label">{label}</span>}
              {items.length > 0 && (
                <span className="rt-options">
                  <ActionMenu label={'Options for ' + item.name} items={items} align={align === 'right' ? 'start' : 'end'} tabIndex={sorts ? -1 : tabIndex} data-main={sorts ? undefined : ''} />
                </span>
              )}
              {canResize && (
                <div role="separator" aria-orientation="vertical" aria-label={'Resize ' + item.name} aria-valuemin={item.floor} aria-valuemax={WIDEST} aria-valuenow={item.width ?? item.floor}
                  tabIndex={tabIndex} data-main={sorts || items.length ? undefined : ''} className="rt-edge"
                  onPointerDown={event => edgeDown(event, item)} onPointerMove={edgeMove} onPointerUp={event => edgeUp(event, true)}
                  onPointerCancel={event => edgeUp(event, false)} onLostPointerCapture={event => edgeUp(event, true)}
                  onDoubleClick={() => resetWidth(key)} onKeyDown={event => edgeKey(event, item)} />
              )}
            </ContextMenu>
          )
        })}
        {actions && <div role="columnheader" className="rt-actions"><span className="sr-only">Actions</span></div>}
      </div>
      <div ref={drop} className="rt-drop" aria-hidden="true" hidden />
      {createPortal(<div className="sr-only" role="status">{news}</div>, document.body)}
    </div>
  )
}
