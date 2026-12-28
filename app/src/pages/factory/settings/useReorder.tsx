import { useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { IconButton } from '../../../design-system/index.ts'

export function useReorder(length: number, place: (id: string, to: number) => void) {
  const list = useRef<HTMLUListElement>(null)
  const [drag, setDrag] = useState<{ id: string; to: number } | null>(null)
  const grab = (id: string, from: number) => (event: PointerEvent<HTMLElement>) => {
    if (event.button !== 0 || drag || length < 2) return
    const grip = event.currentTarget
    const pointer = event.pointerId
    let to = from
    const stop = new AbortController()
    grip.setPointerCapture(pointer)
    setDrag({ id, to })
    const end = (keep: boolean) => {
      stop.abort()
      setDrag(null)
      if (keep) place(id, to)
    }
    const on = <K extends keyof HTMLElementEventMap>(type: K, run: (e: HTMLElementEventMap[K]) => void) => grip.addEventListener(type, run, { signal: stop.signal })
    on('pointermove', e => {
      if (e.pointerId !== pointer || !list.current) return
      const y = e.clientY - list.current.getBoundingClientRect().top
      const others = [...list.current.children].filter((one): one is HTMLElement => one instanceof HTMLElement && one.dataset['id'] !== id)
      const next = others.filter(one => one.offsetTop + one.offsetHeight / 2 < y).length
      if (next === to) return
      to = next
      setDrag({ id, to })
    })
    on('pointerup', () => end(true))
    on('pointercancel', () => end(false))
    window.addEventListener('keydown', e => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      e.stopPropagation()
      end(false)
    }, { signal: stop.signal, capture: true })
  }
  const move = (id: string, n: number) => {
    const by = (step: 1 | -1) => place(id, n + step)
    const keys = (e: KeyboardEvent) => {
      if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return
      e.preventDefault()
      e.stopPropagation()
      by(e.key === 'ArrowUp' ? -1 : 1)
    }
    return { first: n === 0, last: n === length - 1, dragging: drag?.id === id, by, keys, grab: grab(id, n) }
  }
  return { list, drag, move }
}

export type Move = ReturnType<ReturnType<typeof useReorder>['move']>

export function Grip({ name, move }: { name: string; move: Move }) {
  return <span className="fac-set-handle"><IconButton icon="facGrip" size="sm" className="fac-set-grip" label={`Reorder ${name}`} tooltip="Drag to reorder" keys="Alt ↑↓" aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown" onPointerDown={move.grab} /></span>
}
