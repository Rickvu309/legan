import { useLayoutEffect, useState, type RefObject } from 'react'

export const TEXT = 600
export const GUTTER = 64
const DETAILS = 300
const HEAD = 680

export type Room = { room: 'wide' | 'middle' | 'narrow' | 'small' | null; beside: boolean; both: boolean }

const roomFor = (width: number): Room => {
  const beside = width >= TEXT + GUTTER + DETAILS
  const both = width >= TEXT + GUTTER + DETAILS * 2
  return { room: both ? 'wide' : beside ? 'middle' : width >= HEAD ? 'narrow' : 'small', beside, both }
}

export function useRoom(row: RefObject<HTMLElement | null>): Room {
  const [room, setRoom] = useState<Room>({ room: null, beside: true, both: false })
  useLayoutEffect(() => {
    const el = row.current
    if (!el) return
    const measure = () => setRoom(now => {
      const next = roomFor(el.clientWidth)
      return next.room === now.room ? now : next
    })
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [row])
  return room
}
