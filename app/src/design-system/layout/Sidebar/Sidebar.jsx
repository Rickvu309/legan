import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { IconButton } from '../../components/actions/IconButton/IconButton.jsx'
import { useLayer } from '../../overlays/layers.js'
import { useExit } from '../../overlays/exit.js'
import { useHotkey } from '../../hooks/useHotkey.js'
import './Sidebar.css'

const clamp = (v, min, max) => Math.min(max, Math.max(min, Math.round(v)))
// Past a limit the edge moves less and less, so a pull still answers but clearly meets resistance (at most STRETCH px)
const STRETCH = 32
const stretch = over => STRETCH * (1 - 1 / (over * .55 / STRETCH + 1))
// How far past the minimum the pointer must go to close the column while dragging, and how far back to open it again
const CLOSE_AT = 60, REOPEN_AT = 44
const load = (key, fallback) => { try { const v = localStorage.getItem(key); return v == null ? fallback : JSON.parse(v) } catch { return fallback } }
const save = (key, v) => { try { localStorage.setItem(key, JSON.stringify(v)) } catch {} }

export const SidebarContext = createContext(null)

// A resizable, hideable sidebar column.
// Drag the right edge to resize (180 to 360px). The edge follows the pointer, and stretches with resistance past either limit.
// Pull 60px past the minimum and the column closes while you drag; pull back and it opens again. Letting go keeps what you see.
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
  // live: the width the column shows during a drag, and whether the drag has closed it
  const [live, setLive] = useState(null)
  // snapping: the column is animating closed or open mid-drag, so its width transitions instead of tracking the pointer
  const [snapping, setSnapping] = useState(false)
  // innerWidth: while the column closes or opens, the content keeps one width so its text never re-wraps
  const [innerWidth, setInnerWidth] = useState(null)
  const start = useRef(null)
  const aside = useRef(null)
  const inner = useRef(null)
  const chrome = useRef(null)
  const { size, hasRail, setControl } = useContext(SidebarContext) || {}
  const compact = size === 'compact' || (navigation && size === 'narrow')
  const [collapsed, setCollapsed] = useState(() => load(hKey, false))
  const [peek, setPeek] = useState(false)
  const hidden = !!setControl && (compact || collapsed)
  // Hold the content at its current width as the column starts to close, and remember the column's padding and gutter.
  const freeze = () => {
    const box = aside.current?.getBoundingClientRect().width, content = inner.current?.getBoundingClientRect().width
    if (!box || !content) return
    chrome.current = box - content
    setInnerWidth(content)
  }
  const dock = value => {
    if (!value) freeze()
    // opening: lay the content out at its final width at once, so the growing column reveals it instead of re-wrapping it
    else setInnerWidth(width - (chrome.current ?? 24))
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
    start.current = { x: e.clientX, w: width, closed: false }
    setDragging(true)
  }
  const move = e => {
    const drag = start.current
    if (!drag) return
    const raw = drag.w + e.clientX - drag.x
    const closed = drag.closed ? raw < min - REOPEN_AT : raw < min - CLOSE_AT
    if (closed !== drag.closed) {
      drag.closed = closed
      if (closed) freeze()
      setSnapping(true)
    }
    const w = raw < min ? min - stretch(min - raw) : raw > max ? max + stretch(raw - max) : raw
    // reopened mid-drag: once the column has caught up with the pointer, track it 1:1 again
    if (snapping && !closed && Math.abs((aside.current?.getBoundingClientRect().width ?? 0) - w) < 2) setSnapping(false)
    setLive({ w, closed })
  }
  const up = () => {
    const drag = start.current
    if (!drag) return
    start.current = null
    setDragging(false)
    setLive(null)
    // Closed by the drag: it stays closed and comes back at the width it had before. Otherwise a stretched edge settles at its limit.
    if (drag.closed) dock(false)
    else if (live) setW(live.w)
  }
  // Without a transition (keyboard input turns them off) no transitionend comes, so settle after the longest one would take
  useEffect(() => {
    if (!snapping && (innerWidth == null || hidden || live?.closed)) return
    const t = setTimeout(() => { setSnapping(false); if (!hidden && !live?.closed) setInnerWidth(null) }, 400)
    return () => clearTimeout(t)
  }, [snapping, innerWidth, hidden, live?.closed])
  // A close or open that began mid-drag ends here; once open, the content fills the column again
  const settled = e => {
    if (e.target !== e.currentTarget || e.propertyName !== 'width') return
    setSnapping(false)
    if (!hidden && !live?.closed) setInnerWidth(null)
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
      {/* the content keeps its width while the column closes or opens, so text never re-wraps mid-animation; it fades as the column closes */}
      <aside ref={aside} className={'side ' + className + (hidden || live?.closed ? ' side-hidden' : '')}
        style={{ width: hidden || live?.closed ? 0 : live ? live.w : width, transition: dragging && !snapping ? 'none' : undefined }}
        onTransitionEnd={settled} aria-label={label} aria-hidden={hidden || undefined} inert={hidden || undefined}>
        <div ref={inner} className="side-inner" style={{
          // reopening mid-drag: lay the content out at the pointer's width, and let the column catch up to reveal it
          width: (live && !live.closed && snapping ? live.w - (chrome.current ?? 24) : innerWidth) ?? undefined,
          // stretched past the minimum, the content dims with the pull, hinting that further will close it
          opacity: live && !live.closed && live.w < min ? 1 - .4 * (min - live.w) / STRETCH : undefined,
        }}>{children}</div>
      </aside>
      {!hidden && (
        <div className={'side-resize' + (dragging ? ' dragging' : '')} role="separator" aria-orientation="vertical" aria-label={'Resize ' + (label || 'sidebar')}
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
