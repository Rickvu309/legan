import type { ReactNode } from 'react'
import type { DataTableColumn } from '../../DataTable/DataTable.tsx'
import type { MenuItems } from '../../../overlays/Menu/Menu.tsx'

export interface RecordTableMenu {
  label: string
  items: MenuItems
  search?: boolean
  placeholder?: string
}

export interface RecordTableColumn<T> extends DataTableColumn<T> {
  name?: string
  minWidth?: number
  fixed?: boolean
  foldBelow?: number
  fit?: (row: T) => readonly [text: string, extra?: number]
  menu?: (row: T) => RecordTableMenu | null
}

export interface RecordTableLayout {
  order?: string[]
  hidden?: string[]
  widths?: Record<string, number>
}

export interface PlacedColumn<T> {
  column: RecordTableColumn<T>
  name: string
  fixed: boolean
  track: string
  min: string
  floor: number
  width: number | null
  fitted?: boolean
}

interface Keyed {
  key: string
  fixed?: boolean
}

export interface ColumnSpot {
  key: string
  side: 'before' | 'after'
}

export const OWN_WIDTHS_FROM = 640
export const WIDEST = 960
const FIRST_FLOOR = 160
export const PHONE = 480
const PHONE_SHARE = .76
const PHONE_FIRST_FLOOR = 120
const FLOOR = 72
const ROOMY = 120

const isFixed = (column: Keyed, index: number) => index === 0 || !!column.fixed
export const isPhone = (tableWidth: number | null) => tableWidth != null && tableWidth <= PHONE
const words = (label: ReactNode) => typeof label === 'string' ? label : null

function weave<C extends Keyed>(columns: C[], movable: C[]): C[] {
  let next = 0
  return columns.map((column, index) => isFixed(column, index) ? column : movable[next++]!)
}

export function orderColumns<C extends Keyed>(columns: C[], order: string[] = []): C[] {
  const movable = columns.filter((column, index) => !isFixed(column, index))
  const listed = [...new Set(order)].flatMap(key => movable.find(column => column.key === key) ?? [])
  movable.forEach((column, index) => {
    if (listed.includes(column)) return
    const before = movable[index - 1]
    listed.splice(before ? listed.indexOf(before) + 1 : 0, 0, column)
  })
  return weave(columns, listed)
}

export function moveColumn<C extends Keyed>(ordered: C[], key: string, to: ColumnSpot): string[] {
  const movable = ordered.filter((column, index) => !isFixed(column, index))
  const moving = movable.find(column => column.key === key)
  const rest = movable.filter(column => column.key !== key)
  const at = rest.findIndex(column => column.key === to.key)
  if (!moving || at < 0) return ordered.map(column => column.key)
  rest.splice(to.side === 'after' ? at + 1 : at, 0, moving)
  return weave(ordered, rest).map(column => column.key)
}

export function placeColumns<T>(columns: RecordTableColumn<T>[], layout: RecordTableLayout | undefined, tableWidth: number | null): PlacedColumn<T>[] {
  const ownWidths = tableWidth == null || tableWidth >= OWN_WIDTHS_FROM
  const phone = isPhone(tableWidth)
  const first = phone ? PHONE_FIRST_FLOOR : FIRST_FLOOR
  const hidden = new Set(layout?.hidden)
  return orderColumns(columns, layout?.order).flatMap((column, index) => {
    const fixed = isFixed(column, index)
    if (hidden.has(column.key) && !fixed) return []
    if (index > 0 && column.foldBelow != null && tableWidth != null && tableWidth < column.foldBelow) return []
    const floor = column.minWidth ?? (index === 0 ? first : FLOOR)
    const wide = (ownWidths ? layout?.widths?.[column.key] : undefined) ?? column.width
    const width = phone && index > 0 && typeof wide === 'number' ? column.minWidth ?? Math.max(floor, Math.round(wide * PHONE_SHARE)) : wide
    const roomy = Math.max(floor, index === 0 ? first : ROOMY)
    const min = typeof width === 'number' ? width + 'px' : width ?? roomy + 'px'
    return [{
      column, fixed, floor, min,
      name: column.name ?? words(column.label) ?? column.key,
      track: width == null ? `minmax(${roomy}px, 1fr)` : min,
      width: typeof width === 'number' ? width : null,
    }]
  })
}

const UNSIZED = 140
const tailOf = (actions: boolean) => actions ? 44 : 8

export function fitColumns<T>(placed: PlacedColumn<T>[], needs: ReadonlyMap<string, number>, tableWidth: number | null, actions: boolean, own: Record<string, number> = {}): PlacedColumn<T>[] {
  const [first, ...rest] = placed
  if (!first || tableWidth == null || tableWidth < OWN_WIDTHS_FROM || !needs.size) return placed
  const needOf = ({ column: { key } }: PlacedColumn<T>) => own[key] == null ? needs.get(key) : undefined
  const widths = rest.map(item => {
    const need = needOf(item)
    return item.width == null ? UNSIZED : need == null ? item.width : Math.min(item.width, Math.max(item.floor, need))
  })
  let spare = tableWidth - tailOf(actions) - (own[first.column.key] ?? needs.get(first.column.key) ?? tableWidth) - widths.reduce((sum, width) => sum + width, 0)
  return [first, ...rest.map((item, index) => {
    const need = needOf(item)
    if (need == null || item.width == null) return item
    const more = Math.max(0, Math.min(need - widths[index]!, spare))
    spare -= more
    const width = widths[index]! + more
    return { ...item, width, min: width + 'px', track: width + 'px', fitted: true }
  })]
}

export interface Tracks {
  columns: string
  width: string
}

export function tracksOf<T>(placed: PlacedColumn<T>[], tableWidth: number | null, actions: boolean, live: Record<string, number> = {}): Tracks {
  const px = (item: PlacedColumn<T>) => live[item.column.key] == null ? null : live[item.column.key] + 'px'
  const tail = !actions ? '8px' : isPhone(tableWidth) ? 'var(--rt-action-width)' : '44px'
  const flexible = placed.some(item => px(item) == null && item.track.startsWith('minmax'))
  return {
    columns: [...placed.map(item => px(item) ?? item.track), flexible ? '0px' : 'minmax(0px, 1fr)', tail].join(' '),
    width: `calc(${[...placed.map(item => px(item) ?? item.min), tail].join(' + ')})`,
  }
}
