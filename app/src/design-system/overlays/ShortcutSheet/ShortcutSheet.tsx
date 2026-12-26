import { Input } from '../../components/forms/Input/Input.tsx'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Icon } from '../../icons/Icon.tsx'
import { IconButton } from '../../components/actions/IconButton/IconButton.tsx'
import { Keys, type ShortcutKeys } from '../../components/data-display/Kbd/Kbd.tsx'
import { hasOpenLayer } from '../layers.ts'
import './ShortcutSheet.css'

const keyText = (keys: ShortcutKeys) => (Array.isArray(keys) ? keys.join(' ') : String(keys))

export interface ShortcutSheetItem {
  label: string
  keys: ShortcutKeys
}

export interface ShortcutSheetGroup {
  title: string
  items: ShortcutSheetItem[]
}

export interface ShortcutSheetProps {
  open?: boolean
  onClose?: () => void
  title?: string
  groups?: ShortcutSheetGroup[]
  searchable?: boolean
  inline?: boolean
  footer?: ReactNode
  className?: string
}

export function ShortcutSheet({ open, onClose, title = 'Keyboard shortcuts', groups = [], searchable = true, inline = false, footer, className = '' }: ShortcutSheetProps) {
  const [q, setQ] = useState('')
  const field = useRef<HTMLInputElement>(null)
  const panel = useRef<HTMLElement>(null)
  const [wasOpen, setWasOpen] = useState(open)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) setQ('')
  }

  const shown = useMemo(() => {
    const t = q.trim().toLowerCase()
    if (!t) return groups
    return groups.map(g => g.title.toLowerCase().includes(t) ? g : {
      ...g, items: g.items.filter(it => it.label.toLowerCase().includes(t) || keyText(it.keys).toLowerCase().includes(t)),
    }).filter(g => g.items.length)
  }, [groups, q])

  useLayoutEffect(() => {
    if (!open || inline) return
    const back = document.activeElement as HTMLElement | null
    const node = panel.current
    ;(field.current || node)?.focus({ preventScroll: true })
    return () => {
      const inside = !document.activeElement || document.activeElement === document.body || node?.contains(document.activeElement)
      if (inside && back?.isConnected) back.focus?.({ preventScroll: true })
    }
  }, [open, inline])
  useEffect(() => {
    if (!open || inline) return
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || hasOpenLayer()) return
      e.preventDefault()
      e.stopPropagation()
      onClose?.()
    }
    window.addEventListener('keydown', key, true)
    return () => window.removeEventListener('keydown', key, true)
  }, [open, inline, onClose])

  if (!open) return null

  const body = (
    <>
      {searchable && (
        <label className="shsheet-search">
          <Icon name="search" />
          <Input bare ref={field} type="search" value={q} onChange={e => setQ(e.target.value)} placeholder="Search shortcuts" aria-label="Search shortcuts" autoComplete="off" spellCheck={false} />
        </label>
      )}
      <div className="shsheet-body" role="region" aria-label="Shortcuts" tabIndex={0}>
        {shown.map(g => (
          <section key={g.title} className="shsheet-group" aria-label={g.title}>
            <h3 className="shsheet-group-title">{g.title}</h3>
            <ul className="shsheet-rows">
              {g.items.map(it => (
                <li key={it.label} className="shsheet-row">
                  <span className="shsheet-label">{it.label}</span>
                  <span className="shsheet-keys"><Keys keys={it.keys} /></span>
                </li>
              ))}
            </ul>
          </section>
        ))}
        {shown.length === 0 && <div className="shsheet-empty" role="status">No shortcuts match “{q.trim()}”</div>}
        {footer && <div className="shsheet-footer">{footer}</div>}
      </div>
    </>
  )

  if (inline) return (
    <section className={'shsheet shsheet-inline ' + className} aria-label={title}>
      <div className="shsheet-head"><h2 className="shsheet-title">{title}</h2></div>
      {body}
    </section>
  )

  return createPortal(
    <aside ref={panel} className={'shsheet shsheet-panel ' + className} role="dialog" aria-label={title} tabIndex={-1}>
      <div className="shsheet-head">
        <h2 className="shsheet-title">{title}</h2>
        <IconButton icon="close" size="sm" label="Close" onClick={onClose} />
      </div>
      {body}
    </aside>, document.body)
}
