import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import { Icon } from '../../icons/Icon.jsx'
import { Tooltip } from '../../overlays/Tooltip/Tooltip.jsx'
import { useExit } from '../../overlays/exit.js'
import { useHotkey } from '../../hooks/useHotkey.js'
import './Sidebar.css'

const clamp = (v, min, max) => Math.min(max, Math.max(min, Math.round(v)))
const load = (key, fallback) => { try { const v = localStorage.getItem(key); return v == null ? fallback : JSON.parse(v) } catch { return fallback } }
const save = (key, v) => { try { localStorage.setItem(key, JSON.stringify(v)) } catch {} }

// Shared sidebar state, so the panel header can offer the toggle while a sidebar is hidden.
// One entry per mounted sidebar id: { hidden, peek }.
let state = {}
const listeners = new Set()
const emit = () => listeners.forEach(l => l())
const setEntry = (id, patch) => { state = { ...state, [id]: { ...state[id], ...patch } }; emit() }
const subscribe = l => { listeners.add(l); return () => listeners.delete(l) }
const hiddenId = () => Object.keys(state).find(id => state[id]?.mounted && state[id]?.hidden)

// For the panel header: the hidden sidebar (if any) and how to bring it back.
export function useHiddenSidebar() {
  const id = useSyncExternalStore(subscribe, hiddenId)
  return id ? { id, show: () => setEntry(id, { hidden: false, peek: false }), peek: on => setEntry(id, { peek: on }) } : null
}

// A resizable, hideable sidebar column.
// Drag the right edge to resize (180 to 360px); drag it past the minimum and let go to hide it.
// Focus the edge for arrow keys; double-click resets the width; [ toggles. Width and hidden state persist per id.
// While hidden, the panel header shows a toggle: hover it to peek at the sidebar, click it to dock it again.
export function Sidebar({ id, label, children, initial = 244, min = 180, max = 360, className = '' }) {
  const wKey = 'legan.sidebar.' + id, hKey = wKey + '.hidden'
  const [width, setWidth] = useState(() => clamp(load(wKey, initial), min, max))
  const [dragging, setDragging] = useState(false)
  const [closing, setClosing] = useState(false)
  const start = useRef(null)
  const entry = useSyncExternalStore(subscribe, () => state[id])
  const hidden = !!entry?.hidden, peek = !!entry?.peek

  useEffect(() => { setEntry(id, { mounted: true, hidden: load(hKey, false), peek: false }); return () => setEntry(id, { mounted: false, peek: false }) }, [id]) // eslint-disable-line
  useEffect(() => { if (entry?.mounted) save(hKey, hidden) }, [hidden]) // eslint-disable-line
  useHotkey('[', () => setEntry(id, { hidden: !hidden, peek: false }))

  const setW = v => { const w = clamp(v, min, max); setWidth(w); save(wKey, w) }
  const down = e => {
    if (e.button !== 0) return
    e.preventDefault()
    e.currentTarget.setPointerCapture(e.pointerId)
    start.current = { x: e.clientX, w: width }
    setDragging(true)
  }
  const move = e => {
    if (!start.current) return
    const raw = start.current.w + e.clientX - start.current.x
    setClosing(raw < min - 60)
    setWidth(clamp(raw, min, max))
  }
  const up = () => {
    if (!start.current) return
    const before = start.current.w
    start.current = null
    setDragging(false)
    // hidden by dragging: keep the width it had before the drag for when it comes back
    if (closing) { setClosing(false); setWidth(before); setEntry(id, { hidden: true, peek: false }) }
    else save(wKey, width)
  }
  const key = e => {
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); setW(width + (e.key === 'ArrowRight' ? 8 : -8) * (e.shiftKey ? 4 : 1)) }
    else if (e.key === 'Home') { e.preventDefault(); setW(min) }
    else if (e.key === 'End') { e.preventDefault(); setW(max) }
  }

  return (
    <>
      {/* the content keeps its width while the column closes, so text never re-wraps mid-animation; it fades as the column shrinks */}
      <aside className={'side ' + className + (hidden ? ' side-hidden' : '') + (closing ? ' side-closing' : '')} style={{ width: hidden ? 0 : width, transition: dragging ? 'none' : undefined }} aria-label={label} aria-hidden={hidden || undefined} inert={hidden || undefined}>
        <div className="side-inner" style={{ width: width - 24 }}>{children}</div>
      </aside>
      {!hidden && (
        <div className={'side-resize' + (dragging ? ' dragging' : '')} role="separator" aria-orientation="vertical" aria-label={'Resize ' + (label || 'sidebar')}
          aria-valuenow={width} aria-valuemin={min} aria-valuemax={max} tabIndex={0}
          onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onDoubleClick={() => setW(initial)} onKeyDown={key} />
      )}
      {hidden && peek && <Peek id={id} width={width} label={label} className={className}>{children}</Peek>}
    </>
  )
}

// The floating sidebar shown while hidden: slides in from the left over a dimmed page, and leaves the same way.
function Peek({ id, width, label, className, children }) {
  const exit = useExit([[null, [{ opacity: 1 }, { opacity: 0 }]], ['.side-peek', [{ transform: 'translateX(0)' }, { transform: 'translateX(-12px)' }]]], 160)
  return createPortal(
    <div ref={exit} className="side-peek-scrim" onMouseDown={() => setEntry(id, { peek: false })}>
      <aside className={'side side-peek ' + className} style={{ width }} aria-label={label}
        onMouseDown={e => e.stopPropagation()} onClick={e => { if (e.target.closest('a[href]')) setEntry(id, { peek: false }) }}
        onMouseLeave={e => { if (!e.relatedTarget?.closest?.('.side-toggle')) setEntry(id, { peek: false }) }}>
        <div className="side-peek-body">{children}</div>
      </aside>
    </div>, document.body)
}

// The toggle that appears at the start of the panel header while a sidebar is hidden.
export function SidebarToggle() {
  const side = useHiddenSidebar()
  const timer = useRef(0)
  useEffect(() => () => clearTimeout(timer.current), [])
  useEffect(() => {
    if (!side) return
    const esc = e => { if (e.key === 'Escape') side.peek(false) }
    document.addEventListener('keydown', esc)
    return () => document.removeEventListener('keydown', esc)
  }, [side?.id]) // eslint-disable-line
  if (!side) return null
  return (
    <Tooltip label="Expand navigation sidebar" keys="[" align="start">
      <button className="icon-btn sm side-toggle" aria-label="Expand navigation sidebar"
        onMouseEnter={() => { clearTimeout(timer.current); timer.current = setTimeout(() => side.peek(true), 250) }}
        onMouseLeave={e => { clearTimeout(timer.current); if (!e.relatedTarget?.closest?.('.side-peek')) side.peek(false) }}
        onClick={() => { clearTimeout(timer.current); side.show() }}>
        <Icon name="sidebar" />
      </button>
    </Tooltip>
  )
}
