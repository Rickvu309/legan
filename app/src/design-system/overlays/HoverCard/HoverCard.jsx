import { cloneElement, isValidElement, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { place } from '../Popover/Popover.jsx'
import { useInstant } from '../modality.js'
import './HoverCard.css'

// Linear's PopoverPeek / WorkbenchHoverCard: hover-triggered preview card with a safe pointer bridge.
// Opens after openDelay (300ms), stays open while pointer moves into the card, closes after closeDelay (120ms).
export function HoverCard({
  children, content, side = 'bottom', align = 'start', gap = 6, width = 280,
  openDelay = 300, closeDelay = 120, disabled = false, className = '',
}) {
  const [open, setOpen] = useState(false)
  const [pos, setPos] = useState({ left: -9999, top: -9999 })
  const triggerRef = useRef(null)
  const cardRef = useRef(null)
  const timer = useRef(null)
  const instant = useInstant()

  const clear = () => { clearTimeout(timer.current); timer.current = null }
  const scheduleOpen = () => {
    if (disabled) return
    clear()
    timer.current = setTimeout(() => setOpen(true), openDelay)
  }
  const scheduleClose = () => {
    clear()
    timer.current = setTimeout(() => setOpen(false), closeDelay)
  }

  useEffect(() => () => clear(), [])

  useLayoutEffect(() => {
    if (!open || !triggerRef.current || !cardRef.current) return
    const a = triggerRef.current.getBoundingClientRect()
    setPos(place(a, { width: cardRef.current.offsetWidth, height: cardRef.current.offsetHeight }, { side, align, gap }))
  }, [open, side, align, gap])

  useEffect(() => {
    if (!open) return
    const onKey = e => { if (e.key === 'Escape') setOpen(false) }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [open])

  const triggerProps = {
    ref: triggerRef,
    onPointerEnter: scheduleOpen,
    onPointerLeave: scheduleClose,
    onFocus: () => !disabled && setOpen(true),
    onBlur: scheduleClose,
  }

  return (
    <>
      {isValidElement(children) ? cloneElement(children, triggerProps) : <span {...triggerProps}>{children}</span>}
      {open && content && createPortal(
        <div
          ref={cardRef}
          role="dialog"
          className={'hcard ' + className}
          style={{ ...pos, width }}
          data-instant={instant || undefined}
          onPointerEnter={clear}
          onPointerLeave={scheduleClose}
        >
          {content}
        </div>,
        document.body,
      )}
    </>
  )
}
