import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import { IconButton } from '../../components/actions/IconButton/IconButton.jsx'
import { useLayer } from '../../overlays/layers.js'
import { useExit } from '../../overlays/exit.js'
import { useHotkey } from '../../hooks/useHotkey.js'
import { clampSize as clamp, loadStored as load, saveStored as save, sizeFromKey, useStoredSize } from '../../hooks/useStoredSize.js'
import { SIDEBAR_SIZE, sidebarHiddenKey, sidebarKey } from '../../frameSizes.js'
import './Sidebar.css'

const CLOSE_BELOW = 48

export const SidebarContext = createContext(null)

const noQuery = () => () => {}
const subscriptions = new Map()
const subscribeTo = query => {
  if (!subscriptions.has(query)) subscriptions.set(query, change => {
    const list = matchMedia(query)
    list.addEventListener('change', change)
    return () => list.removeEventListener('change', change)
  })
  return subscriptions.get(query)
}
function useNarrowerThan(width) {
  const query = width ? '(width < ' + width + 'px)' : null
  return useSyncExternalStore(query ? subscribeTo(query) : noQuery, () => !!query && matchMedia(query).matches, () => false)
}

export function Sidebar(props) {
  return <ResizableSidebar key={props.id} {...props} />
}

function ResizableSidebar({ id, label, children, initial = SIDEBAR_SIZE.initial, min = SIDEBAR_SIZE.min, max = SIDEBAR_SIZE.max, navigation = false, page = false, className = '' }) {
  const wKey = sidebarKey(id), hKey = sidebarHiddenKey(id)
  const [width, setW] = useStoredSize(wKey, { initial, min, max })
  const [drag, setDrag] = useState(null)
  const start = useRef(null)
  const { size, hasRail, setControl } = useContext(SidebarContext) || {}
  const narrower = useNarrowerThan(typeof page === 'number' ? page : 0)
  const fills = typeof page === 'number' ? narrower : page && size === 'compact'
  const compact = !fills && (size === 'compact' || (navigation && size === 'narrow'))
  const [collapsed, setCollapsed] = useState(() => load(hKey, false))
  const [peek, setPeek] = useState(false)
  const hidden = !!setControl && !fills && (compact || collapsed)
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
  useHotkey('[', () => compact ? setPeek(value => !value) : dock(hidden), { enabled: !!setControl && !fills, inOverlay: peek })

  const down = e => {
    if (e.button !== 0) return
    e.preventDefault()
    e.currentTarget.setPointerCapture(e.pointerId)
    start.current = { x: e.clientX, w: width }
    setDrag({ w: width, closed: false })
  }
  const move = e => {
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
    if (drag?.closed) dock(false)
    else if (drag) setW(drag.w)
  }
  const key = e => {
    const next = sizeFromKey(e, width, { min, max })
    if (next == null) return
    e.preventDefault()
    setW(next)
  }

  const drawer = hidden && peek && (
    <Peek width={compact && navigation ? Math.max(width, 330) : width} label={label} className={className} compact={compact} hasRail={hasRail}
      onClose={() => setPeek(false)}>{children}</Peek>
  )
  if (compact) return drawer
  const shown = drag || { w: width, closed: hidden }
  const Landmark = fills ? 'main' : 'aside'
  return (
    <>
      <Landmark className={'side scroll-fade ' + className + (shown.closed ? ' side-hidden' : '') + (fills ? ' side-page' : '')}
        style={fills ? undefined : { width: shown.w, marginLeft: shown.closed ? -shown.w : 0, transition: drag && !drag.closed && !drag.settling ? 'margin-left var(--duration-spring) var(--ease-spring)' : undefined }}
        aria-label={label} aria-hidden={hidden || undefined} inert={hidden || undefined}>
        <div className="side-inner">{children}</div>
      </Landmark>
      {!hidden && !fills && (
        <div className={'side-resize' + (drag ? ' dragging' : '') + (drag?.off ? ' off' : '')} role="separator" aria-orientation="vertical" aria-label={'Resize ' + (label || 'sidebar')}
          aria-valuenow={width} aria-valuemin={min} aria-valuemax={max} tabIndex={0}
          onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onLostPointerCapture={up} onDoubleClick={() => setW(initial)} onKeyDown={key} />
      )}
      {drawer}
    </>
  )
}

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
        <div className="side-peek-body scroll-fade">{children}</div>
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
