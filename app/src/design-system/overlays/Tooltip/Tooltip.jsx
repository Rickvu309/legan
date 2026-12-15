import { useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import './Tooltip.css'

// <Tooltip label="Filter" keys="F"><button/></Tooltip>
let tipClosedAt = 0
// align: 'center' under the trigger (default) or 'start' to line up with its left edge
export function Tooltip({ label, keys, children, side = 'bottom', align = 'center' }) {
  const [rect, setRect] = useState(null)
  const [instant, setInstant] = useState(false)
  const pressed = useRef(false)
  const timer = useRef(0)
  const ref = useRef(null)
  const [pos, setPos] = useState(null)
  useLayoutEffect(() => {
    if (!rect || !ref.current) return
    const b = ref.current.getBoundingClientRect()
    if (side === 'right') { setPos({ left: rect.right + 8, top: rect.top + rect.height / 2 - b.height / 2 }); return }
    let left = align === 'start' ? rect.left - 7 : rect.left + rect.width / 2 - b.width / 2
    left = Math.min(Math.max(8, left), innerWidth - b.width - 8)
    setPos({ left, top: side === "top" ? rect.top - b.height - 8 : rect.bottom + 8 })
  }, [rect, side, align])
  return (
    <span style={{ display: 'contents' }}
      onMouseOver={e => {
        if (rect || pressed.current) return
        const el = e.target.closest('button,a,[role=button]') || e.currentTarget.firstElementChild
        const warm = Date.now() - tipClosedAt < 400
        clearTimeout(timer.current)
        timer.current = setTimeout(() => { setInstant(warm); setRect(el?.getBoundingClientRect()) }, warm ? 0 : 1000)
      }}
      onMouseOut={e => { if (e.currentTarget.contains(e.relatedTarget)) return; pressed.current = false; clearTimeout(timer.current); if (rect) tipClosedAt = Date.now(); setRect(null); setPos(null) }}
      onMouseDown={() => { pressed.current = true; clearTimeout(timer.current); setRect(null); setPos(null) }}>
      {children}
      {rect && createPortal(
        <div ref={ref} className={'tooltip' + (side === 'top' ? ' up' : side === 'right' ? ' tip-right' : '')} data-instant={instant || undefined} style={pos || { left: -999, top: -999, visibility: 'hidden' }}>
          {label}{keys && keys.split(' ').map((k, i) => <span key={i} className="kbd">{k}</span>)}
        </div>, document.body)}
    </span>
  )
}
