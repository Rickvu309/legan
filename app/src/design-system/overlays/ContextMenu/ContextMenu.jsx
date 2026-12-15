import { useCallback, useState } from 'react'
import { Menu } from '../Menu/Menu.jsx'
import './ContextMenu.css'

/* ---------- ContextMenu: right-click a row or card to open its actions at the cursor, as in Linear ---------- */

// items: Menu items, or (event) => items to build them for the thing under the cursor.
// Shift+F10 or the context menu key opens it from the keyboard, under the focused element.
export function ContextMenu({ items, children, width = 220, search = false, disabled = false, className = '' }) {
  const [open, setOpen] = useState(null)
  const close = useCallback(() => setOpen(null), [])
  const show = (e, x, y) => {
    // the open menu is portalled but still a React child: a right-click inside it must not reopen it
    if (e.target.closest?.('.popover')) { e.preventDefault(); return }
    const list = typeof items === 'function' ? items(e) : items
    if (!list?.length) return
    e.preventDefault()
    // a zero-size rect at the point: Popover places the menu's top left corner there and flips it at the screen edge
    setOpen({ anchor: { left: x, right: x, top: y, bottom: y, width: 0, height: 0 }, items: list })
  }
  const onContextMenu = e => { if (!disabled) show(e, e.clientX, e.clientY) }
  const onKeyDown = e => {
    if (disabled || !(e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10'))) return
    const r = e.target.getBoundingClientRect()
    show(e, r.left + 8, r.bottom)
  }
  return (
    <div className={'ctxm' + (open ? ' is-open' : '') + (className ? ' ' + className : '')} onContextMenu={onContextMenu} onKeyDown={onKeyDown}>
      {children}
      {open && <Menu anchor={open.anchor} onClose={close} items={open.items} width={width} search={search} className="ctxm-menu" />}
    </div>
  )
}
