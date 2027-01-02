import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { KeyboardEvent, PointerEvent, ReactNode, RefObject } from 'react'
import { createPortal } from 'react-dom'
import { IconButton } from '../../components/actions/IconButton/IconButton.tsx'
import { useLayer } from '../../overlays/layers.ts'
import { useExit } from '../../overlays/exit.ts'
import { DURATION, HOVER } from '../../foundations/motion.ts'
import { useHotkey } from '../../hooks/useHotkey.ts'
import { clampSize as clamp, loadStored as load, saveStored as save, sizeFromKey } from '../../hooks/useStoredSize.ts'
import { SIDEBAR_ROOMY_FROM, SIDEBAR_SIZE, sidebarHiddenKey, sidebarInitial, sidebarKey } from '../../frameSizes.ts'
import './Sidebar.css'

const CLOSE_BELOW = 48

export type SidebarSize = 'compact' | 'narrow' | 'wide'

export interface SidebarControl {
  compact: boolean
  shown: boolean
  fixed: boolean
  show: () => void
  hide: () => void
  peek: (open: boolean) => void
}

export interface SidebarContextValue {
  size: SidebarSize
  hasRail: boolean
  control: SidebarControl | null
  setControl: (control: SidebarControl | null) => void
}

export interface SidebarProps {
  id: string
  label?: string
  children?: ReactNode
  initial?: number
  narrowInitial?: number | undefined
  min?: number
  max?: number
  navigation?: boolean
  toggle?: boolean
  page?: boolean | number
  className?: string
}

interface DragState {
  w: number
  closed: boolean
  off?: boolean
  settling?: boolean
}

interface PeekProps {
  width: number
  label?: string
  className: string
  size: 'compact' | 'wide'
  hasRail?: boolean
  onClose: () => void
  children?: ReactNode
}

type Subscribe = (change: () => void) => () => void

export const SidebarContext = createContext<SidebarContextValue | null>(null)

export const useHasRail = (): boolean => useContext(SidebarContext)?.hasRail ?? false

const noQuery: Subscribe = () => () => {}
const subscriptions = new Map<string, Subscribe>()
const subscribeTo = (query: string): Subscribe => {
  if (!subscriptions.has(query)) subscriptions.set(query, change => {
    const list = matchMedia(query)
    list.addEventListener('change', change)
    return () => list.removeEventListener('change', change)
  })
  return subscriptions.get(query)!
}
function useNarrowerThan(width: number) {
  const query = width ? '(width < ' + width + 'px)' : null
  return useSyncExternalStore(query ? subscribeTo(query) : noQuery, () => !!query && matchMedia(query).matches, () => false)
}

export function Sidebar(props: SidebarProps) {
  return <ResizableSidebar key={props.id} {...props} />
}

function ResizableSidebar({ id, label, children, initial = SIDEBAR_SIZE.initial, narrowInitial, min = SIDEBAR_SIZE.min, max = SIDEBAR_SIZE.max, navigation = false, toggle = false, page = false, className = '' }: SidebarProps) {
  const wKey = sidebarKey(id), hKey = sidebarHiddenKey(id)
  const roomy = !useNarrowerThan(narrowInitial === undefined ? 0 : SIDEBAR_ROOMY_FROM)
  const [kept, setKept] = useState(() => load<number | null>(wKey, null))
  const width = clamp(kept ?? sidebarInitial({ initial, ...(narrowInitial !== undefined && { narrowInitial }) }, roomy ? SIDEBAR_ROOMY_FROM : 0), min, max)
  const setW = (value: number | null) => {
    const next = value === null ? null : clamp(value, min, max)
    setKept(next)
    save(wKey, next)
  }
  const [drag, setDrag] = useState<DragState | null>(null)
  const start = useRef<{ x: number, w: number }>(null)
  const { size, hasRail, setControl }: Partial<SidebarContextValue> = useContext(SidebarContext) || {}
  const narrower = useNarrowerThan(typeof page === 'number' ? page : 0)
  const fills = typeof page === 'number' ? narrower : page && size === 'compact'
  const compact = !fills && (size === 'compact' || (navigation && size === 'narrow'))
  const [collapsed, setCollapsed] = useState(() => load(hKey, false))
  const [peek, setPeek] = useState(false)
  const hidden = !!setControl && !fills && (compact || collapsed)
  const side = useRef<HTMLElement>(null)
  const dock = (value: boolean) => {
    if (toggle && !value && side.current?.contains(document.activeElement)) document.querySelector<HTMLElement>('.side-toggle')?.focus()
    setCollapsed(!value)
    save(hKey, !value)
    setPeek(false)
  }
  useLayoutEffect(() => {
    if (!setControl || fills || (!hidden && !toggle)) return
    setControl({ compact, shown: !hidden, fixed: toggle, show: () => compact ? setPeek(true) : dock(true), hide: () => dock(false), peek: setPeek })
    return () => setControl(null)
  }, [hidden, compact, toggle, fills, setControl, hKey])
  const flip = () => compact ? setPeek(value => !value) : dock(hidden)
  useHotkey('[', flip, { enabled: !!setControl && !fills, inOverlay: peek })
  useHotkey('mod+.', flip, { enabled: toggle && !!setControl && !fills, inOverlay: peek, allowInInput: true })

  const down = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return
    e.preventDefault()
    e.currentTarget.setPointerCapture(e.pointerId)
    start.current = { x: e.clientX, w: width }
    setDrag({ w: width, closed: false })
  }
  const move = (e: PointerEvent<HTMLDivElement>) => {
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
  const key = (e: KeyboardEvent<HTMLDivElement>) => {
    const next = sizeFromKey(e, width, { min, max })
    if (next == null) return
    e.preventDefault()
    setW(next)
  }

  const drawer = hidden && peek && (
    <Peek width={compact && navigation ? Math.max(width, 330) : width} label={label} className={className} size={compact ? 'compact' : 'wide'} hasRail={hasRail}
      onClose={() => setPeek(false)}>{children}</Peek>
  )
  if (compact) return drawer
  const shown = drag || { w: width, closed: hidden }
  const Landmark = fills ? 'main' : 'aside'
  return (
    <>
      <Landmark ref={side as RefObject<HTMLDivElement>} className={'side scroll-fade ' + className + (shown.closed ? ' side-hidden' : '') + (fills ? ' side-page' : '')}
        style={fills ? undefined : { width: shown.w, marginLeft: shown.closed ? -shown.w : 0, transition: drag && !drag.closed && !drag.settling ? 'margin-left var(--duration-spring) var(--ease-spring)' : undefined }}
        aria-label={label} aria-hidden={hidden || undefined} inert={hidden || undefined}>
        <div className="side-inner">{children}</div>
      </Landmark>
      {!hidden && !fills && (
        <div className={'side-resize' + (drag ? ' dragging' : '') + (drag?.off ? ' off' : '')} role="separator" aria-orientation="vertical" aria-label={'Resize ' + (label || 'sidebar')}
          aria-valuenow={width} aria-valuemin={min} aria-valuemax={max} tabIndex={0}
          onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onLostPointerCapture={up} onDoubleClick={() => setW(null)} onKeyDown={key} />
      )}
      {drawer}
    </>
  )
}

const place = () => location.pathname + location.hash.split('?')[0]

let peekClosedAt = -Infinity

function Peek({ width, label, className, size, hasRail, onClose, children }: PeekProps) {
  const compact = size === 'compact'
  const exit = useExit([[null, [{ opacity: 1 }, { opacity: 0 }]], ['.side-peek', [{ transform: 'translateX(0)' }, { transform: 'translateX(-12px)' }]]], DURATION.base) satisfies RefObject<HTMLDivElement | null>
  const notch = hasRail ? '0px' : 'env(safe-area-inset-left)'
  const ref = useRef<HTMLElement>(null)
  useLayer(ref, { modal: compact, onDismiss: onClose })
  useEffect(() => () => { peekClosedAt = performance.now() }, [])
  const [openedAt] = useState(place)
  useEffect(() => { if (place() !== openedAt) onClose() })
  return createPortal(
    <div ref={exit} className="side-peek-scrim" style={{ left: hasRail ? 'calc(var(--rail-width) + env(safe-area-inset-left))' : 0 }}
      onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}>
      <aside ref={ref} className={'side side-peek ' + className} style={{ width: `calc(var(--drawer-width, ${width}px) + ${notch})`, paddingInlineStart: notch }} aria-label={label}
        role={compact ? 'dialog' : undefined} aria-modal={compact || undefined} tabIndex={-1}
        onClick={e => { if ((e.target as Element).closest('a[href], .nav-item')) onClose() }}
        onMouseLeave={e => { if (!compact && !(e.relatedTarget as Element | null)?.closest?.('.side-toggle, .popover')) onClose() }}>
        <div className="side-peek-body scroll-fade">{children}</div>
      </aside>
    </div>, document.body)
}

export function SidebarToggle() {
  const { control: side }: Partial<SidebarContextValue> = useContext(SidebarContext) || {}
  const compact = side?.compact
  const timer = useRef<number | ReturnType<typeof setTimeout>>(0)
  useEffect(() => () => clearTimeout(timer.current), [side])
  if (!side) return null
  return (
    <IconButton icon="sidebar" size={compact || side.fixed ? undefined : 'sm'} className={compact ? 'side-toggle compact' : 'side-toggle'} label={side.shown ? 'Collapse navigation sidebar' : 'Expand navigation sidebar'} keys={side.fixed ? 'Mod .' : '['} align="start"
        onMouseEnter={() => { if (compact || side.fixed) return; clearTimeout(timer.current); timer.current = setTimeout(() => side.peek(true), performance.now() - peekClosedAt < HOVER.warm ? 0 : HOVER.open) }}
        onMouseLeave={e => { if (compact || side.fixed) return; clearTimeout(timer.current); if (!(e.relatedTarget as Element | null)?.closest?.('.side-peek')) side.peek(false) }}
        onClick={() => { clearTimeout(timer.current); if (side.shown) side.hide(); else side.show() }} />
  )
}
