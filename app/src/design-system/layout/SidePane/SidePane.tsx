import { useCallback, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { IconButton } from '../../components/actions/IconButton/IconButton.tsx'
import { Collapse } from '../../components/disclosure/Collapse/Collapse.tsx'
import { Icon } from '../../icons/Icon.tsx'
import { Tooltip } from '../../overlays/Tooltip/Tooltip.tsx'
import { hasOpenLayer, returnTarget, type FocusTarget } from '../../overlays/layers.ts'
import { isViaKey } from '../../overlays/modality.ts'
import { useBoxWidth } from '../../hooks/useBoxWidth.ts'
import { useCut } from '../../hooks/useCut.ts'
import { useEdgeResize } from '../../hooks/useEdgeResize.ts'
import '../Sidebar/Sidebar.css'
import './SidePane.css'

const WIDTH = { initial: 340, min: 280, max: 560 }
const DOCUMENT_MIN = 420
const COVER_BELOW = 740
const FILL_BELOW = 480

export interface SidePaneProps {
  id: string
  title: string
  onClose: () => void
  actions?: ReactNode
  children: ReactNode
  initial?: number
}

export interface PaneSectionProps {
  label: string
  icon?: string
  count?: number
  defaultOpen?: boolean
  action?: ReactNode
  children?: ReactNode
}

type PanePlace = 'beside' | 'cover' | 'fill'

const placeFor = (row: number): PanePlace => row < FILL_BELOW ? 'fill' : row < COVER_BELOW ? 'cover' : 'beside'

const isField = (node: Element | null): node is HTMLElement => node instanceof HTMLElement
  && (node.isContentEditable || node.matches('input, textarea, select'))

const hasText = (field: HTMLElement) => !!(field.matches('input, textarea') ? (field as HTMLInputElement).value : field.isContentEditable && field.textContent)

function giveBack(opener: FocusTarget | null, row: HTMLElement) {
  if (opener?.isConnected) opener.focus?.({ preventScroll: true })
  if (opener && document.activeElement === opener) return
  const rest = row.firstElementChild
  if (!(rest instanceof HTMLElement)) return
  if (!rest.hasAttribute('tabindex')) {
    rest.tabIndex = -1
    rest.addEventListener('blur', () => rest.removeAttribute('tabindex'), { once: true })
  }
  rest.focus({ preventScroll: true })
}

export function SidePane({ id, title, onClose, actions, children, initial = WIDTH.initial }: SidePaneProps) {
  const paneId = useId(), titleId = useId()
  const pane = useRef<HTMLElement>(null)
  const body = useRef<HTMLDivElement>(null)
  const row = useRef<HTMLElement>(null)
  const [openedFrom] = useState(returnTarget)
  const opener = useRef(openedFrom)
  const arrived = useRef(false)
  const close = useRef(onClose)
  close.current = onClose

  const attach = useCallback((node: HTMLElement | null) => {
    pane.current = node
    if (node) row.current = node.parentElement
  }, [])
  const rowWidth = useBoxWidth(row)
  const place = rowWidth == null ? null : placeFor(rowWidth)
  const { size, handle } = useEdgeResize({
    storageKey: 'legan.pane.' + id, initial, min: WIDTH.min, max: Math.min(WIDTH.max, (rowWidth ?? Infinity) - DOCUMENT_MIN),
    edge: 'left', label: title, controls: paneId,
  })

  const [shown, setShown] = useState({ title, held: false })
  if (shown.title !== title) setShown({ title, held: !!pane.current?.contains(document.activeElement) })

  useLayoutEffect(() => {
    if (place !== 'fill') return
    const covered = [...row.current!.children].filter((child): child is HTMLElement => child instanceof HTMLElement && child !== pane.current && !child.inert)
    for (const child of covered) child.inert = true
    return () => { for (const child of covered) child.inert = false }
  }, [place])

  useLayoutEffect(() => {
    const node = pane.current!, around = row.current!
    around.setAttribute('data-side-pane-row', '')
    return () => { around.removeAttribute('data-side-pane-row'); if (node.contains(document.activeElement)) giveBack(opener.current, around) }
  }, [])

  useLayoutEffect(() => {
    if (!place) return
    const node = pane.current!, active = document.activeElement
    const enters = arrived.current
      ? place !== 'beside' && row.current!.contains(active)
      : place !== 'beside' || (isViaKey() && !!opener.current)
    arrived.current = true
    if (enters && !node.contains(active)) node.focus({ preventScroll: true })
  }, [place])

  const switched = useRef(shown)
  useLayoutEffect(() => {
    if (switched.current === shown) return
    switched.current = shown
    const node = pane.current!, active = document.activeElement
    body.current!.scrollTop = 0
    if (node.contains(active)) return
    if (active !== document.body) opener.current = returnTarget()
    if (shown.held || (!isField(active) && (place !== 'beside' || isViaKey()))) node.focus({ preventScroll: true })
  }, [shown, place])

  useLayoutEffect(() => {
    const keydown = (event: KeyboardEvent) => {
      const node = pane.current, target = event.target
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing || hasOpenLayer() || !node || !(target instanceof Element)) return
      const inside = node.contains(target)
      if (!inside && (place === 'beside' || !(target === document.body || row.current!.contains(target)))) return
      event.preventDefault()
      if (inside && isField(target) && hasText(target)) node.focus({ preventScroll: true })
      else close.current()
    }
    document.addEventListener('keydown', keydown)
    return () => document.removeEventListener('keydown', keydown)
  }, [place])

  const [titleRef, cut] = useCut<HTMLHeadingElement>()
  return (
    <aside ref={attach} id={paneId} className="side-pane" data-place={place ?? undefined} data-still={openedFrom ? undefined : ''}
      style={place === 'beside' ? { width: size } : undefined} aria-labelledby={titleId} tabIndex={-1}>
      {place === 'beside' && <div {...handle} />}
      <div className="side-pane-in">
        <header className="side-pane-head">
          <Tooltip label={cut ? title : ''}><h2 ref={titleRef} id={titleId} className="side-pane-title">{title}</h2></Tooltip>
          <div className="side-pane-actions">
            {actions}
            <IconButton icon="close" label="Close" onClick={onClose} />
          </div>
        </header>
        <div ref={body} className="side-pane-body">{children}</div>
      </div>
    </aside>
  )
}

export function PaneSection({ label, icon, count, defaultOpen = true, action, children }: PaneSectionProps) {
  const [open, setOpen] = useState(defaultOpen)
  const listId = useId()
  const [labelRef, cut] = useCut<HTMLSpanElement>()
  const section = useRef<HTMLElement>(null)
  const head = useRef<HTMLDivElement>(null)
  const toggle = () => {
    const past = head.current!.getBoundingClientRect().top - section.current!.getBoundingClientRect().top
    const scroller = section.current!.closest('.side-pane-body')
    if (open && past > 1 && scroller) scroller.scrollTop -= past
    setOpen(!open)
  }
  return (
    <section ref={section} className="pane-section">
      <div ref={head} className="pane-section-head">
        <h3>
          <Tooltip whileExpanded label={cut ? label : ''}>
            <button type="button" aria-expanded={open} aria-controls={listId} onClick={toggle}>
              <span className="pane-section-name">
                {icon && <Icon name={icon} size={14} />}
                <span ref={labelRef} className="pane-section-label">{label}</span>
                {count != null && <span className="count">{count}</span>}
              </span>
              <span className={'chev' + (open ? '' : ' shut')}><Icon name="caretDown" /></span>
            </button>
          </Tooltip>
        </h3>
        {action && <div className="pane-section-action">{action}</div>}
      </div>
      <Collapse open={open}><div id={listId} className="pane-section-list">{children}</div></Collapse>
    </section>
  )
}
