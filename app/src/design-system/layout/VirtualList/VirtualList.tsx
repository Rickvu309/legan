import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { ElementType, HTMLAttributes, ReactNode } from 'react'
import { renderedIndexes, type Range } from './window/renderedIndexes.ts'
import './VirtualList.css'

const WINDOW_THRESHOLD = 200
const OVERSCAN = 8
const FIRST_PAINT = 32
const REVEAL_PASSES = 8
const ROWS_KEPT = 256

export interface VirtualListPosition {
  'aria-setsize': number
  'aria-posinset': number
}

export interface VirtualListProps<T> extends HTMLAttributes<HTMLElement> {
  items: readonly T[]
  itemKey: (item: T) => string
  renderItem: (item: T, index: number, position: VirtualListPosition) => ReactNode
  itemHeight?: number
  windowed?: boolean
  threshold?: number
  activeKey?: string | null
  keep?: readonly string[]
  overscan?: number
  uneven?: boolean
  as?: ElementType
  className?: string
}

type Sums = { keys: readonly string[]; at: Float64Array }

function scrollParent(el: HTMLElement): Element {
  for (let node = el.parentElement; node; node = node.parentElement) {
    const { overflowY } = getComputedStyle(node)
    if (overflowY === 'auto' || overflowY === 'scroll') return node
  }
  return document.scrollingElement!
}

function viewportOf(scroller: Element) {
  if (scroller === document.scrollingElement) return { top: 0, height: innerHeight }
  const rect = scroller.getBoundingClientRect()
  return { top: rect.top + scroller.clientTop, height: scroller.clientHeight }
}

function rowOf(list: HTMLElement, at: number) {
  let left = at
  for (let el = list.firstElementChild as HTMLElement | null; el; el = el.nextElementSibling as HTMLElement | null) {
    if (!el.classList.contains('vlist-gap') && left-- === 0) return el
  }
  return null
}

function topOf(list: HTMLElement, row: HTMLElement) {
  return list.getBoundingClientRect().top + row.offsetTop - (list.firstElementChild as HTMLElement).offsetTop
}

function rowAt(at: Float64Array, px: number) {
  let low = 0, high = at.length - 1
  while (low < high) {
    const mid = (low + high + 1) >> 1
    if (at[mid]! <= px) low = mid
    else high = mid - 1
  }
  return low
}

export function VirtualList<T>({
  items, itemKey, renderItem, itemHeight = 44, windowed, threshold = WINDOW_THRESHOLD, activeKey, keep, overscan = OVERSCAN, uneven = false,
  as: Tag = 'div', className = '', ...props
}: VirtualListProps<T>) {
  const listRef = useRef<HTMLElement>(null)
  const scrollerRef = useRef<Element>(null)
  const metrics = useRef({ stride: itemHeight, gap: 0 })
  const sizes = useRef(new Map<string, number>())
  const sums = useRef<Sums | null>(null)
  const shown = useRef<{ keys: readonly string[]; indexes: number[] | null; range: Range }>({ keys: [], indexes: null, range: [0, 0] })
  const measures = useRef(0)
  const atEnd = useRef({ on: false, measures: 0 })
  const seen = useRef<{ keys: readonly string[]; top: number; end: number }>({ keys: [], top: 0, end: 0 })
  const anchor = useRef<{ key: string; top: number; scroll: number } | null>(null)
  const [, remeasured] = useState(0)
  const count = items.length
  const on = windowed ?? count > threshold
  const [range, setRange] = useState<Range>(() => [0, Math.min(count, FIRST_PAINT)])

  const keys = useMemo(() => items.map(itemKey), [items, itemKey])
  const indexOf = useCallback((key: string | null | undefined) => key == null ? -1 : keys.indexOf(key), [keys])
  const pinned = useMemo(() => [activeKey, ...(keep ?? [])].map(indexOf), [activeKey, keep, indexOf])
  const indexes = on ? renderedIndexes(count, range, pinned) : null
  useLayoutEffect(() => { shown.current = { keys, indexes, range } })

  const offsetsOf = useCallback((of: readonly string[]) => {
    if (sums.current?.keys === of) return sums.current.at
    const at = new Float64Array(of.length + 1)
    for (let i = 0; i < of.length; i++) at[i + 1] = at[i]! + (sizes.current.get(of[i]!) ?? metrics.current.stride)
    sums.current = { keys: of, at }
    return at
  }, [])

  const measure = useCallback(() => {
    const list = listRef.current
    const first = list?.querySelector<HTMLElement>(':scope > :not(.vlist-gap)')
    const next = first?.nextElementSibling as HTMLElement | null | undefined
    if (!first) return metrics.current
    const height = first.offsetHeight
    const stride = next && !next.classList.contains('vlist-gap') ? next.offsetTop - first.offsetTop : height
    if (!uneven) {
      if (stride > 0) metrics.current = { stride, gap: Math.max(0, stride - height) }
      return metrics.current
    }
    const { keys: drawnKeys, indexes: drawn } = shown.current
    if (!drawn) return metrics.current
    const known = sizes.current.size > 0
    const gap = next && !next.classList.contains('vlist-gap') ? Math.max(0, stride - height) : metrics.current.gap
    let changed = gap !== metrics.current.gap, at = 0, total = 0
    for (let el = list!.firstElementChild as HTMLElement | null; el; el = el.nextElementSibling as HTMLElement | null) {
      if (el.classList.contains('vlist-gap')) continue
      const key = drawnKeys[drawn[at++]!]
      if (key == null) continue
      const size = el.offsetHeight + gap
      total += size
      if (sizes.current.get(key) === size) continue
      sizes.current.set(key, size)
      changed = true
    }
    if (!changed) return metrics.current
    metrics.current = { stride: known || !at ? metrics.current.stride : total / at, gap }
    sums.current = null
    measures.current++
    remeasured(n => n + 1)
    return metrics.current
  }, [uneven])

  const scrollerOf = useCallback((list: HTMLElement) => {
    const known = scrollerRef.current
    if (known?.isConnected && known.contains(list)) return known
    return (scrollerRef.current = scrollParent(list))
  }, [])

  const update = useCallback(() => {
    const list = listRef.current
    if (!list) return false
    const scroller = scrollerOf(list)
    const measured = measures.current
    const { stride } = measure()
    const { keys: seenKeys, top: seenTop, end: seenEnd } = seen.current
    const endNow = scroller.scrollHeight - scroller.clientHeight
    const reached = scroller.scrollTop > 0 && scroller.scrollTop >= (seenKeys === shown.current.keys ? Math.min(endNow, seenEnd) : endNow) - 1
    const stays = measures.current !== measured && scroller.scrollTop >= seenTop - 1
    atEnd.current.on = reached || (stays && atEnd.current.on)
    const view = viewportOf(scroller)
    const drawn = (index: number) => rowOf(list, shown.current.indexes?.indexOf(index) ?? -1)
    const held = anchor.current
    const kept = held && drawn(shown.current.keys.indexOf(held.key))
    if (held && kept && scroller.scrollTop > 0) {
      const shift = topOf(list, kept) - view.top - held.top + scroller.scrollTop - held.scroll
      if (Math.abs(shift) >= 1) scroller.scrollTop += shift
    }
    seen.current = { keys: shown.current.keys, top: scroller.scrollTop, end: endNow }
    const top = list.getBoundingClientRect().top - view.top
    const step = Math.max(1, overscan)
    const at = uneven ? offsetsOf(shown.current.keys) : null
    const first = at ? rowAt(at, -top) : Math.floor(-top / stride)
    if (at) {
      const row = drawn(first)
      anchor.current = row ? { key: shown.current.keys[first]!, top: topOf(list, row) - view.top, scroll: scroller.scrollTop } : null
    }
    const last = at ? rowAt(at, view.height - top) + 1 : Math.ceil((view.height - top) / stride)
    const start = Math.max(0, Math.floor((first - overscan) / step) * step)
    const end = Math.min(count, Math.ceil((last + overscan) / step) * step)
    const next: Range = end > start ? [start, end] : [0, 0]
    const cur = shown.current.range
    if (cur[0] === next[0] && cur[1] === next[1]) return measures.current !== measured
    shown.current.range = next
    setRange(next)
    return true
  }, [count, measure, overscan, scrollerOf, uneven, offsetsOf])

  const reveal = useCallback((key: string) => {
    const index = indexOf(key)
    const list = listRef.current
    if (index < 0 || !list) return false
    const scroller = scrollerOf(list)
    const { stride, gap } = measure()
    const view = viewportOf(scroller)
    const row = uneven ? rowOf(list, shown.current.indexes?.indexOf(index) ?? index) : null
    if (uneven && !row) return false
    const top = (row ? topOf(list, row) : list.getBoundingClientRect().top + index * stride) - view.top
    const bottom = top + (row ? row.offsetHeight : stride - gap)
    if (top < 0) scroller.scrollTop += top
    else if (bottom > view.height) scroller.scrollTop += bottom - view.height
    return on && update()
  }, [indexOf, measure, on, update, scrollerOf, uneven])

  useLayoutEffect(() => {
    if (!on) return
    const list = listRef.current!
    const scroller = scrollerOf(list)
    update()
    const target = scroller === document.scrollingElement ? window : scroller
    target.addEventListener('scroll', update, { passive: true })
    const resize = new ResizeObserver(update)
    resize.observe(scroller === document.scrollingElement ? document.documentElement : scroller)
    resize.observe(list)
    return () => {
      target.removeEventListener('scroll', update)
      resize.disconnect()
    }
  }, [on, update])

  const shownActive = useRef(activeKey)
  const revealing = useRef<{ key: string; passes: number } | null>(null)
  useLayoutEffect(() => {
    if (shownActive.current !== activeKey) {
      shownActive.current = activeKey
      revealing.current = activeKey == null ? null : { key: activeKey, passes: uneven ? REVEAL_PASSES : 1 }
    }
    const pending = revealing.current
    if (pending && !(reveal(pending.key) && --pending.passes > 0)) revealing.current = null
    const settled = atEnd.current.measures === measures.current
    atEnd.current.measures = measures.current
    if (pending || !uneven || !on || !listRef.current) return
    const scroller = scrollerOf(listRef.current)
    const follow = () => {
      if (settled || !atEnd.current.on) return
      scroller.scrollTop = scroller.scrollHeight
      seen.current.top = scroller.scrollTop
    }
    follow()
    update()
    follow()
  })

  const position = (i: number): VirtualListPosition => ({ 'aria-setsize': count, 'aria-posinset': i + 1 })
  const rows = useMemo(() => ({ items, renderItem, drawn: new Map<number, ReactNode>() }), [items, renderItem])
  let children: ReactNode[]
  if (!indexes) children = items.map((item, i) => renderItem(item, i, position(i)))
  else {
    const { stride, gap } = metrics.current
    const at = uneven ? offsetsOf(keys) : null
    const spacer = (from: number, to: number) => <div key={'gap:' + from} className="vlist-gap" aria-hidden="true" style={{ height: (at ? at[to]! - at[from]! : (to - from) * stride) - gap }} />
    children = []
    let next = 0
    for (const i of indexes) {
      if (i > next) children.push(spacer(next, i))
      if (!rows.drawn.has(i)) rows.drawn.set(i, rows.renderItem(rows.items[i]!, i, position(i)))
      children.push(rows.drawn.get(i))
      next = i + 1
    }
    if (next < count) children.push(spacer(next, count))
    if (rows.drawn.size > ROWS_KEPT) for (const i of rows.drawn.keys()) if (!indexes.includes(i)) rows.drawn.delete(i)
  }
  return <Tag {...props} ref={listRef} className={'vlist' + (className ? ' ' + className : '')} data-windowed={on || undefined} data-uneven={uneven || undefined}>{children}</Tag>
}

VirtualList.threshold = WINDOW_THRESHOLD
