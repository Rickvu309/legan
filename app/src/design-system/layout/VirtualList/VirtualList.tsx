import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { ElementType, HTMLAttributes, ReactNode } from 'react'
import './VirtualList.css'

const WINDOW_THRESHOLD = 200
const OVERSCAN = 8
const FIRST_PAINT = 32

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
  as?: ElementType
  className?: string
}

type Range = [start: number, end: number]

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

function renderedIndexes(count: number, [start, end]: Range, pinned: number[]) {
  const set = new Set<number>()
  for (let i = start; i < end; i++) set.add(i)
  for (const i of pinned) if (i >= 0 && i < count) set.add(i)
  return [...set].sort((a, b) => a - b)
}

export function VirtualList<T>({
  items, itemKey, renderItem, itemHeight = 44, windowed, threshold = WINDOW_THRESHOLD, activeKey, keep, overscan = OVERSCAN,
  as: Tag = 'div', className = '', ...props
}: VirtualListProps<T>) {
  const listRef = useRef<HTMLElement>(null)
  const scrollerRef = useRef<Element>(null)
  const metrics = useRef({ stride: itemHeight, gap: 0 })
  const count = items.length
  const on = windowed ?? count > threshold
  const [range, setRange] = useState<Range>(() => [0, Math.min(count, FIRST_PAINT)])

  const keys = useMemo(() => items.map(itemKey), [items, itemKey])
  const indexOf = useCallback((key: string | null | undefined) => key == null ? -1 : keys.indexOf(key), [keys])

  const measure = useCallback(() => {
    const list = listRef.current
    const first = list?.querySelector<HTMLElement>(':scope > :not(.vlist-gap)')
    const next = first?.nextElementSibling as HTMLElement | null | undefined
    if (!first) return metrics.current
    const height = first.offsetHeight
    const stride = next && !next.classList.contains('vlist-gap') ? next.offsetTop - first.offsetTop : height
    if (stride > 0) metrics.current = { stride, gap: Math.max(0, stride - height) }
    return metrics.current
  }, [])

  const scrollerOf = useCallback((list: HTMLElement) => {
    const known = scrollerRef.current
    if (known?.isConnected && known.contains(list)) return known
    return (scrollerRef.current = scrollParent(list))
  }, [])

  const update = useCallback(() => {
    const list = listRef.current
    if (!list) return
    const scroller = scrollerOf(list)
    const { stride } = measure()
    const view = viewportOf(scroller)
    const top = list.getBoundingClientRect().top - view.top
    const step = Math.max(1, overscan)
    const start = Math.max(0, Math.floor((Math.floor(-top / stride) - overscan) / step) * step)
    const end = Math.min(count, Math.ceil((Math.ceil((view.height - top) / stride) + overscan) / step) * step)
    const next: Range = end > start ? [start, end] : [0, 0]
    setRange(cur => cur[0] === next[0] && cur[1] === next[1] ? cur : next)
  }, [count, measure, overscan, scrollerOf])

  const reveal = useCallback((key: string) => {
    const index = indexOf(key)
    const list = listRef.current
    if (index < 0 || !list) return
    const scroller = scrollerOf(list)
    const { stride, gap } = measure()
    const view = viewportOf(scroller)
    const top = list.getBoundingClientRect().top - view.top + index * stride
    const bottom = top + stride - gap
    if (top < 0) scroller.scrollTop += top
    else if (bottom > view.height) scroller.scrollTop += bottom - view.height
    if (on) update()
  }, [indexOf, measure, on, update, scrollerOf])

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
  useLayoutEffect(() => {
    if (shownActive.current === activeKey) return
    shownActive.current = activeKey
    if (activeKey != null) reveal(activeKey)
  }, [activeKey, reveal])

  const pinned = useMemo(() => [activeKey, ...(keep ?? [])].map(indexOf), [activeKey, keep, indexOf])
  const indexes = on ? renderedIndexes(count, range, pinned) : null
  const position = (i: number): VirtualListPosition => ({ 'aria-setsize': count, 'aria-posinset': i + 1 })
  let children: ReactNode[]
  if (!indexes) children = items.map((item, i) => renderItem(item, i, position(i)))
  else {
    const { stride, gap } = metrics.current
    const spacer = (from: number, to: number) => <div key={'gap:' + from} className="vlist-gap" aria-hidden="true" style={{ height: (to - from) * stride - gap }} />
    children = []
    let next = 0
    for (const i of indexes) {
      if (i > next) children.push(spacer(next, i))
      children.push(renderItem(items[i]!, i, position(i)))
      next = i + 1
    }
    if (next < count) children.push(spacer(next, count))
  }
  return <Tag {...props} ref={listRef} className={'vlist' + (className ? ' ' + className : '')} data-windowed={on || undefined}>{children}</Tag>
}

VirtualList.threshold = WINDOW_THRESHOLD
