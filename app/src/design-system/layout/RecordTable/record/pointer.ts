import type { PointerEvent } from 'react'

export interface Point {
  x: number
  y: number
}

export interface PointerDragPlan {
  holder: HTMLElement
  slop?: (moved: Point) => boolean
  begin: () => void
  frame: (at: Point) => void
  end: (at: Point | null) => void
}

const HOLD = 350
const TOUCH_SLOP = 8
const SLOP = 4
const EDGE = 40
const FASTEST = 14

export function edgePull(at: number, start: number, end: number): number {
  const over = Math.min(0, at - start - EDGE) + Math.max(0, at - end + EDGE)
  return Math.sign(over) * Math.ceil(Math.min(1, Math.abs(over) / EDGE) ** 2 * FASTEST)
}

export function startPointerDrag(event: PointerEvent<HTMLElement>, { holder, slop = moved => Math.hypot(moved.x, moved.y) >= SLOP, begin, frame, end }: PointerDragPlan): () => void {
  const { pointerId, target } = event
  const touch = event.pointerType === 'touch'
  const from = { x: event.clientX, y: event.clientY }
  const at = { ...from }
  let active = false
  let ticking = 0
  let hold: ReturnType<typeof setTimeout> | undefined

  const tick = () => {
    ticking = requestAnimationFrame(tick)
    frame(at)
  }
  const lift = () => {
    clearTimeout(hold)
    active = true
    getSelection()?.removeAllRanges()
    if (touch) target.dispatchEvent(new globalThis.PointerEvent('pointercancel', { bubbles: true, pointerId }))
    try { holder.setPointerCapture(pointerId) } catch {}
    begin()
    ticking = requestAnimationFrame(tick)
  }
  const stop = (kept: boolean) => {
    clearTimeout(hold)
    cancelAnimationFrame(ticking)
    window.removeEventListener('pointermove', move)
    window.removeEventListener('pointerup', up)
    window.removeEventListener('pointercancel', cancel)
    window.removeEventListener('blur', cancel)
    window.removeEventListener('keydown', key, true)
    if (!active) return
    active = false
    const swallow = (click: Event) => { click.preventDefault(); click.stopPropagation() }
    window.addEventListener('click', swallow, true)
    setTimeout(() => window.removeEventListener('click', swallow, true))
    end(kept ? at : null)
  }
  const move = (moved: globalThis.PointerEvent) => {
    if (moved.pointerId !== pointerId) return
    at.x = moved.clientX
    at.y = moved.clientY
    if (active) return
    const by = { x: at.x - from.x, y: at.y - from.y }
    if (touch) { if (Math.hypot(by.x, by.y) > TOUCH_SLOP) stop(false) } else if (slop(by)) lift()
  }
  const up = (raised: globalThis.PointerEvent) => {
    if (raised.pointerId !== pointerId) return
    at.x = raised.clientX
    at.y = raised.clientY
    stop(true)
  }
  const cancel = (cancelled: Event) => { if (cancelled.isTrusted) stop(false) }
  const key = (pressed: KeyboardEvent) => {
    if (!active) return
    pressed.preventDefault()
    pressed.stopPropagation()
    if (pressed.key === 'Escape') stop(false)
  }
  if (touch) hold = setTimeout(lift, HOLD)
  window.addEventListener('pointermove', move)
  window.addEventListener('pointerup', up)
  window.addEventListener('pointercancel', cancel)
  window.addEventListener('blur', cancel)
  window.addEventListener('keydown', key, true)
  return () => stop(false)
}
