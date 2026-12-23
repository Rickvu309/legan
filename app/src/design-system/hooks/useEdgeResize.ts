import { useRef, useState, type HTMLAttributes, type KeyboardEvent, type PointerEvent } from 'react'
import { clampSize, sizeFromKey, useStoredSize } from './useStoredSize.ts'

export interface EdgeResizeOptions {
  storageKey: string
  initial: number
  min: number
  max: number
  edge: 'left' | 'right'
  label: string
  controls?: string
}

export interface EdgeResize {
  size: number
  dragging: boolean
  handle: HTMLAttributes<HTMLDivElement>
}

export function useEdgeResize({ storageKey, initial, min, max, edge, label, controls }: EdgeResizeOptions): EdgeResize {
  const [stored, commit] = useStoredSize(storageKey, { initial, min, max: Infinity })
  const [drag, setDrag] = useState<{ size: number, off: boolean } | null>(null)
  const start = useRef<{ x: number, size: number } | null>(null)
  const high = Math.max(min, max)
  const size = clampSize(drag?.size ?? stored, min, high)
  const grows = edge === 'right' ? 1 : -1

  const down = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    start.current = { x: event.clientX, size }
    setDrag({ size, off: false })
  }
  const move = (event: PointerEvent<HTMLDivElement>) => {
    event.currentTarget.style.setProperty('--y', event.clientY - event.currentTarget.getBoundingClientRect().top + 'px')
    if (!start.current) return
    const raw = start.current.size + (event.clientX - start.current.x) * grows
    const next = clampSize(raw, min, high)
    setDrag({ size: next, off: Math.abs(raw - next) > 4 })
  }
  const up = () => {
    if (!start.current) return
    const moved = drag && drag.size !== start.current.size
    start.current = null
    setDrag(null)
    if (moved) commit(drag.size)
  }
  const key = (event: KeyboardEvent<HTMLDivElement>) => {
    const mirrored = event.key === 'ArrowLeft' ? 'ArrowRight' : event.key === 'ArrowRight' ? 'ArrowLeft' : event.key
    const next = sizeFromKey({ key: edge === 'right' ? event.key : mirrored, shiftKey: event.shiftKey }, size, { min, max: high })
    if (next == null) return
    event.preventDefault()
    commit(clampSize(next, min, high))
  }

  return {
    size,
    dragging: !!drag,
    handle: {
      className: 'side-resize' + (drag ? ' dragging' : '') + (drag?.off ? ' off' : ''),
      role: 'separator', 'aria-orientation': 'vertical', 'aria-label': 'Resize ' + label, 'aria-controls': controls,
      'aria-valuenow': size, 'aria-valuemin': min, 'aria-valuemax': high, tabIndex: 0,
      onPointerDown: down, onPointerMove: move, onPointerUp: up, onPointerCancel: up, onLostPointerCapture: up,
      onDoubleClick: () => commit(initial), onKeyDown: key,
    },
  }
}
