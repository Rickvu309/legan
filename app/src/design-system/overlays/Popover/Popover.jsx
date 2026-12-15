import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useInstant } from '../modality.js'
import { exitGhost } from '../exit.js'
import './Popover.css'

/* ---------- Popover: anchored like Linear (edge aligned to trigger, 4px gap) ---------- */

// Position a floating box against an anchor rect.
// align: 'start' (left edges match) | 'end' (right edges match); side: 'bottom' | 'top' | 'right'
export function place(anchor, box, { align = 'start', side = 'bottom', gap = 4 } = {}) {
  const vw = innerWidth, vh = innerHeight
  let x, y
  if (side === 'right') {
    x = anchor.right + gap; y = anchor.top - 6
    if (x + box.width > vw - 8) x = anchor.left - gap - box.width
  } else {
    x = align === 'end' ? anchor.right - box.width : anchor.left
    y = side === 'top' ? anchor.top - gap - box.height : anchor.bottom + gap
    if (side === 'bottom' && y + box.height > vh - 8) y = Math.max(8, anchor.top - gap - box.height)
  }
  x = Math.min(Math.max(8, x), vw - box.width - 8)
  y = Math.min(Math.max(8, y), vh - box.height - 8)
  // scale in from the point nearest the trigger
  const ox = Math.min(Math.max(0, (side === 'right' ? (x > anchor.left ? anchor.right : anchor.left) : (anchor.left + anchor.right) / 2) - x), box.width)
  const oy = Math.min(Math.max(0, (side === 'right' ? (anchor.top + anchor.bottom) / 2 : (y > anchor.top ? anchor.bottom : anchor.top)) - y), box.height)
  return { left: x, top: y, '--origin': `${Math.round(ox)}px ${Math.round(oy)}px` }
}

// the last trigger that opened a popover; a dialog opened from a menu returns focus here
let lastAnchor = null
export const getLastAnchor = () => lastAnchor

export function Popover({ anchor, onClose, align, side, gap, width, className = '', children, style }) {
  const ref = useRef(null)
  if (anchor?.focus && !anchor.closest?.('.popover')) lastAnchor = anchor
  const instant = useInstant()
  const [pos, setPos] = useState({ left: -9999, top: -9999 })
  useLayoutEffect(() => () => exitGhost(ref.current, [[null, [{ opacity: 1, transform: 'scale(1)' }, { opacity: 0, transform: 'scale(.97)' }]]], 120), [])
  useLayoutEffect(() => {
    if (!ref.current || !anchor) return
    const a = anchor.getBoundingClientRect ? anchor.getBoundingClientRect() : anchor
    // offset sizes: the open animation scales the box, which would skew getBoundingClientRect
    setPos(place(a, { width: ref.current.offsetWidth, height: ref.current.offsetHeight }, { align, side, gap }))
  }, [anchor, align, side, gap])
  useEffect(() => {
    const down = e => {
      if (!ref.current || ref.current.contains(e.target) || (anchor?.contains && anchor.contains(e.target))) return
      // a popover opened from this one (a submenu) sits later in the page: clicking it is not an outside click
      const inner = e.target.closest?.('.popover')
      if (inner && ref.current.compareDocumentPosition(inner) & Node.DOCUMENT_POSITION_FOLLOWING) return
      onClose?.()
    }
    const key = e => { if (e.key === 'Escape') { e.stopPropagation(); onClose?.() } }
    document.addEventListener('mousedown', down, true)
    document.addEventListener('keydown', key, true)
    return () => { document.removeEventListener('mousedown', down, true); document.removeEventListener('keydown', key, true) }
  }, [anchor, onClose])
  return createPortal(
    <div ref={ref} className={'popover ' + className} style={{ ...pos, width, ...style }} role="dialog" data-instant={instant || undefined}>{children}</div>,
    document.body)
}

// usePopover(): const p = usePopover(); <button ref={p.ref} onClick={p.toggle}/> {p.open && <Popover anchor={p.anchor} onClose={p.close}/>}
export function usePopover() {
  const [open, setOpen] = useState(false)
  const ref = useRef(null)
  const close = useCallback(() => setOpen(false), [])
  return { open, ref, anchor: ref.current, close, toggle: () => setOpen(o => !o), show: () => setOpen(true) }
}
