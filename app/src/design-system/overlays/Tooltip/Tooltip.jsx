import { cloneElement, isValidElement, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Keys } from '../../components/data-display/Kbd/Kbd.jsx'
import './Tooltip.css'

let tipClosedAt = 0
const clamp = (v, max) => Math.max(8, Math.min(v, max - 8))

export function Tooltip({ label, keys, children, side = 'bottom', align = 'center' }) {
  const [tip, setTip] = useState(null)
  const [pos, setPos] = useState(null)
  const id = useId()
  const ref = useRef(null)
  const timer = useRef(0)
  function hide() {
    clearTimeout(timer.current)
    if (tip) tipClosedAt = Date.now()
    setTip(null)
    setPos(null)
  }
  function show(target, keyboard) {
    if (!target || tip) return
    clearTimeout(timer.current)
    const instant = keyboard || Date.now() - tipClosedAt < 400
    timer.current = setTimeout(() => {
      if (target.isConnected && target.getAttribute('aria-expanded') !== 'true') {
        setTip({ rect: target.getBoundingClientRect(), instant })
      }
    }, instant ? 0 : 500)
  }
  useEffect(() => () => clearTimeout(timer.current), [])
  useLayoutEffect(() => {
    if (!tip || !ref.current) return
    const { rect } = tip
    const { offsetWidth: w, offsetHeight: h } = ref.current
    let left = align === 'start' ? rect.left - 7 : rect.left + (rect.width - w) / 2
    let top = rect.bottom + 8
    if (side === 'right') {
      left = rect.right + 8 + w <= innerWidth - 8 ? rect.right + 8 : rect.left - w - 8
      top = rect.top + (rect.height - h) / 2
    } else if ((side === 'top' && rect.top >= h + 16) || top + h > innerHeight - 8) {
      top = rect.top - h - 8
    }
    setPos({ left: clamp(left, innerWidth - w), top: clamp(top, innerHeight - h) })
    const key = e => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); hide() }
    }
    window.addEventListener('keydown', key, true)
    window.addEventListener('scroll', hide, true)
    window.addEventListener('resize', hide)
    return () => {
      window.removeEventListener('keydown', key, true)
      window.removeEventListener('scroll', hide, true)
      window.removeEventListener('resize', hide)
    }
  }, [tip, side, align])

  // tooltip={false} on an IconButton: the control keeps its accessible name but shows no tooltip, like Linear's "Sidebar options"
  if (label === false) return children
  const child = tip && isValidElement(children)
    ? cloneElement(children, { 'aria-describedby': [children.props['aria-describedby'], id].filter(Boolean).join(' ') })
    : children
  return (
    <span style={{ display: 'contents' }}
      onMouseEnter={e => show(e.currentTarget.firstElementChild, false)}
      onFocus={e => { if (document.documentElement.dataset.focus === 'key') show(e.target, true) }}
      onMouseLeave={hide} onMouseDown={hide} onBlur={hide}>
      {child}
      {tip && createPortal(
        <div ref={ref} id={id} role="tooltip" className={'tooltip' + (side === 'top' ? ' up' : side === 'right' ? ' tip-right' : '')}
          data-instant={tip.instant || undefined} style={pos || { visibility: 'hidden' }}>
          {label}{keys && <Keys keys={keys} />}
        </div>, document.body)}
    </span>
  )
}
