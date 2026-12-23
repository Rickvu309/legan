import { useEffect, useRef, useState, type PointerEvent, type RefObject } from 'react'
import { dropsAt, settleMove, type TreeDrop, type TreeIndex, type TreeMove, type TreeNode } from './model.ts'

export const INDENT = 16
const SLOP = 4
const TOUCH_SLOP = 8
const HOLD = 350
const SPRING = 600
const EDGE = 36
const FASTEST = 14

export interface TreeDragSource {
  nodes: TreeNode[]
  index: TreeIndex
  enabled: boolean
  allows: (move: TreeMove) => boolean
  open: (rowKey: string) => void
  drop: (move: TreeMove, from: { x: number, y: number }) => void
}

export interface TreeDrag {
  drag: string | null
  ghost: RefObject<HTMLDivElement | null>
  line: RefObject<HTMLDivElement | null>
  press: (event: PointerEvent<HTMLElement>) => void
}

export function scrollerOf(el: HTMLElement): Element {
  for (let node = el.parentElement; node; node = node.parentElement) {
    const { overflowY } = getComputedStyle(node)
    if ((overflowY === 'auto' || overflowY === 'scroll') && node.scrollHeight > node.clientHeight) return node
  }
  return document.scrollingElement!
}

export function useTreeDrag(root: RefObject<HTMLElement | null>, source: RefObject<TreeDragSource>): TreeDrag {
  const [drag, setDrag] = useState<string | null>(null)
  const ghost = useRef<HTMLDivElement>(null)
  const line = useRef<HTMLDivElement>(null)
  const active = useRef(false)
  const stop = useRef<(() => void) | null>(null)

  useEffect(() => {
    const el = root.current!
    const hold = (event: Event) => { if (active.current) event.preventDefault() }
    el.addEventListener('touchmove', hold, { passive: false })
    el.addEventListener('contextmenu', hold, true)
    return () => {
      el.removeEventListener('touchmove', hold)
      el.removeEventListener('contextmenu', hold, true)
      stop.current?.()
    }
  }, [root])

  const press = (event: PointerEvent<HTMLElement>) => {
    const target = event.target as Element
    const row = target.closest<HTMLElement>('[data-row]')
    const id = row?.dataset['row']
    if (stop.current || !source.current.enabled || event.button !== 0 || !event.isPrimary || !row || target.closest('button, input')) return
    const start = source.current.nodes.find(node => node.rowKey === id)
    if (!start?.item) return
    const { pointerId } = event
    const touch = event.pointerType === 'touch'
    const from = { x: event.clientX, y: event.clientY }
    const at = { ...from }
    let frame = 0
    let hold: ReturnType<typeof setTimeout> | undefined
    let spring: { key: string, timer: ReturnType<typeof setTimeout> } | undefined
    let marked: HTMLElement | null = null
    let drop: TreeDrop | null = null

    const rowOf = (key: string) => root.current?.querySelector<HTMLElement>(`[data-row="${CSS.escape(key)}"]`) ?? null
    const find = (): TreeDrop | null => {
      const { nodes, index, allows } = source.current
      const rows = root.current!.querySelectorAll<HTMLElement>('[data-row]')
      let low = 0, high = rows.length
      while (low < high) {
        const middle = (low + high) >> 1
        if (rows[middle]!.getBoundingClientRect().bottom + 1 > at.y) high = middle
        else low = middle + 1
      }
      const placeOf = (row: HTMLElement | undefined) => row ? nodes.findIndex(node => node.rowKey === row.dataset['row']) : nodes.length
      const place = placeOf(rows[low])
      const rect = rows[low]?.getBoundingClientRect()
      if ((!rect || at.y < rect.top) && low > 0 && placeOf(rows[low - 1]) !== place - 1) return null
      const within = rect ? (at.y - rect.top + (at.y < rect.top && rect.top - at.y <= 1 ? 1 : 0)) / rect.height : -1
      const depth = start.depth + Math.round((at.x - from.x) / INDENT)
      for (const option of dropsAt(nodes, place, within, depth, start.id)) {
        const move = settleMove(index, option.move)
        if (move && allows(move)) return { ...option, move }
      }
      return null
    }
    const mark = () => {
      const into = drop?.into ? rowOf(drop.into) : null
      if (marked !== into) {
        marked?.removeAttribute('data-into')
        into?.setAttribute('data-into', '')
        marked = into
      }
      const closed = into && source.current.nodes.find(node => node.rowKey === drop!.into)?.open === false ? drop!.into! : undefined
      if (spring?.key !== closed) {
        clearTimeout(spring?.timer)
        spring = closed ? { key: closed, timer: setTimeout(() => source.current.open(closed), SPRING) } : undefined
      }
      const bar = line.current, spot = drop?.line, edge = spot && rowOf((spot.after ?? spot.before)!)
      if (bar) {
        bar.hidden = !edge
        if (edge) {
          const box = edge.getBoundingClientRect()
          bar.style.top = (spot.after ? box.bottom + .5 : box.top - .5) - root.current!.getBoundingClientRect().top + 'px'
          bar.style.setProperty('--depth', String(spot.depth))
        }
      }
      ghost.current?.toggleAttribute('data-denied', !drop)
      if (active.current) document.documentElement.dataset['treeDrag'] = drop ? 'move' : 'denied'
    }
    const tick = () => {
      frame = requestAnimationFrame(tick)
      if (!root.current) return end()
      if (!source.current.index.has(start.id)) return end()
      const scroller = scrollerOf(root.current)
      const view = scroller === document.scrollingElement ? { top: 0, bottom: innerHeight } : scroller.getBoundingClientRect()
      const inset = parseFloat(getComputedStyle(root.current).getPropertyValue('--scroll-fade-inset')) || 0
      const over = Math.min(0, at.y - view.top - inset - EDGE) + Math.max(0, at.y - view.bottom + EDGE)
      if (over) scroller.scrollTop += Math.sign(over) * Math.ceil(Math.min(1, Math.abs(over) / EDGE) ** 2 * FASTEST)
      if (ghost.current) ghost.current.style.transform = `translate(${at.x + 10}px, ${at.y + 8}px)`
      drop = find()
      mark()
    }
    const begin = () => {
      clearTimeout(hold)
      active.current = true
      try { row.setPointerCapture(pointerId) } catch {}
      setDrag(start.rowKey)
      frame = requestAnimationFrame(tick)
    }
    const end = () => {
      clearTimeout(hold)
      cancelAnimationFrame(frame)
      drop = null
      mark()
      delete document.documentElement.dataset['treeDrag']
      if (active.current) {
        const swallow = (click: Event) => { click.preventDefault(); click.stopPropagation() }
        window.addEventListener('click', swallow, true)
        setTimeout(() => { window.removeEventListener('click', swallow, true); active.current = false })
      }
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', end)
      window.removeEventListener('blur', end)
      window.removeEventListener('keydown', key, true)
      stop.current = null
      setDrag(null)
    }
    const move = (event: globalThis.PointerEvent) => {
      if (event.pointerId !== pointerId) return
      at.x = event.clientX
      at.y = event.clientY
      const moved = Math.hypot(at.x - from.x, at.y - from.y)
      if (active.current) return
      if (touch) { if (moved > TOUCH_SLOP) end() } else if (moved > SLOP) begin()
    }
    const up = (event: globalThis.PointerEvent) => {
      if (event.pointerId !== pointerId) return
      const result = active.current ? find() : null
      const rect = ghost.current?.getBoundingClientRect()
      end()
      if (result) source.current.drop(result.move, { x: rect?.left ?? at.x, y: rect?.top ?? at.y })
    }
    const key = (event: KeyboardEvent) => {
      if (!active.current) return
      event.preventDefault()
      event.stopPropagation()
      if (event.key === 'Escape') end()
    }
    if (touch) hold = setTimeout(begin, HOLD)
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', end)
    window.addEventListener('blur', end)
    window.addEventListener('keydown', key, true)
    stop.current = end
  }

  return { drag, ghost, line, press }
}
