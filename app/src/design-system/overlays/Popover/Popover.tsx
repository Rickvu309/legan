import { useCallback, useEffect, useLayoutEffect, useRef, useState, type AriaRole, type CSSProperties, type ReactNode, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { isViaKey, useInstant } from '../modality.ts'
import { useExit } from '../exit.ts'
import { DURATION } from '../../foundations/motion.ts'
import { useLayer, returnTarget, stops, type FocusTarget } from '../layers.ts'
import './Popover.css'

export type PopoverAlign = 'start' | 'center' | 'end'
export type PopoverSide = 'bottom' | 'top' | 'right' | 'left'

export interface AnchorRect {
  left: number
  right: number
  top: number
  bottom: number
}

export interface VirtualAnchor extends AnchorRect {
  contains?: undefined
  getAttribute?: undefined
  textContent?: undefined
}

export type PopoverAnchor = HTMLElement | VirtualAnchor

export interface PlaceOptions {
  align?: PopoverAlign
  side?: PopoverSide
  gap?: number
  offset?: number
}

export interface PopoverPosition {
  left: number
  top: number
  '--origin'?: string
}

export interface SafeInsets {
  top: number
  right: number
  bottom: number
  left: number
}

export function safeInsets(): SafeInsets {
  const style = getComputedStyle(document.documentElement)
  const inset = (side: keyof SafeInsets) => parseFloat(style.getPropertyValue('--safe-' + side)) || 0
  return { top: inset('top'), right: inset('right'), bottom: inset('bottom'), left: inset('left') }
}

export function place(anchor: AnchorRect, box: { width: number, height: number }, { align = 'start', side = 'bottom', gap = 4, offset = 6 }: PlaceOptions = {}): PopoverPosition {
  const safe = safeInsets()
  const vw = innerWidth - safe.right, vh = innerHeight - safe.bottom
  const minX = safe.left + 8, minY = safe.top + 8
  let x: number, y: number
  const beside = side === 'right' || side === 'left'
  if (beside) {
    const right = anchor.right + gap, left = anchor.left - gap - box.width
    x = side === 'right' ? (right + box.width > vw - 8 ? left : right) : (left < minX ? right : left)
    y = anchor.top - offset
  } else {
    x = align === 'center' ? (anchor.left + anchor.right - box.width) / 2
      : align === 'end' ? anchor.right - box.width : anchor.left
    y = side === 'top' ? anchor.top - gap - box.height : anchor.bottom + gap
    const above = anchor.top - gap - box.height
    const below = anchor.bottom + gap
    if (side === 'bottom' && y + box.height > vh - 8 && anchor.top - safe.top > vh - anchor.bottom) y = above
    if (side === 'top' && above < minY && anchor.top - safe.top < vh - anchor.bottom) y = below
  }
  x = Math.max(minX, Math.min(x, vw - box.width - 8))
  y = Math.max(minY, Math.min(y, vh - box.height - 8))
  const ox = Math.min(Math.max(0, (beside ? (x > anchor.left ? anchor.right : anchor.left) : (anchor.left + anchor.right) / 2) - x), box.width)
  const oy = Math.min(Math.max(0, (beside ? (anchor.top + anchor.bottom) / 2 : (y > anchor.top ? anchor.bottom : anchor.top)) - y), box.height)
  return { left: x, top: y, '--origin': `${Math.round(ox)}px ${Math.round(oy)}px` }
}

export function useAnchorPosition(ref: RefObject<HTMLElement | null>, anchor: PopoverAnchor | null | undefined, { align, side, gap, offset }: PlaceOptions): PopoverPosition {
  const [pos, setPos] = useState<PopoverPosition>({ left: -9999, top: -9999 })
  useLayoutEffect(() => {
    const box = ref.current
    if (!box || !anchor) return
    const update = () => {
      const rect = 'getBoundingClientRect' in anchor ? anchor.getBoundingClientRect() : anchor
      setPos(place(rect, { width: box.offsetWidth, height: box.offsetHeight }, { align, side, gap, offset }))
    }
    update()
    const resize = new ResizeObserver(update)
    resize.observe(box)
    if (anchor instanceof Element) resize.observe(anchor)
    const scroll = (e: Event) => { if (!box.contains(e.target as Node | null)) update() }
    window.addEventListener('resize', update)
    document.addEventListener('scroll', scroll, true)
    return () => {
      resize.disconnect()
      window.removeEventListener('resize', update)
      document.removeEventListener('scroll', scroll, true)
    }
  }, [ref, anchor, align, side, gap, offset])
  return pos
}

export interface PopoverProps {
  anchor?: PopoverAnchor | null
  onClose?: () => void
  align?: PopoverAlign
  side?: PopoverSide
  gap?: number
  offset?: number
  width?: CSSProperties['width']
  className?: string
  children?: ReactNode
  style?: CSSProperties
  role?: AriaRole
  label?: string
}

const TYPED = 'input, textarea, select, [contenteditable]'

export function Popover({
  anchor, onClose, align, side, gap, offset, width, className = '', children, style, role = 'dialog', label,
}: PopoverProps) {
  const ref = useExit<HTMLDivElement>([[null, [{ opacity: 1, transform: 'scale(1)' }, { opacity: 0, transform: 'scale(.97)' }]]], DURATION.fast)
  const instant = useInstant()
  const [trigger] = useState((): FocusTarget | null => anchor && 'tabIndex' in anchor && anchor.tabIndex >= 0 ? anchor : returnTarget())
  useLayer(ref, { onDismiss: onClose, trigger })
  const pos = useAnchorPosition(ref, anchor, { align, side, gap, offset })
  useEffect(() => {
    if (role !== 'dialog' || !isViaKey() || !trigger || document.activeElement !== trigger || trigger.matches(TYPED)) return
    if (ref.current) stops(ref.current)[0]?.focus({ preventScroll: true })
  }, [ref, role, trigger])
  useEffect(() => {
    const down = (e: MouseEvent) => {
      const target = e.target as Element
      if (!ref.current || ref.current.contains(target) || anchor?.contains?.(target)) return
      const inner = target.closest?.('.popover')
      if (inner && ref.current.compareDocumentPosition(inner) & Node.DOCUMENT_POSITION_FOLLOWING) return
      const held = document.activeElement
      if (held instanceof HTMLElement && ref.current.contains(held)) held.blur()
      onClose?.()
    }
    document.addEventListener('mousedown', down, true)
    return () => document.removeEventListener('mousedown', down, true)
  }, [anchor, onClose, ref])
  const name = label || anchor?.getAttribute?.('aria-label') || anchor?.textContent?.trim() || 'Options'
  return createPortal(
    <div ref={ref} className={'popover ' + className} style={{ ...pos, width, ...style }} role={role}
      aria-label={role === 'dialog' ? name : undefined} data-instant={instant || undefined}>{children}</div>,
    document.body)
}

export interface PopoverControl<T extends HTMLElement> {
  open: boolean
  ref: RefObject<T | null>
  anchor: T | null
  close: () => void
  toggle: () => void
  show: () => void
}

export function usePopover<T extends HTMLElement = HTMLElement>(): PopoverControl<T> {
  const [open, setOpen] = useState(false)
  const ref = useRef<T>(null)
  const close = useCallback(() => setOpen(false), [])
  return { open, ref, anchor: ref.current, close, toggle: () => setOpen(o => !o), show: () => setOpen(true) }
}
