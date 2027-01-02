import { useLayoutEffect, useRef, useState, type RefObject } from 'react'
import type { Room } from './tableLayout.ts'

export function useRoom(): [RefObject<HTMLDivElement | null>, Room | null] {
  const ref = useRef<HTMLDivElement>(null)
  const [room, setRoom] = useState<Room | null>(null)
  useLayoutEffect(() => {
    const box = ref.current
    if (!box) return
    const measure = () => setRoom(before => {
      const [width, height] = [box.offsetWidth, box.offsetHeight]
      return !width || (before?.width === width && before.height === height) ? before : { width, height }
    })
    measure()
    const watch = new ResizeObserver(measure)
    watch.observe(box)
    return () => watch.disconnect()
  }, [])
  return [ref, room]
}
