import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Icon } from '../../icons/Icon.jsx'
import { IconButton } from '../../components/actions/IconButton/IconButton.jsx'
import { Kbd } from '../../components/data-display/Kbd/Kbd.jsx'
import { useInstant } from '../modality.js'
import './ShortcutSheet.css'

/* ---------- ShortcutSheet: Linear's keyboard shortcuts reference ---------- */

// keys: 'G then I', '⌘ K' or ['⌘', 'K']
function Keys({ keys }) {
  const tokens = Array.isArray(keys) ? keys : String(keys).trim().split(/\s+/)
  return (
    <span className="shsheet-keys">
      {tokens.map((k, i) => /^then$/i.test(k)
        ? <span key={i} className="shsheet-then">then</span>
        : <Kbd key={i}>{k}</Kbd>)}
    </span>
  )
}

const keyText = keys => (Array.isArray(keys) ? keys.join(' ') : String(keys))

// groups: [{ title, items: [{ label, keys }] }]
export function ShortcutSheet({ open, onClose, title = 'Keyboard shortcuts', groups = [], searchable = true, inline = false, className = '' }) {
  const [q, setQ] = useState('')
  const box = useRef(null)
  const instant = useInstant()
  const close = useRef(onClose)
  close.current = onClose

  useEffect(() => { if (open) setQ('') }, [open])
  useEffect(() => {
    if (!open || inline) return
    const opener = document.activeElement
    if (!box.current?.contains(document.activeElement)) (box.current?.querySelector('input') ?? box.current)?.focus()
    const key = e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close.current?.() } }
    window.addEventListener('keydown', key, true)
    return () => { window.removeEventListener('keydown', key, true); if (opener?.isConnected) opener.focus?.() }
  }, [open, inline])

  const shown = useMemo(() => {
    const t = q.trim().toLowerCase()
    if (!t) return groups
    return groups.map(g => g.title.toLowerCase().includes(t) ? g : {
      ...g, items: g.items.filter(it => it.label.toLowerCase().includes(t) || keyText(it.keys).toLowerCase().includes(t)),
    }).filter(g => g.items.length)
  }, [groups, q])

  if (!open) return null

  const sheet = (
    <div ref={box} tabIndex={-1} className={'shsheet' + (inline ? ' shsheet-inline' : '') + (className ? ' ' + className : '')}
      role="dialog" aria-modal={inline ? undefined : 'true'} aria-label={title}>
      <div className="shsheet-head">
        <h2 className="shsheet-title">{title}</h2>
        {!inline && <IconButton icon="close" size="sm" label="Close" onClick={onClose} />}
      </div>
      {searchable && (
        <label className="shsheet-search">
          <Icon name="search" />
          <input type="search" value={q} onChange={e => setQ(e.target.value)} placeholder="Search shortcuts" aria-label="Search shortcuts" autoComplete="off" spellCheck={false} />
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
                  <Keys keys={it.keys} />
                </li>
              ))}
            </ul>
          </section>
        ))}
        {shown.length === 0 && <div className="shsheet-empty" role="status">No shortcuts match “{q.trim()}”</div>}
      </div>
    </div>
  )

  if (inline) return sheet
  return createPortal(
    <div className="shsheet-scrim" data-instant={instant || undefined} onMouseDown={e => { if (e.target === e.currentTarget) onClose?.() }}>
      {sheet}
    </div>, document.body)
}
