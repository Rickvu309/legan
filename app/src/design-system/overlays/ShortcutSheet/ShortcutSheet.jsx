import { Input } from '../../components/forms/Input/Input.jsx'
import { useEffect, useMemo, useState } from 'react'
import { Icon } from '../../icons/Icon.jsx'
import { Dialog } from '../Dialog/Dialog.jsx'
import { Kbd } from '../../components/data-display/Kbd/Kbd.jsx'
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
export function ShortcutSheet({ open, onClose, title = 'Keyboard shortcuts', groups = [], searchable = true, inline = false, footer, className = '' }) {
  const [q, setQ] = useState('')
  useEffect(() => { if (open) setQ('') }, [open])

  const shown = useMemo(() => {
    const t = q.trim().toLowerCase()
    if (!t) return groups
    return groups.map(g => g.title.toLowerCase().includes(t) ? g : {
      ...g, items: g.items.filter(it => it.label.toLowerCase().includes(t) || keyText(it.keys).toLowerCase().includes(t)),
    }).filter(g => g.items.length)
  }, [groups, q])

  if (!open) return null

  const content = (
    <>
      {searchable && (
        <label className="shsheet-search">
          <Icon name="search" />
          <Input bare type="search" value={q} onChange={e => setQ(e.target.value)} placeholder="Search shortcuts" aria-label="Search shortcuts" autoComplete="off" spellCheck={false} />
        </label>
      )}
      <div className={'shsheet-body' + (groups.length === 3 ? ' three' : '')}>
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
      {footer && <div className="shsheet-footer">{footer}</div>}
    </>
  )

  if (inline) return (
    <section className={'shsheet shsheet-inline ' + className} aria-label={title}>
      <h2 className="shsheet-title">{title}</h2>
      {content}
    </section>
  )

  return (
    <Dialog title={title} onClose={onClose} width={760} className={'shsheet ' + className}>
      {content}
    </Dialog>
  )
}
