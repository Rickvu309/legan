import { cloneElement, isValidElement, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useAnchorPosition } from '../Popover/Popover.jsx'
import { isViaKey, useInstant } from '../modality.js'
import { exitGhost } from '../exit.js'
import { DURATION } from '../../foundations/motion.js'
import './HoverCard.css'

const WARM = 300
const EXIT = [[null, [{ opacity: 1, transform: 'scale(1)' }, { opacity: 0, transform: 'scale(.97)' }]]]

function Card({ cardRef, silent, ...props }) {
  useLayoutEffect(() => {
    const el = cardRef.current
    return () => { if (!silent.current) exitGhost(el, EXIT, DURATION.fast) }
  }, [cardRef, silent])
  return <div ref={cardRef} {...props} />
}
let lastKey = null
let closedAt = -Infinity
let current = null
let at = null
let moved = false
if (typeof document !== 'undefined') {
  document.addEventListener('keydown', e => { lastKey = e.key }, true)
  document.addEventListener('pointerdown', () => { lastKey = null }, true)
  document.addEventListener('pointermove', e => {
    if (!e.isTrusted) { moved = true; return }
    moved = !at || at.x !== e.clientX || at.y !== e.clientY
    at = { x: e.clientX, y: e.clientY }
  }, true)
}
const warm = () => current !== null || performance.now() - closedAt < WARM

export function HoverCard({
  children, content, side = 'bottom', align = 'start', gap = 6, width = 280,
  openDelay = 300, closeDelay = 120, disabled = false, className = '',
}) {
  const [anchor, setAnchor] = useState(null)
  const [quick, setQuick] = useState(false)
  const id = useId()
  const card = useRef(null)
  const timer = useRef(null)
  const pressed = useRef(false)
  const armed = useRef(false)
  const silent = useRef(false)
  const instant = useInstant()
  const open = !!anchor && !disabled && !!content
  const pos = useAnchorPosition(card, open ? anchor : null, { side, align, gap })
  const clear = () => clearTimeout(timer.current)
  function show(target, delay) {
    clear()
    if (disabled || !target) return
    const now = !delay || warm()
    setQuick(now && !!delay)
    if (now) setAnchor(target)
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
    silent.current = false
    const close = () => { clear(); silent.current = true; setAnchor(null) }
    if (current) current()
    current = close
    return () => {
      if (current === close) current = null
      if (!pressed.current) closedAt = performance.now()
    }
  }, [open])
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
        onPointerMove={event => {
          if (!moved || armed.current || pressed.current) return
          armed.current = true
          show(event.currentTarget.firstElementChild, openDelay)
        }}
        onPointerDown={() => { pressed.current = true; armed.current = false; clear(); silent.current = true; setAnchor(null) }}
        onFocus={event => isViaKey() && lastKey === 'Tab' && show(event.currentTarget.firstElementChild, 0)} onPointerLeave={() => { pressed.current = false; armed.current = false; hide() }} onBlur={hide}>
        {open ? cloneElement(trigger, { 'aria-describedby': [trigger.props['aria-describedby'], id].filter(Boolean).join(' ') }) : trigger}
      </span>
      {open && createPortal(
        <Card id={id} role="tooltip" cardRef={card} silent={silent} className={'hcard ' + className} style={{ ...pos, width }}
          data-instant={instant || quick || undefined} onPointerEnter={clear} onPointerLeave={hide}>
          {content}
        </Card>, document.body,
      )}
    </>
  )
}
