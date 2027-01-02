import { cloneElement, isValidElement, useEffect, useId, useLayoutEffect, useRef, useState, type ComponentPropsWithoutRef, type ReactNode, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { useAnchorPosition, type PopoverAlign, type PopoverSide } from '../Popover/Popover.tsx'
import { isViaKey, useInstant } from '../modality.ts'
import { exitGhost, type ExitPart } from '../exit.ts'
import { DURATION, HOVER } from '../../foundations/motion.ts'
import './HoverCard.css'

const EXIT: readonly ExitPart[] = [[null, [{ opacity: 1, transform: 'scale(1)' }, { opacity: 0, transform: 'scale(.97)' }]]]

interface CardProps extends ComponentPropsWithoutRef<'div'> {
  cardRef: RefObject<HTMLDivElement | null>
  silent: RefObject<boolean>
}

function Card({ cardRef, silent, ...props }: CardProps) {
  useLayoutEffect(() => {
    const el = cardRef.current
    return () => { if (!silent.current) exitGhost(el, EXIT, DURATION.fast) }
  }, [cardRef, silent])
  return <div ref={cardRef} {...props} />
}
let lastKey: string | null = null
let closedAt = -Infinity
let current: (() => void) | null = null
let at: { x: number, y: number } | null = null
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
const warm = () => current !== null || performance.now() - closedAt < HOVER.warm

export interface HoverCardProps {
  children?: ReactNode
  content?: ReactNode
  side?: PopoverSide
  align?: PopoverAlign
  gap?: number
  width?: number | string
  openDelay?: number
  closeDelay?: number
  disabled?: boolean
  className?: string
}

export function HoverCard({
  children, content, side = 'bottom', align = 'start', gap = 6, width = 280,
  openDelay = HOVER.open, closeDelay = 120, disabled = false, className = '',
}: HoverCardProps) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  const [quick, setQuick] = useState(false)
  const id = useId()
  const card = useRef<HTMLDivElement>(null)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const pressed = useRef(false)
  const armed = useRef(false)
  const silent = useRef(false)
  const instant = useInstant()
  const open = !!anchor && !disabled && !!content
  const pos = useAnchorPosition(card, open ? anchor : null, { side, align, gap })
  const clear = () => clearTimeout(timer.current)
  function show(target: HTMLElement | null, delay: number) {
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
    const dismiss = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      clear()
      setAnchor(null)
    }
    window.addEventListener('keydown', dismiss, true)
    return () => window.removeEventListener('keydown', dismiss, true)
  }, [open])

  const trigger = isValidElement<{ 'aria-describedby'?: string }>(children) ? children : <span>{children}</span>
  return (
    <>
      <span style={{ display: 'contents' }}
        onPointerMove={event => {
          if (!moved || armed.current || pressed.current) return
          armed.current = true
          show(event.currentTarget.firstElementChild as HTMLElement | null, openDelay)
        }}
        onPointerDown={() => { pressed.current = true; armed.current = false; clear(); silent.current = true; setAnchor(null) }}
        onFocus={event => isViaKey() && lastKey === 'Tab' && show(event.currentTarget.firstElementChild as HTMLElement | null, 0)} onPointerLeave={() => { pressed.current = false; armed.current = false; hide() }} onBlur={hide}>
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
