import { useState } from 'react'
import { Menu } from '../Menu/Menu.jsx'
import './ContextMenu.css'

// Wrap content or render a semantic element, such as a table row. For touch
// screens, a child function can attach the same actions to a visible button.
export function ContextMenu({
  as: Tag = 'div', items, children, width = 220, search = false, disabled = false, className = '', onKeyDown, ...props
}) {
  const [open, setOpen] = useState(null)
  const show = (event, x, y) => {
    if (disabled || event.target.closest?.('.popover')) return
    const list = typeof items === 'function' ? items(event) : items
    if (!list?.length) return
    event.preventDefault()
    const trigger = event.currentTarget
    if (trigger.tabIndex >= 0) trigger.focus({ preventScroll: true })
    const anchor = { left: x, right: x, top: y, bottom: y, width: 0, height: 0 }
    setOpen({ anchor, items: list })
  }
  const showBelow = event => {
    const r = event.currentTarget.getBoundingClientRect()
    show(event, r.left + 8, r.bottom)
  }
  const keyDown = event => {
    if (!event.currentTarget.contains(event.target)) return
    if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
      const r = event.target.getBoundingClientRect()
      show(event, r.left + 8, r.bottom)
    } else onKeyDown?.(event)
  }
  const classes = [Tag === 'div' && 'ctxm', open && 'is-open', className].filter(Boolean)
  return (
    <Tag {...props} className={classes.join(' ')} onContextMenu={e => show(e, e.clientX, e.clientY)} onKeyDown={keyDown}>
      {typeof children === 'function' ? children(showBelow, !!open) : children}
      {open && <Menu anchor={open.anchor} onClose={() => setOpen(null)} items={open.items} width={width} search={search} className="ctxm-menu" />}
    </Tag>
  )
}
