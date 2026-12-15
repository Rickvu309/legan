import { useEffect, useMemo, useRef, useState } from 'react'
import { Icon } from '../../icons/Icon.jsx'
import { Popover } from '../Popover/Popover.jsx'
import './Menu.css'

/* ---------- Menu: keyboard-driven list with optional search ---------- */

// A shown shortcut like '⇧ R' or '⌘ ⌫' runs its item while the menu is open, as in Linear
const MODS = { '⇧': 'shiftKey', '⌘': 'metaKey', '⌥': 'altKey', '⌃': 'ctrlKey' }
const KEYS = { '⌫': 'Backspace', '↵': 'Enter' }
function matchesShortcut(shortcut, e) {
  const parts = shortcut.split(/[\s\u00a0]+/)
  const key = parts.pop()
  if (Object.values(MODS).some(m => e[m] !== parts.some(p => MODS[p] === m))) return false
  if (KEYS[key]) return e.key === KEYS[key]
  return key.length === 1 && (e.code === 'Key' + key.toUpperCase() || e.code === 'Digit' + key || e.key.toLowerCase() === key.toLowerCase())
}

// items: [{ id, label, icon, iconNode, trail, shortcut, checked, danger, disabled, onSelect, submenu, separator, header }]
export function Menu({ anchor, onClose, items, search, placeholder = 'Search…', align, side, width = 184, footer, className }) {
  const [q, setQ] = useState('')
  const [active, setActive] = useState(-1)
  const [sub, setSub] = useState(null)
  const list = useMemo(() => {
    if (!q) return items
    const t = q.toLowerCase()
    return items.filter(i => !i.separator && !i.header && String(i.label).toLowerCase().includes(t))
  }, [items, q])
  const selectable = list.map((it, i) => (!it.separator && !it.header && !it.disabled) ? i : -1).filter(i => i >= 0)
  useEffect(() => { setActive(search ? (selectable[0] ?? -1) : -1) }, [q]) // eslint-disable-line
  const choose = it => {
    if (!it || it.disabled) return
    if (it.submenu) return
    it.onSelect?.()
    if (!it.keepOpen) onClose?.()
  }
  const onKey = e => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      const at = selectable.indexOf(active)
      const n = e.key === 'ArrowDown' ? selectable[(at + 1) % selectable.length] : selectable[(at - 1 + selectable.length) % selectable.length]
      setActive(n ?? -1)
    } else if (e.key === 'Enter') { e.preventDefault(); choose(list[active]) }
    else if (e.key === 'ArrowRight' && list[active]?.submenu) { setSub({ i: active, el: box.current?.querySelectorAll('.menu-item')[selectable.indexOf(active)] }) }
    else if (!search) {
      const hit = list.find(it => it.shortcut && !it.disabled && matchesShortcut(it.shortcut, e))
      if (hit) { e.preventDefault(); choose(hit) }
    }
  }
  const box = useRef(null)
  useEffect(() => { if (!search) box.current?.focus() }, [search])
  return (
    <Popover anchor={anchor} onClose={onClose} align={align} side={side} width={width} className={className}>
      <div ref={box} tabIndex={-1} onKeyDown={onKey} style={{ outline: 'none' }}>
        {search && (
          <div className="menu-search">
            <input autoFocus placeholder={placeholder} value={q} onChange={e => setQ(e.target.value)} />
          </div>
        )}
        {list.map((it, i) => it.separator ? <div key={'s' + i} className="menu-sep" /> :
          it.header ? <div key={'h' + i} className="menu-label">{it.header}</div> :
          <div key={it.id ?? it.label} className={'menu-item' + (i === active ? ' active' : '') + (it.danger ? ' danger' : '')}
            role="menuitem" aria-disabled={it.disabled || undefined}
            onMouseEnter={e => { setActive(i); setSub(it.submenu ? { i, el: e.currentTarget } : null) }}
            onMouseDown={e => e.preventDefault()}
            onClick={() => choose(it)}>
            {it.iconNode ?? (it.icon && <Icon name={it.icon} />)}
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{it.label}</span>
            <span className="trail">
              {it.trail}
              {it.shortcut && it.shortcut.split(' ').map((k, j) => <span key={j} className="kbd plain">{k}</span>)}
              {it.checked && <Icon name="check" />}
              {it.submenu && <Icon name="caretRight" />}
            </span>
            {it.submenu && sub?.i === i && (
              <Menu anchor={sub.el} side="right" onClose={() => { setSub(null); onClose?.() }} items={it.submenu} width={it.submenuWidth || 184} search={it.submenuSearch} />
            )}
          </div>)}
        {search && list.length === 0 && <div className="menu-label">No results</div>}
        {footer}
      </div>
    </Popover>
  )
}
