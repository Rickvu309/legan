import { cloneElement, isValidElement, useEffect, useEffectEvent, useId, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Keys } from '../../components/data-display/Kbd/Kbd.tsx'
import { useCutTip } from '../../hooks/useCut.ts'
import { hasOpenLayer } from '../layers.ts'
import { focusMovedByKey } from '../modality.ts'
import './Tooltip.css'

export interface TooltipProps {
  tap?: boolean
  whileExpanded?: boolean
  chosen?: boolean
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

interface Shown {
  root: HTMLElement
  chosen: boolean
  hide: () => void
  close: () => void
}

interface Watch {
  check: () => void
  stop: () => void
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
let shown: Shown | null = null
const PRESS = 500
const SLOP = 10
const afterTouch = () => Date.now() - touchedAt < 1000
const clamp = (v: number, max: number) => Math.max(8, Math.min(v, max - 8))

export function Tooltip({ tap, whileExpanded, chosen = false, label, keys, children, side = 'bottom', align = 'center' }: TooltipProps) {
  const [tip, setTip] = useState<Tip | null>(null)
  const [pos, setPos] = useState<TipPosition | null>(null)
  const id = useId()
  const ref = useRef<HTMLDivElement>(null)
  const root = useRef<HTMLSpanElement>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | number>(0)
  const watched = useRef<Watch | null>(null)
  const latest = useRef(label)
  const press = useRef<Held | null>(null)
  const covers = (target: Element) => !whileExpanded && target.getAttribute('aria-expanded') === 'true'
  const read = () => typeof latest.current === 'function' ? latest.current() : latest.current
  const isShown = () => !!shown && shown.root === root.current
  function stopTimer() {
    clearTimeout(timer.current)
    timer.current = 0
  }
  function close() {
    if (isShown()) {
      tipClosedAt = Date.now()
      shown = null
    }
    setTip(null)
    setPos(null)
  }
  function hide() {
    stopTimer()
    watched.current?.stop()
    close()
  }
  function open(next: Tip) {
    const own = root.current
    if (!own) return
    if (shown && shown.root !== own) {
      if (own.contains(shown.root) || (shown.chosen && shown.root.isConnected && !chosen)) return
      if (shown.root.contains(own)) shown.close()
      else shown.hide()
    }
    shown = { root: own, chosen, hide, close }
    setTip(next)
  }
  function watch(target: Element, reopen?: () => void) {
    watched.current?.stop()
    const check = () => {
      const text = target.isConnected && read()
      if (isShown()) {
        if (text) setTip(was => was && { ...was, text, rect: target.getBoundingClientRect() })
        else close()
      } else if (text && !timer.current) reopen?.()
    }
    const size = typeof latest.current === 'function' ? new ResizeObserver(check) : null
    const words = size && new MutationObserver(check)
    for (const el of size ? [target, ...target.querySelectorAll('*')] : []) size!.observe(el)
    words?.observe(target, { characterData: true, childList: true, subtree: true })
    watched.current = { check, stop: () => { size?.disconnect(); words?.disconnect(); watched.current = null } }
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
      if (!target.isConnected || covers(target)) return
      held.shown = true
      stopTimer()
      watch(target)
      open({ target, rect: target.getBoundingClientRect(), instant: true, touch: true, text })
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
  function show(target: Element | null, keyboard: boolean, atRest = false) {
    if (!target || isShown()) return
    const later = () => {
      stopTimer()
      const instant = keyboard || (!atRest && Date.now() - tipClosedAt < 400)
      timer.current = setTimeout(() => {
        timer.current = 0
        const text = read()
        if (text && target.isConnected && !covers(target)) {
          open({ target, rect: target.getBoundingClientRect(), instant, keyboard, text })
        }
      }, instant ? 0 : 500)
    }
    watch(target, later)
    if (read()) later()
  }
  const says = typeof label === 'function' || !!label
  useLayoutEffect(() => { latest.current = label })
  useEffect(() => { watched.current?.check() }, [says])
  const choose = useEffectEvent(() => { show(root.current?.firstElementChild ?? null, false, true) })
  const leave = useEffectEvent(hide)
  useEffect(() => {
    if (!chosen) return
    choose()
    return () => leave()
  }, [chosen])
  useEffect(() => () => { clearTimeout(timer.current); clearTimeout(press.current?.timer); watched.current?.stop() }, [])
  useLayoutEffect(() => {
    if (!tip || !ref.current) return
    const { rect } = tip
    const { offsetWidth: w, offsetHeight: h } = ref.current
    let left = align === 'start' ? rect.left - 7 : rect.left + (rect.width - w) / 2
    let top = rect.bottom + 8
    let at: TipPosition['at'] = null
    const fitsRight = rect.right + 8 + w <= innerWidth - 8
    const fitsLeft = rect.left - w - 8 >= 8
    if (side === 'right' || (tip.touch && rect.top < h + 16 && (fitsRight || fitsLeft))) {
      left = fitsRight ? rect.right + 8 : rect.left - w - 8
      top = rect.top + (rect.height - h) / 2
      at = left > rect.left ? 'tip-right' : 'tip-left'
    } else if (((side === 'top' || tip.touch) && rect.top >= h + 16) || top + h > innerHeight - 8) {
      top = rect.top - h - 8
      at = 'up'
    }
    setPos({ left: clamp(left, innerWidth - w), top: clamp(top, innerHeight - h), at })
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      hide()
      if (!tip.keyboard && hasOpenLayer() || tip.target.closest('[data-escape-passes]')) return
      e.preventDefault()
      e.stopPropagation()
    }
    const scroll = (e: Event) => {
      const now = tip.target.getBoundingClientRect()
      const moved = tip.touch || now.left !== rect.left || now.top !== rect.top
      if ((!tap && tip.touch) || (moved && (e.target as Node).contains?.(tip.target))) hide()
    }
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
  const text = tip && (typeof label === 'function' ? tip.text : label)
  const child = text && isValidElement<{ 'aria-describedby'?: string }>(children)
    ? cloneElement(children, { 'aria-describedby': [children.props['aria-describedby'], id].filter(Boolean).join(' ') })
    : children
  return (
    <span ref={root} style={{ display: 'contents' }}
      onMouseEnter={e => { if (!afterTouch()) show(e.currentTarget.firstElementChild, false) }}
      onMouseOver={() => { if (!afterTouch()) watched.current?.check() }}
      onFocus={e => { if (focusMovedByKey()) show(e.target, true) }}
      onMouseLeave={() => { if (!afterTouch()) hide() }} onMouseDown={() => { if (!afterTouch()) hide() }}
      onBlur={() => { if (!tip?.touch) hide() }}
      onPointerDown={pressStart} onPointerMove={pressMove} onPointerUp={e => {
        const held = press.current
        if (tap && held && !held.shown && e.pointerType === 'touch') {
          const { target } = held
          watch(target)
          open({ target, rect: target.getBoundingClientRect(), instant: true, touch: true, text: read() })
        }
        release()
      }} onPointerCancel={cancelPress}
      onContextMenu={e => { const menu = e.nativeEvent; setTimeout(() => { if (menu.defaultPrevented) cancelPress() }) }}>
      {child}
      {tip && text && createPortal(
        <div ref={ref} id={id} role="tooltip" className={'tooltip' + (pos?.at ? ' ' + pos.at : '')}
          data-instant={tip.instant || undefined} style={pos ? { left: pos.left, top: pos.top } : { visibility: 'hidden' }}>
          {text}{keys && <Keys keys={keys} />}
        </div>, document.body)}
    </span>
  )
}

export function CutText({ className, chosen, children }: { className?: string; chosen?: boolean; children: string }) {
  const [ref, tip] = useCutTip<HTMLSpanElement>(children)
  return <Tooltip label={tip} chosen={chosen}><span ref={ref} className={className}>{children}</span></Tooltip>
}
