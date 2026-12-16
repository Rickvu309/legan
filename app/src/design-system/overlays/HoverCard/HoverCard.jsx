import { cloneElement, isValidElement, useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useAnchorPosition } from '../Popover/Popover.jsx'
import { isViaKey, useInstant } from '../modality.js'
import './HoverCard.css'

// A read-only preview describes its trigger. Use a Popover for interactive content.
// It opens after a pause under the pointer, or at once when the keyboard moves focus into the trigger; a click doesn't open it.
export function HoverCard({
  children, content, side = 'bottom', align = 'start', gap = 6, width = 280,
  openDelay = 300, closeDelay = 120, disabled = false, className = '',
}) {
  const [anchor, setAnchor] = useState(null)
  const id = useId()
  const card = useRef(null)
  const timer = useRef(null)
  const instant = useInstant()
  const open = !!anchor && !disabled && !!content
  const pos = useAnchorPosition(card, open ? anchor : null, { side, align, gap })
  const clear = () => clearTimeout(timer.current)
  function show(target, delay) {
    clear()
    if (disabled || !target) return
    if (!delay) setAnchor(target)
    else timer.current = setTimeout(() => setAnchor(target), delay)
  }
  function hide() {
    clear()
    timer.current = setTimeout(() => setAnchor(null), closeDelay)
  }

  useEffect(() => {
    if (disabled) setAnchor(null)
    return () => clearTimeout(timer.current)
  }, [disabled])
  useEffect(() => {
    if (!open) return
    const dismiss = event => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      clear()
      setAnchor(null)
    }
    window.addEventListener('keydown', dismiss, true)
    return () => window.removeEventListener('keydown', dismiss, true)
  }, [open])

  const trigger = isValidElement(children) ? children : <span>{children}</span>
  return (
    <>
      <span style={{ display: 'contents' }}
        onPointerEnter={event => show(event.currentTarget.firstElementChild, openDelay)}
        onFocus={event => isViaKey() && show(event.currentTarget.firstElementChild, 0)} onPointerLeave={hide} onBlur={hide}>
        {open ? cloneElement(trigger, { 'aria-describedby': [trigger.props['aria-describedby'], id].filter(Boolean).join(' ') }) : trigger}
      </span>
      {open && createPortal(
        <div id={id} role="tooltip" ref={card} className={'hcard ' + className} style={{ ...pos, width }}
          data-instant={instant || undefined} onPointerEnter={clear} onPointerLeave={hide}>
          {content}
        </div>, document.body,
      )}
    </>
  )
}
