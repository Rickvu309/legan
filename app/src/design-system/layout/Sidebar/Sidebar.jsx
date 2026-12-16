import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { IconButton } from '../../components/actions/IconButton/IconButton.jsx'
import { useLayer } from '../../overlays/layers.js'
import { useExit } from '../../overlays/exit.js'
import { useHotkey } from '../../hooks/useHotkey.js'
import './Sidebar.css'

const clamp = (v, min, max) => Math.min(max, Math.max(min, Math.round(v)))
// Like Linear: drag the edge until the width you ask for falls under this, and the column slides away; drag back past it and it returns
const CLOSE_BELOW = 48
const load = (key, fallback) => { try { const v = localStorage.getItem(key); return v == null ? fallback : JSON.parse(v) } catch { return fallback } }
const save = (key, v) => { try { localStorage.setItem(key, JSON.stringify(v)) } catch {} }

export const SidebarContext = createContext(null)

// A resizable, hideable sidebar column, moving the way Linear's does.
// Drag the right edge to resize (200 to 480px): the edge follows the pointer 1:1 and stops at either limit.
// Keep dragging toward the rail: once the width you ask for falls under 48px, the column slides away under the rail at the width
// it had before the drag, and the panel's edge follows it. Drag back out and it slides in at its minimum. Letting go keeps what you see.
// Focus the edge for arrow keys; double-click resets the width; [ toggles. Width and hidden state persist per id.
// While hidden, the panel header shows a toggle: hover it to peek at the sidebar, click it to dock it again.
// A navigation sidebar becomes a drawer below 900px, like Linear's; a list column (navigation={false}) stays until 760px.
export function Sidebar(props) {
  return <ResizableSidebar key={props.id} {...props} />
}

function ResizableSidebar({ id, label, children, initial = 244, min = 200, max = 480, navigation = false, className = '' }) {
  const wKey = 'legan.sidebar.' + id, hKey = wKey + '.hidden'
  const [width, setWidth] = useState(() => clamp(load(wKey, initial), min, max))
  // drag: what the column shows while its edge is held: a width, or closed (away under the rail at the width it had before).
  // settling: it was closed earlier in this drag and is sliding back in, so its width springs down to the minimum too.
  // off: the pointer has left the edge (past a limit, or the column is away), so the edge's line fades out as it does in Linear
  const [drag, setDrag] = useState(null)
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
    setDrag({ w: width, closed: false })
  }
  const move = e => {
    // The edge's dark band sits where the pointer is, while hovering as well as dragging
    e.currentTarget.style.setProperty('--y', e.clientY - e.currentTarget.getBoundingClientRect().top + 'px')
    const s = start.current
    if (!s) return
    const raw = s.w + e.clientX - s.x
    setDrag(prev => {
      if (raw < CLOSE_BELOW || (prev?.closed && raw === CLOSE_BELOW)) return { w: s.w, closed: true, off: true }
      const w = clamp(raw, min, max)
      return { w, closed: false, settling: !!(prev?.closed || prev?.settling) && raw <= min, off: Math.abs(raw - w) > 4 }
    })
  }
  const up = () => {
    if (!start.current) return
    start.current = null
    setDrag(null)
    // Closed by the drag, it stays closed and comes back at the width it had before; otherwise it keeps the width it was dragged to
    if (drag?.closed) dock(false)
    else if (drag) setW(drag.w)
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
  const shown = drag || { w: width, closed: hidden }
  return (
    <>
      {/* Hiding slides the whole column left under the rail, so its content never shrinks or re-wraps; the panel follows its edge.
          While the edge is held and the column is open, its width tracks the pointer with no transition. */}
      <aside className={'side ' + className + (shown.closed ? ' side-hidden' : '')}
        style={{ width: shown.w, marginLeft: shown.closed ? -shown.w : 0, transition: drag && !drag.closed && !drag.settling ? 'margin-left var(--duration-spring) var(--ease-spring)' : undefined }}
        aria-label={label} aria-hidden={hidden || undefined} inert={hidden || undefined}>
        <div className="side-inner">{children}</div>
      </aside>
      {!hidden && (
        <div className={'side-resize' + (drag ? ' dragging' : '') + (drag?.off ? ' off' : '')} role="separator" aria-orientation="vertical" aria-label={'Resize ' + (label || 'sidebar')}
          aria-valuenow={width} aria-valuemin={min} aria-valuemax={max} tabIndex={0}
          onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onLostPointerCapture={up} onDoubleClick={() => setW(initial)} onKeyDown={key} />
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
