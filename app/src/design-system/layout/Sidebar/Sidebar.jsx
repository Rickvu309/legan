import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { IconButton } from '../../components/actions/IconButton/IconButton.jsx'
import { useLayer } from '../../overlays/layers.js'
import { useExit } from '../../overlays/exit.js'
import { useHotkey } from '../../hooks/useHotkey.js'
import './Sidebar.css'

const clamp = (v, min, max) => Math.min(max, Math.max(min, Math.round(v)))
const load = (key, fallback) => { try { const v = localStorage.getItem(key); return v == null ? fallback : JSON.parse(v) } catch { return fallback } }
const save = (key, v) => { try { localStorage.setItem(key, JSON.stringify(v)) } catch {} }

export const SidebarContext = createContext(null)

// A resizable, hideable sidebar column.
// Drag the right edge to resize (180 to 360px); drag it past the minimum and let go to hide it.
// Focus the edge for arrow keys; double-click resets the width; [ toggles. Width and hidden state persist per id.
// While hidden, the panel header shows a toggle: hover it to peek at the sidebar, click it to dock it again.
// A navigation sidebar becomes a drawer below 900px, like Linear's; a list column (navigation={false}) stays until 760px.
export function Sidebar(props) {
  return <ResizableSidebar key={props.id} {...props} />
}

function ResizableSidebar({ id, label, children, initial = 244, min = 180, max = 360, navigation = false, className = '' }) {
  const wKey = 'legan.sidebar.' + id, hKey = wKey + '.hidden'
  const [width, setWidth] = useState(() => clamp(load(wKey, initial), min, max))
  const [dragging, setDragging] = useState(false)
  const [closing, setClosing] = useState(false)
  const start = useRef(null)
  const { size, hasRail, setControl } = useContext(SidebarContext) || {}
  const compact = size === 'compact' || (navigation && size === 'narrow')
  const [collapsed, setCollapsed] = useState(() => load(hKey, false))
  const [peek, setPeek] = useState(false)
  const hidden = !!setControl && (compact || collapsed)
  const dock = value => {
    setCollapsed(!value)
    save(hKey, !value)
    setPeek(false)
  }
  useLayoutEffect(() => {
    if (!hidden) return
    setControl({ compact, show: () => compact ? setPeek(true) : dock(true), peek: setPeek })
    return () => setControl(null)
  }, [hidden, compact, setControl, hKey])
  useHotkey('[', () => compact ? setPeek(value => !value) : dock(hidden), { enabled: !!setControl, inOverlay: peek })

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
    if (closing) { setClosing(false); setWidth(before); dock(false) }
    else save(wKey, width)
  }
  const key = e => {
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); setW(width + (e.key === 'ArrowRight' ? 8 : -8) * (e.shiftKey ? 4 : 1)) }
    else if (e.key === 'Home') { e.preventDefault(); setW(min) }
    else if (e.key === 'End') { e.preventDefault(); setW(max) }
  }

  const drawer = hidden && peek && (
    <Peek width={compact && navigation ? Math.max(width, 330) : width} label={label} className={className} compact={compact} hasRail={hasRail}
      onClose={() => setPeek(false)}>{children}</Peek>
  )
  if (compact) return drawer
  return (
    <>
      {/* the content keeps its width while the column closes, so text never re-wraps mid-animation; it fades as the column shrinks */}
      <aside className={'side ' + className + (hidden ? ' side-hidden' : '') + (closing ? ' side-closing' : '')} style={{ width: hidden ? 0 : width, transition: dragging ? 'none' : undefined }} aria-label={label} aria-hidden={hidden || undefined} inert={hidden || undefined}>
        <div className="side-inner" style={{ '--side-inner': width - 24 + 'px' }}>{children}</div>
      </aside>
      {!hidden && (
        <div className={'side-resize' + (dragging ? ' dragging' : '')} role="separator" aria-orientation="vertical" aria-label={'Resize ' + (label || 'sidebar')}
          aria-valuenow={width} aria-valuemin={min} aria-valuemax={max} tabIndex={0}
          onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onDoubleClick={() => setW(initial)} onKeyDown={key} />
      )}
      {drawer}
    </>
  )
}

// The floating sidebar shown while hidden: slides in from the left over a dimmed page, and leaves the same way.
function Peek({ width, label, className, compact, hasRail, onClose, children }) {
  const exit = useExit([[null, [{ opacity: 1 }, { opacity: 0 }]], ['.side-peek', [{ transform: 'translateX(0)' }, { transform: 'translateX(-12px)' }]]], 160)
  const ref = useRef(null)
  useLayer(ref, { modal: compact, onDismiss: onClose })
  return createPortal(
    <div ref={exit} className="side-peek-scrim" style={{ left: hasRail ? 'var(--rail-width)' : 0 }}
      onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}>
      <aside ref={ref} className={'side side-peek ' + className} style={{ width }} aria-label={label}
        role={compact ? 'dialog' : undefined} aria-modal={compact || undefined} tabIndex={-1}
        onClick={e => { if (e.target.closest('a[href], .nav-item')) onClose() }}
        onMouseLeave={e => { if (!compact && !e.relatedTarget?.closest?.('.side-toggle, .popover')) onClose() }}>
        <div className="side-peek-body">{children}</div>
      </aside>
    </div>, document.body)
}

export function SidebarToggle() {
  const { control: side } = useContext(SidebarContext) || {}
  const compact = side?.compact
  const timer = useRef(0)
  useEffect(() => () => clearTimeout(timer.current), [side])
  if (!side) return null
  return (
    <IconButton icon="sidebar" size={compact ? undefined : 'sm'} className={compact ? 'side-toggle compact' : 'side-toggle'} label="Expand navigation sidebar" keys="[" align="start"
        onMouseEnter={() => { if (compact) return; clearTimeout(timer.current); timer.current = setTimeout(() => side.peek(true), 250) }}
        onMouseLeave={e => { if (compact) return; clearTimeout(timer.current); if (!e.relatedTarget?.closest?.('.side-peek')) side.peek(false) }}
        onClick={() => { clearTimeout(timer.current); side.show() }} />
  )
}
