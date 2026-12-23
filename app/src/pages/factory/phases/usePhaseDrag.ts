import { useEffect, useRef, useState, type CSSProperties, type PointerEvent, type RefObject } from 'react'

type Drag = { id: string; from: number; to: number; dy: number; step: number }

const SLOP = 4

const middle = (box: DOMRect): number => (box.top + box.bottom) / 2

export function usePhaseDrag(list: RefObject<HTMLElement | null>, ids: readonly string[], move: (id: string, to: number) => void) {
  const [drag, setDrag] = useState<Drag | null>(null)
  const stop = useRef<(() => void) | null>(null)
  useEffect(() => () => stop.current?.(), [])

  const press = (event: PointerEvent<HTMLElement>, id: string) => {
    if (stop.current || event.button !== 0 || !event.isPrimary || !list.current) return
    event.preventDefault()
    const { pointerId, clientY } = event
    const boxes = [...list.current.querySelectorAll(':scope > li')].map(row => row.getBoundingClientRect())
    const from = ids.indexOf(id)
    const own = boxes[from]
    if (!own) return
    const next = boxes[from + 1], last = boxes[from - 1]
    const step = next ? next.top - own.top : last ? own.bottom - last.bottom : own.height
    const lowest = boxes[0]!.top - own.top, highest = boxes.at(-1)!.bottom - own.bottom
    let now: Drag | null = null

    const follow = (e: globalThis.PointerEvent) => {
      if (e.pointerId !== pointerId) return
      const by = e.clientY - clientY
      if (!now && Math.abs(by) < SLOP) return
      const dy = Math.min(highest, Math.max(lowest, by))
      const at = middle(own) + dy
      const to = boxes.filter((box, i) => i !== from && (i < from ? middle(box) + own.height / 2 < at : middle(box) - own.height / 2 < at)).length
      now = { id, from, to, dy, step }
      setDrag(now)
    }
    const end = () => {
      window.removeEventListener('pointermove', follow)
      window.removeEventListener('pointerup', drop)
      window.removeEventListener('pointercancel', end)
      window.removeEventListener('blur', end)
      window.removeEventListener('keydown', key, true)
      stop.current = null
      setDrag(null)
    }
    const drop = (e: globalThis.PointerEvent) => {
      if (e.pointerId !== pointerId) return
      const { to } = now ?? { to: from }
      end()
      if (to !== from) move(id, to)
    }
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      e.stopPropagation()
      end()
    }
    window.addEventListener('pointermove', follow)
    window.addEventListener('pointerup', drop)
    window.addEventListener('pointercancel', end)
    window.addEventListener('blur', end)
    window.addEventListener('keydown', key, true)
    stop.current = end
  }

  const styleOf = (i: number): CSSProperties | undefined => {
    if (!drag) return undefined
    if (i === drag.from) return { transform: `translateY(${drag.dy}px)` }
    const shift = i > drag.from && i <= drag.to ? -drag.step : i < drag.from && i >= drag.to ? drag.step : 0
    return shift ? { transform: `translateY(${shift}px)` } : undefined
  }

  return { dragging: drag?.id ?? null, press, styleOf }
}
