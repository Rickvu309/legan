import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react'
import './VirtualList.css'

const WINDOW_THRESHOLD = 200
const OVERSCAN = 8
const FIRST_PAINT = 32

function scrollParent(el) {
  for (let node = el.parentElement; node; node = node.parentElement) {
    const { overflowY } = getComputedStyle(node)
    if (overflowY === 'auto' || overflowY === 'scroll') return node
  }
  return document.scrollingElement
}

function viewportOf(scroller) {
  if (scroller === document.scrollingElement) return { top: 0, height: innerHeight }
  const rect = scroller.getBoundingClientRect()
  return { top: rect.top + scroller.clientTop, height: scroller.clientHeight }
}

function renderedIndexes(count, [start, end], pinned) {
  const set = new Set()
  for (let i = start; i < end; i++) set.add(i)
  for (const i of pinned) if (i >= 0 && i < count) set.add(i)
  return [...set].sort((a, b) => a - b)
}

export function VirtualList({
  items, itemKey, renderItem, itemHeight = 44, windowed, threshold = WINDOW_THRESHOLD, activeKey, keep, overscan = OVERSCAN,
  as: Tag = 'div', className = '', ...props
}) {
  const listRef = useRef(null)
  const scrollerRef = useRef(null)
  const metrics = useRef({ stride: itemHeight, gap: 0 })
  const count = items.length
  const on = windowed ?? count > threshold
  const [range, setRange] = useState(() => [0, Math.min(count, FIRST_PAINT)])

  const keys = useMemo(() => items.map(itemKey), [items, itemKey])
  const indexOf = useCallback(key => key == null ? -1 : keys.indexOf(key), [keys])

  const measure = useCallback(() => {
    const list = listRef.current
    const first = list?.querySelector(':scope > :not(.vlist-gap)')
    const next = first?.nextElementSibling
    if (!first) return metrics.current
    const height = first.offsetHeight
    const stride = next && !next.classList.contains('vlist-gap') ? next.offsetTop - first.offsetTop : height
    if (stride > 0) metrics.current = { stride, gap: Math.max(0, stride - height) }
    return metrics.current
  }, [])

  const scrollerOf = useCallback(list => {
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
    const next = end > start ? [start, end] : [0, 0]
    setRange(cur => cur[0] === next[0] && cur[1] === next[1] ? cur : next)
  }, [count, measure, overscan, scrollerOf])

  const reveal = useCallback(key => {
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
    const list = listRef.current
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
  const position = i => ({ 'aria-setsize': count, 'aria-posinset': i + 1 })
  let children
  if (!indexes) children = items.map((item, i) => renderItem(item, i, position(i)))
  else {
    const { stride, gap } = metrics.current
    const spacer = (from, to) => <div key={'gap:' + from} className="vlist-gap" aria-hidden="true" style={{ height: (to - from) * stride - gap }} />
    children = []
    let next = 0
    for (const i of indexes) {
      if (i > next) children.push(spacer(next, i))
      children.push(renderItem(items[i], i, position(i)))
      next = i + 1
    }
    if (next < count) children.push(spacer(next, count))
  }
  return <Tag {...props} ref={listRef} className={'vlist' + (className ? ' ' + className : '')} data-windowed={on || undefined}>{children}</Tag>
}

VirtualList.threshold = WINDOW_THRESHOLD
