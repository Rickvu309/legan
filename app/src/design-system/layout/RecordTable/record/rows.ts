import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import type { DataTableGroup, DataTableKey } from '../../DataTable/DataTable.tsx'

export const HEAD = 36
export const RECORD_ROW_HEIGHT = 40
export const TOUCH_ROW_HEIGHT = 44
export const PHONE_ROW_HEIGHT = 60
export const GROUP = 38
const GAP = 8
const WINDOW_FROM = 60
const STEP = 264

export interface PlacedRow<T> {
  key: DataTableKey
  row: T
  index: number
  top: number
  height: number
  ariaIndex: number
}

export interface PlacedSection<T> {
  group: DataTableGroup<T>
  headed: boolean
  top: number
  height: number
  ariaIndex: number
  rows: PlacedRow<T>[]
}

export interface PlacedRows<T> {
  sections: PlacedSection<T>[]
  list: PlacedRow<T>[]
  at: Map<DataTableKey, number>
  headed: boolean
  headHeight: number
  groupHeight: number
  height: number
  ariaCount: number
}

export type Heights = ReadonlyMap<string, number>

export const NONE_TALLER: Heights = new Map()

export function placeRows<T>(groups: DataTableGroup<T>[], keyOf: (row: T, index: number) => DataTableKey, rowHeight: number, ruled = false, taller: Heights = NONE_TALLER): PlacedRows<T> {
  const bar = rowHeight >= TOUCH_ROW_HEIGHT ? TOUCH_ROW_HEIGHT : 39
  const headHeight = ruled ? bar : HEAD
  const groupHeight = ruled ? bar : GROUP
  const gap = ruled ? 0 : GAP
  const sections: PlacedSection<T>[] = []
  const list: PlacedRow<T>[] = []
  let top = 0
  let ariaIndex = 2
  for (const group of groups) {
    if (!group.rows.length && !group.keepEmpty) continue
    const headed = group.label != null
    const start = top
    const headIndex = ariaIndex
    if (headed) { top += groupHeight; ariaIndex += 1 }
    const rows = group.open === false ? [] : group.rows.map((row, index): PlacedRow<T> => {
      const key = keyOf(row, index)
      const height = Math.max(rowHeight, taller.get(String(key)) ?? 0)
      const at = top
      top += height
      return { key, row, index, top: at, height, ariaIndex: ariaIndex + index }
    })
    ariaIndex += rows.length
    if (headed) top += rows.length ? gap : gap / 4
    sections.push({ group, headed, top: start, height: top - start, ariaIndex: headIndex, rows })
    for (const row of rows) list.push(row)
  }
  const last = sections.at(-1)
  if (last?.headed && last.rows.length) { last.height -= gap; top -= gap }
  return { sections, list, headHeight, groupHeight, at: new Map(list.map((row, index) => [row.key, index])), headed: sections.some(s => s.headed), height: top, ariaCount: ariaIndex - 1 }
}

type Range = [from: number, to: number]

export interface RowWindow {
  range: Range | null
  update: () => void
  reveal: (top: number, height: number) => void
}

export function useRowWindow(scroller: RefObject<HTMLElement | null>, fill: boolean, count: number, headed: boolean, headHeight: number, groupHeight: number): RowWindow {
  const on = fill && count > WINDOW_FROM
  const [range, setRange] = useState<Range>([0, STEP * 6])
  const update = useCallback(() => {
    const box = scroller.current
    if (!box || !on) return
    const from = Math.floor(box.scrollTop / STEP - 1) * STEP
    const to = Math.ceil((box.scrollTop + box.clientHeight) / STEP + 1) * STEP
    setRange(now => now[0] === from && now[1] === to ? now : [from, to])
  }, [on, scroller])
  useEffect(() => {
    const box = scroller.current
    if (!box || !on) return
    update()
    box.addEventListener('scroll', update, { passive: true })
    const resize = new ResizeObserver(update)
    resize.observe(box)
    return () => {
      box.removeEventListener('scroll', update)
      resize.disconnect()
    }
  }, [on, update, scroller])
  const reveal = useCallback((top: number, height: number) => {
    const box = scroller.current
    if (!box || !fill) return
    const above = top - (headed ? groupHeight : 0)
    const below = top + height + headHeight - box.clientHeight
    if (box.scrollTop > above) box.scrollTop = above
    else if (box.scrollTop < below) box.scrollTop = below
    update()
  }, [fill, headed, scroller, update, headHeight, groupHeight])
  return { range: on ? range : null, update, reveal }
}

export function rowsIn<T>(section: PlacedSection<T>, range: Range | null, pinned: PlacedRow<T>[]): PlacedRow<T>[] {
  const { rows } = section
  if (!range || !rows.length) return rows
  const first = (is: (row: PlacedRow<T>) => boolean) => {
    const at = rows.findIndex(is)
    return at < 0 ? rows.length : at
  }
  const from = first(row => row.top + row.height > range[0])
  const to = first(row => row.top >= range[1])
  const kept = [...new Set(pinned)].filter(item => rows[item.index] === item && (item.index < from || item.index >= to)).sort((a, b) => a.index - b.index)
  return [...kept.filter(item => item.index < from), ...rows.slice(from, to), ...kept.filter(item => item.index >= to)]
}

export function useLatest<V>(value: V): RefObject<V> {
  const ref = useRef(value)
  ref.current = value
  return ref
}

export function usePlacedRows<T extends object>(rows: T[], groups: DataTableGroup<T>[] | null | undefined, rowKey: string | ((row: T, index: number) => DataTableKey), rowHeight: number, ruled: boolean, taller: Heights): PlacedRows<T> {
  const field = typeof rowKey === 'string' ? rowKey : null
  const read = useLatest(rowKey)
  return useMemo(() => {
    const keyOf = (row: T, index: number): DataTableKey => {
      const by = field ?? read.current
      return typeof by === 'function' ? by(row, index) : (row as Record<string, DataTableKey | undefined>)[by] ?? index
    }
    return placeRows(groups || [{ id: 'all', rows }], keyOf, rowHeight, ruled, taller)
  }, [rows, groups, field, read, rowHeight, ruled, taller])
}
