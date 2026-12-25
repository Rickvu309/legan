import { cloneElement, isValidElement, useEffect, useId, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Keys } from '../../components/data-display/Kbd/Kbd.tsx'
import { hasOpenLayer } from '../layers.ts'
import { focusMovedByKey } from '../modality.ts'
import './Tooltip.css'

export interface TooltipProps {
  tap?: boolean
  active?: boolean
  label?: ReactNode | (() => ReactNode)
  keys?: string | string[]
  children?: ReactNode
  side?: 'bottom' | 'top' | 'right'
  align?: 'center' | 'start'
}

interface Tip {
  text: ReactNode
  target: Element
  rect: DOMRect
  instant: boolean
  keyboard?: boolean
  touch?: boolean
}

interface TipPosition {
  left: number
  top: number
  at: 'tip-right' | 'tip-left' | 'up' | null
}

interface Held {
  target: Element
  x: number
  y: number
  shown: boolean
  timer?: ReturnType<typeof setTimeout>
}

let tipClosedAt = 0
let touchedAt = 0
const PRESS = 500
const SLOP = 10
const afterTouch = () => Date.now() - touchedAt < 1000
const clamp = (v: number, max: number) => Math.max(8, Math.min(v, max - 8))

export function Tooltip({ tap, active, label, keys, children, side = 'bottom', align = 'center' }: TooltipProps) {
  const [tip, setTip] = useState<Tip | null>(null)
  const [pos, setPos] = useState<TipPosition | null>(null)
  const id = useId()
  const ref = useRef<HTMLDivElement>(null)
  const around = useRef<HTMLSpanElement>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | number>(0)
  const press = useRef<Held | null>(null)
  const read = () => typeof label === 'function' ? label() : label
  function hide() {
    clearTimeout(timer.current)
    if (tip) tipClosedAt = Date.now()
    setTip(null)
    setPos(null)
  }
  function release() {
    const held = press.current
    if (!held) return
    clearTimeout(held.timer)
    held.target.removeAttribute('data-tip-press')
    press.current = null
    if (!held.shown) return
    const swallow = (e: MouseEvent) => {
      if (!held.target.contains(e.target as Node)) return
      e.preventDefault()
      e.stopPropagation()
    }
    window.addEventListener('click', swallow, true)
    setTimeout(() => window.removeEventListener('click', swallow, true), 600)
  }
  function pressStart(e: ReactPointerEvent<HTMLSpanElement>) {
    if (e.pointerType !== 'touch') return
    touchedAt = Date.now()
    release()
    const target = e.currentTarget.firstElementChild
    const text = !tip && target && read()
    if (!target || !text) return
    target.setAttribute('data-tip-press', '')
    const held: Held = { target, x: e.clientX, y: e.clientY, shown: false }
    held.timer = setTimeout(() => {
      if (!target.isConnected || target.getAttribute('aria-expanded') === 'true') return
      held.shown = true
      clearTimeout(timer.current)
      setTip({ target, rect: target.getBoundingClientRect(), instant: true, touch: true, text })
    }, PRESS)
    press.current = held
  }
  function pressMove(e: ReactPointerEvent<HTMLSpanElement>) {
    const held = press.current
    if (held && Math.hypot(e.clientX - held.x, e.clientY - held.y) > SLOP) cancelPress()
  }
  function cancelPress() {
    const held = press.current
    if (!held) return
    clearTimeout(held.timer)
    held.target.removeAttribute('data-tip-press')
    press.current = null
    if (held.shown) hide()
  }
  function show(target: Element | null, keyboard: boolean) {
    const text = !tip && target && read()
    if (!target || !text) return
    clearTimeout(timer.current)
    const instant = keyboard || Date.now() - tipClosedAt < 400
    timer.current = setTimeout(() => {
      if (target.isConnected && target.getAttribute('aria-expanded') !== 'true') {
        setTip({ target, rect: target.getBoundingClientRect(), instant, keyboard, text })
      }
    }, instant ? 0 : 500)
  }
  useEffect(() => () => { clearTimeout(timer.current); clearTimeout(press.current?.timer) }, [])
  useEffect(() => {
    if (active === undefined) return
    if (!active) hide()
    else if (!afterTouch()) show(around.current?.firstElementChild ?? null, false)
  }, [active])
  useLayoutEffect(() => {
    if (!tip || !ref.current) return
    const { rect } = tip
    const { offsetWidth: w, offsetHeight: h } = ref.current
    let left = align === 'start' ? rect.left - 7 : rect.left + (rect.width - w) / 2
    let top = rect.bottom + 8
    let at: TipPosition['at'] = null
    const fitsRight = rect.right + 8 + w <= innerWidth - 8
    const fitsLeft = rect.left - w - 8 >= 8
    if ((side === 'right' || (tip.touch && rect.top < h + 16)) && (fitsRight || fitsLeft)) {
      left = fitsRight ? rect.right + 8 : rect.left - w - 8
      top = rect.top + (rect.height - h) / 2
      at = left > rect.left ? 'tip-right' : 'tip-left'
    } else if (((side !== 'bottom' || tip.touch) && rect.top >= h + 16) || top + h > innerHeight - 8) {
      top = rect.top - h - 8
      at = 'up'
    }
    setPos({ left: clamp(left, innerWidth - w), top: clamp(top, innerHeight - h), at })
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      hide()
      if (!tip.keyboard && hasOpenLayer()) return
      e.preventDefault()
      e.stopPropagation()
    }
    const scroll = (e: Event) => { if ((!tap && tip.touch) || (e.target as Node).contains?.(tip.target)) hide() }
    const touch = (e: PointerEvent) => { if (e.pointerType === 'touch') hide() }
    window.addEventListener('keydown', key, true)
    window.addEventListener('scroll', scroll, true)
    window.addEventListener('resize', hide)
    if (tip.touch) window.addEventListener('pointerdown', touch, true)
    return () => {
      window.removeEventListener('keydown', key, true)
      window.removeEventListener('scroll', scroll, true)
      window.removeEventListener('resize', hide)
      window.removeEventListener('pointerdown', touch, true)
    }
  }, [tip, side, align, tap])

  if (label === false) return children
  const child = tip && isValidElement<{ 'aria-describedby'?: string }>(children)
    ? cloneElement(children, { 'aria-describedby': [children.props['aria-describedby'], id].filter(Boolean).join(' ') })
    : children
  return (
    <span ref={around} style={{ display: 'contents' }}
      onMouseEnter={e => { if (!afterTouch()) show(e.currentTarget.firstElementChild, false) }}
      onFocus={e => { if (focusMovedByKey()) show(e.target, true) }}
      onMouseLeave={() => { if (!afterTouch()) hide() }} onMouseDown={() => { if (!afterTouch()) hide() }}
      onBlur={() => { if (!tip?.touch) hide() }}
      onPointerDown={pressStart} onPointerMove={pressMove} onPointerUp={e => {
        const held = press.current
        if (tap && held && !held.shown && e.pointerType === 'touch') {
          const { target } = held
          setTip({ target, rect: target.getBoundingClientRect(), instant: true, touch: true, text: read() })
        }
        release()
      }} onPointerCancel={cancelPress}
      onContextMenu={e => { const menu = e.nativeEvent; setTimeout(() => { if (menu.defaultPrevented) cancelPress() }) }}>
      {child}
      {tip && createPortal(
        <div ref={ref} id={id} role="tooltip" className={'tooltip' + (side === 'right' ? ' beside' : '') + (pos?.at ? ' ' + pos.at : '')}
          data-instant={tip.instant || undefined} style={pos ? { left: pos.left, top: pos.top } : { visibility: 'hidden' }}>
          {typeof label === 'function' ? tip.text : label}{keys && <Keys keys={keys} />}
        </div>, document.body)}
    </span>
  )
}
