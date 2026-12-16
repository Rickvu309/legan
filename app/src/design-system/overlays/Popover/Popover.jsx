import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useInstant } from '../modality.js'
import { useExit } from '../exit.js'
import { useLayer, returnTarget } from '../layers.js'
import './Popover.css'

/* ---------- Popover: anchored like Linear (edge aligned to trigger, 4px gap) ---------- */

// Position a floating box against an anchor rect.
// align: 'start' (left edges match) | 'center' | 'end' (right edges match); side: 'bottom' | 'top' | 'right' | 'left'
// offset (beside only): how far the box's top sits above the anchor's top, so a flyout's first row lines up with it
export function place(anchor, box, { align = 'start', side = 'bottom', gap = 4, offset = 6 } = {}) {
  const vw = innerWidth, vh = innerHeight
  let x, y
  const beside = side === 'right' || side === 'left'
  if (beside) {
    const right = anchor.right + gap, left = anchor.left - gap - box.width
    x = side === 'right' ? (right + box.width > vw - 8 ? left : right) : (left < 8 ? right : left)
    y = anchor.top - offset
  } else {
    x = align === 'center' ? (anchor.left + anchor.right - box.width) / 2
      : align === 'end' ? anchor.right - box.width : anchor.left
    y = side === 'top' ? anchor.top - gap - box.height : anchor.bottom + gap
    const above = anchor.top - gap - box.height
    const below = anchor.bottom + gap
    if (side === 'bottom' && y + box.height > vh - 8 && anchor.top > vh - anchor.bottom) y = above
    if (side === 'top' && above < 8 && anchor.top < vh - anchor.bottom) y = below
  }
  x = Math.max(8, Math.min(x, vw - box.width - 8))
  y = Math.max(8, Math.min(y, vh - box.height - 8))
  // scale in from the point nearest the trigger
  const ox = Math.min(Math.max(0, (beside ? (x > anchor.left ? anchor.right : anchor.left) : (anchor.left + anchor.right) / 2) - x), box.width)
  const oy = Math.min(Math.max(0, (beside ? (anchor.top + anchor.bottom) / 2 : (y > anchor.top ? anchor.bottom : anchor.top)) - y), box.height)
  return { left: x, top: y, '--origin': `${Math.round(ox)}px ${Math.round(oy)}px` }
}

export function useAnchorPosition(ref, anchor, { align, side, gap, offset }) {
  const [pos, setPos] = useState({ left: -9999, top: -9999 })
  useLayoutEffect(() => {
    const box = ref.current
    if (!box || !anchor) return
    const update = () => {
      const rect = anchor.getBoundingClientRect?.() ?? anchor
      setPos(place(rect, { width: box.offsetWidth, height: box.offsetHeight }, { align, side, gap, offset }))
    }
    update()
    const resize = new ResizeObserver(update)
    resize.observe(box)
    if (anchor instanceof Element) resize.observe(anchor)
    const scroll = e => { if (!box.contains(e.target)) update() }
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

export function Popover({
  anchor, onClose, align, side, gap, offset, width, className = '', children, style, role = 'dialog', label,
}) {
  const ref = useExit([[null, [{ opacity: 1, transform: 'scale(1)' }, { opacity: 0, transform: 'scale(.97)' }]]], 120)
  const instant = useInstant()
  const [trigger] = useState(() => anchor?.tabIndex >= 0 ? anchor : returnTarget())
  useLayer(ref, { onDismiss: onClose, trigger })
  const pos = useAnchorPosition(ref, anchor, { align, side, gap, offset })
  useEffect(() => {
    const down = e => {
      if (!ref.current || ref.current.contains(e.target) || anchor?.contains?.(e.target)) return
      // A submenu is portalled after its parent.
      const inner = e.target.closest?.('.popover')
      if (inner && ref.current.compareDocumentPosition(inner) & Node.DOCUMENT_POSITION_FOLLOWING) return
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

// usePopover(): const p = usePopover(); <button ref={p.ref} onClick={p.toggle}/> {p.open && <Popover anchor={p.anchor} onClose={p.close}/>}
export function usePopover() {
  const [open, setOpen] = useState(false)
  const ref = useRef(null)
  const close = useCallback(() => setOpen(false), [])
  return { open, ref, anchor: ref.current, close, toggle: () => setOpen(o => !o), show: () => setOpen(true) }
}
