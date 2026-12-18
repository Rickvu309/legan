import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { IconButton } from '../../components/actions/IconButton/IconButton.jsx'
import { useLayer } from '../../overlays/layers.js'
import './DetailView.css'

const FOCUSABLE = 'button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])'
const HYSTERESIS = 24
const COMPACT = 480

export function DetailView({
  header, children, inspector, footer, inspectorLabel = 'Details', foldAt = 900, defaultInspectorOpen = false, className = '', ...props
}) {
  const root = useRef(null)
  const sheet = useRef(null)
  const toggle = useRef(null)
  const inspectorId = useId()
  const [size, setSize] = useState({ folded: false, compact: false })
  const [open, setOpen] = useState(defaultInspectorOpen)
  const { folded, compact } = size
  const floating = folded && !!inspector

  useLayoutEffect(() => {
    const node = root.current
    const measure = () => {
      const width = node.clientWidth
      setSize(prev => {
        const nextFolded = prev.folded ? width < foldAt + HYSTERESIS : width < foldAt
        const nextCompact = width < COMPACT
        return prev.folded === nextFolded && prev.compact === nextCompact ? prev : { folded: nextFolded, compact: nextCompact }
      })
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    return () => observer.disconnect()
  }, [foldAt])

  const wasFolded = useRef(folded)
  useEffect(() => {
    if (wasFolded.current && !folded) setOpen(false)
    wasFolded.current = folded
  }, [folded])

  const showSheet = floating && open
  const close = () => setOpen(false)
  useLayer(sheet, { active: showSheet, onDismiss: close, trigger: toggle.current })

  useEffect(() => {
    if (!showSheet) return
    sheet.current?.querySelector(FOCUSABLE)?.focus({ preventScroll: true })
    const down = event => {
      const target = event.target
      if (sheet.current?.contains(target) || toggle.current?.contains(target)) return
      if (target.closest?.('.popover, .scrim, .tip, .toasts')) return
      setOpen(false)
    }
    document.addEventListener('mousedown', down, true)
    return () => document.removeEventListener('mousedown', down, true)
  }, [showSheet])

  const aside = inspector && (
    <aside ref={floating ? sheet : undefined} id={inspectorId} className="detail-view-inspector"
      aria-label={inspectorLabel} hidden={floating && !open ? true : undefined}>
      {inspector}
    </aside>
  )

  return (
    <div ref={root} className={'detail-view' + (className ? ' ' + className : '')}
      data-folded={folded || undefined} data-compact={compact || undefined} {...props}>
      {floating && (
        <div className="detail-view-float">
          <span className="detail-view-toggle">
            <IconButton ref={toggle} icon="details" size="md"
              label={(open ? 'Hide ' : 'Show ') + inspectorLabel.toLowerCase()}
              aria-expanded={open} aria-controls={inspectorId} onClick={() => setOpen(value => !value)} />
          </span>
          {aside}
        </div>
      )}
      <div className="detail-view-grid">
        <div className="detail-view-main">
          {header != null && <div className="detail-view-header">{header}</div>}
          {children}
          {footer != null && <div className="detail-view-footer">{footer}</div>}
        </div>
        {!floating && aside}
      </div>
    </div>
  )
}
