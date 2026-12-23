import { isValidElement, useEffect, useLayoutEffect, useRef, useState, type FocusEvent, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react'
import { IconButton } from '../../components/actions/IconButton/IconButton.tsx'
import { DURATION, EASE, reduced } from '../../foundations/motion.ts'
import { useBoxWidth } from '../../hooks/useBoxWidth.ts'
import { useEdgeResize } from '../../hooks/useEdgeResize.ts'
import { useHotkey } from '../../hooks/useHotkey.ts'
import { hasOpenLayer } from '../../overlays/layers.ts'
import { focusMovedByKey, isViaKey } from '../../overlays/modality.ts'
import '../Sidebar/Sidebar.css'
import './Sheet.css'

const FULL_BELOW = 700
const LIST_EDGE = 104
const CLOSE_EDGE_BELOW = 900
const CLOSE_EDGE = 72
const MIN_WIDTH = 560
const FIRST_WIDTH = 1280
const TOUCHING = 8
const HANDLED = 'a, button, input, select, textarea, label, summary, tr, li, .row, [contenteditable=true], [role=button], [role=link], [role=row], [role=option], [role=listitem], [role=treeitem]'
const STOPS = 'a[href], button, input, select, textarea, summary, [contenteditable=true], [tabindex]'
const NOT_TEXT = 'input:is([type=checkbox], [type=radio], [type=range], [type=button], [type=submit], [type=color], [type=file])'

const isTextField = (el: HTMLElement) => el.isContentEditable || el.matches('input, textarea') && !el.matches(NOT_TEXT)
const isStop = (el: HTMLElement) => el.tabIndex >= 0 && !el.matches(':disabled') && !el.closest('[inert]') && el.checkVisibility({ visibilityProperty: true })

export interface SheetProps {
  id: string
  children: ReactNode
  record?: ReactNode | null
  label: string
  onClose: () => void
  head?: ReactNode
  actions?: ReactNode
  expanded?: boolean
  onExpandedChange?: (expanded: boolean) => void
}

interface SheetFace {
  record: ReactNode
  label: string
  head: ReactNode
  actions: ReactNode
  full: boolean
}

export function Sheet(props: SheetProps) {
  return <Over key={props.id} {...props} />
}

function Over({ id, children, record, label, onClose, head, actions, expanded, onExpandedChange }: SheetProps) {
  const root = useRef<HTMLDivElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const edge = useRef<HTMLDivElement>(null)
  const face = useRef<HTMLElement>(null)
  const back = useRef<Element | null>(null)
  const layered = useRef(false)
  const box = useBoxWidth(root)
  const open = record != null && record !== false
  const [own, setOwn] = useState(false)
  const [scrolled, setScrolled] = useState(false)
  const narrow = box != null && box < FULL_BELOW
  const wide = expanded ?? own

  const [wasOpen, setWasOpen] = useState(open)
  const [still, setStill] = useState(open)
  const [leaving, setLeaving] = useState(false)
  if (wasOpen !== open) {
    setWasOpen(open)
    setStill(isViaKey())
    setLeaving(!open && !isViaKey())
    if (open) {
      back.current = document.activeElement
      setOwn(false)
      if (!leaving) setScrolled(false)
    }
  }
  useEffect(() => {
    if (!leaving) return
    const timer = setTimeout(() => setLeaving(false), DURATION.drawer)
    return () => clearTimeout(timer)
  }, [leaving])

  const last = useRef<SheetFace | null>(null)
  if (open) last.current = { record, label, head, actions, full: narrow || wide }
  const shown = open || leaving ? last.current : null
  const full = !!shown?.full
  const covers = open && full

  const { size, handle } = useEdgeResize({
    storageKey: 'legan.sheet.' + id, initial: FIRST_WIDTH, min: MIN_WIDTH, max: box ? box - (box < CLOSE_EDGE_BELOW ? CLOSE_EDGE : LIST_EDGE) : FIRST_WIDTH, edge: 'left', label: 'record',
  })

  const gliding = useRef<Animation[]>([])
  const rest = useRef({ open, full, narrow, left: 0 })
  useLayoutEffect(() => {
    const was = rest.current
    const left = full || !box ? 0 : box - size
    rest.current = { open, full, narrow, left }
    if (was.full === full || !edge.current || !face.current) return
    const from = was.left + new DOMMatrixReadOnly(getComputedStyle(edge.current).transform).m41 - left
    for (const animation of gliding.current) animation.cancel()
    gliding.current = []
    if (!was.open || !open || was.narrow !== narrow || isViaKey() || reduced()) return
    const span = { duration: DURATION.slow, easing: EASE.drawer }
    gliding.current.push(edge.current.animate([{ transform: `translateX(${from}px)` }, { transform: 'translateX(0)' }], span))
    if (from > 0) gliding.current.push(face.current.animate([{ clipPath: `inset(0 0 0 ${from}px)` }, { clipPath: 'inset(0)' }], span))
  })

  const visited = useRef(false)
  useLayoutEffect(() => {
    const active = document.activeElement
    const inside = !!face.current?.contains(active)
    if (open) {
      visited.current = true
      if (!inside) face.current?.focus({ preventScroll: true })
      return
    }
    if (!visited.current) return
    visited.current = false
    if (!inside && active && active !== document.body) return
    const target = back.current
    const restored = target instanceof HTMLElement && target !== document.body && target.isConnected ? target : list.current
    restored?.focus({ preventScroll: true })
  }, [open])
  useLayoutEffect(() => {
    if (covers && list.current?.contains(document.activeElement)) face.current?.focus({ preventScroll: true })
  }, [covers])

  const recordKey = !open ? null : isValidElement(record) && record.key != null ? record.key : label
  const read = useRef(recordKey)
  const [said, setSaid] = useState('')
  useLayoutEffect(() => {
    const before = read.current
    read.current = recordKey
    if (before === recordKey) return
    if (recordKey != null && face.current) face.current.scrollTop = 0
    setSaid(before != null && recordKey != null ? label : '')
    if (before != null && recordKey != null && document.activeElement === document.body) face.current?.focus({ preventScroll: true })
  }, [recordKey]) // eslint-disable-line react-hooks/exhaustive-deps

  const toggle = () => {
    if (expanded == null) setOwn(!wide)
    onExpandedChange?.(!wide)
  }
  useHotkey('escape', onClose, { enabled: open, within: root })
  useHotkey('shift+f', toggle, { enabled: open && !narrow, within: root })

  const leaveField = (event: KeyboardEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement
    if (!open || event.key !== 'Escape' || event.defaultPrevented || event.nativeEvent.isComposing || hasOpenLayer()) return
    if (!event.currentTarget.contains(target) || !target.isContentEditable && !target.matches('input, textarea, select')) return
    event.preventDefault()
    if (!isTextField(target)) onClose()
    else if (face.current?.contains(target)) face.current.focus({ preventScroll: true })
    else target.blur()
  }

  const isCovered = (el: Element) => {
    const bounds = root.current!.getBoundingClientRect()
    return !!list.current?.contains(el) && el.getBoundingClientRect().left > bounds.right - size - TOUCHING
  }
  const focusList = (event: FocusEvent<HTMLDivElement>) => {
    const target = event.target
    if (!open || full || !event.currentTarget.contains(target)) return
    if (!isCovered(target) || !focusMovedByKey()) {
      if (target !== list.current) back.current = target
      return
    }
    const from = event.relatedTarget
    const step = from && target.compareDocumentPosition(from) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1
    const stops = [...document.querySelectorAll<HTMLElement>(STOPS)].filter(isStop)
    let next = stops.indexOf(target)
    while (stops[next] && isCovered(stops[next]!)) next += step
    stops[next]?.focus()
  }
  const clickList = (event: MouseEvent<HTMLDivElement>) => {
    if (!open || full || layered.current || event.defaultPrevented) return
    const target = event.target as Element
    const handled = target.closest(HANDLED)
    if (!event.currentTarget.contains(target) || handled && event.currentTarget.contains(handled)) return
    if (getSelection()?.type === 'Range') return
    onClose()
  }

  return (
    <div ref={root} className="sheet" data-narrow={narrow || undefined} onKeyDown={leaveField}>
      <div ref={list} className="sheet-list" tabIndex={-1} inert={covers || undefined} onFocus={focusList}
        onPointerDownCapture={() => { layered.current = hasOpenLayer() }} onClick={clickList}>{children}</div>
      {shown && (
        <div className="sheet-over" data-full={full || undefined} data-still={still || undefined} data-leaving={leaving || undefined}
          inert={leaving || undefined} style={full ? undefined : { width: size }}>
          <div ref={edge} className="sheet-edge" />
          {!full && <div {...handle} />}
          <section ref={face} className="sheet-face" aria-label={shown.label} tabIndex={-1} onScroll={event => { if (event.target === event.currentTarget) setScrolled(event.currentTarget.scrollTop > 0) }}>
            <div className="sheet-top" data-scrolled={scrolled || undefined}>
              {narrow && <IconButton icon="arrowLeft" label="Back" keys="Esc" align="start" onClick={onClose} />}
              <div className="sheet-head">{shown.head}</div>
              <div className="sheet-actions">
                {shown.actions}
                {!narrow && <IconButton icon={full ? 'collapse' : 'expand'} label={full ? 'Collapse' : 'Expand'} keys="Shift F" onClick={toggle} />}
                {!narrow && <IconButton icon="close" label="Close" keys="Esc" onClick={onClose} />}
              </div>
            </div>
            <div className="sheet-record">{shown.record}</div>
          </section>
        </div>
      )}
      <p className="sr-only" role="status">{said}</p>
    </div>
  )
}
