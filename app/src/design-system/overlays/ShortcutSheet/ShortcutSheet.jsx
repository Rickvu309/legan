import { Input } from '../../components/forms/Input/Input.jsx'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Icon } from '../../icons/Icon.jsx'
import { IconButton } from '../../components/actions/IconButton/IconButton.jsx'
import { Keys } from '../../components/data-display/Kbd/Kbd.jsx'
import { hasOpenLayer } from '../layers.js'
import './ShortcutSheet.css'

/* ---------- ShortcutSheet: Linear's keyboard shortcuts panel ---------- */

const keyText = keys => (Array.isArray(keys) ? keys.join(' ') : String(keys))

// groups: [{ title, items: [{ label, keys }] }]
// Like Linear's Ctrl / panel it docks to the right edge without a scrim, so the app stays usable beside it.
// Esc or the close button closes it and focus goes back where it was. `inline` renders it in place for docs.
export function ShortcutSheet({ open, onClose, title = 'Keyboard shortcuts', groups = [], searchable = true, inline = false, footer, className = '' }) {
  const [q, setQ] = useState('')
  const field = useRef(null)
  const panel = useRef(null)
  useEffect(() => { if (open) setQ('') }, [open])

  const shown = useMemo(() => {
    const t = q.trim().toLowerCase()
    if (!t) return groups
    return groups.map(g => g.title.toLowerCase().includes(t) ? g : {
      ...g, items: g.items.filter(it => it.label.toLowerCase().includes(t) || keyText(it.keys).toLowerCase().includes(t)),
    }).filter(g => g.items.length)
  }, [groups, q])

  // Focus the search on open. On close, focus goes back only if it was still in the panel: the panel is not modal.
  useLayoutEffect(() => {
    if (!open || inline) return
    const back = document.activeElement
    const node = panel.current
    ;(field.current || node)?.focus({ preventScroll: true })
    return () => {
      const inside = !document.activeElement || document.activeElement === document.body || node?.contains(document.activeElement)
      if (inside && back?.isConnected) back.focus?.({ preventScroll: true })
    }
  }, [open, inline])
  // Esc closes the panel unless a menu or dialog is open in front of it.
  useEffect(() => {
    if (!open || inline) return
    const key = e => {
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
      <div className="shsheet-body">
        {shown.map(g => (
          <section key={g.title} className="shsheet-group" aria-label={g.title}>
            <h3 className="shsheet-group-title">{g.title}</h3>
            <ul className="shsheet-rows">
              {g.items.map(it => (
                <li key={it.label} className="shsheet-row">
                  <span className="shsheet-label">{it.label}</span>
                  <Keys keys={it.keys} className="shsheet-keys" />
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
