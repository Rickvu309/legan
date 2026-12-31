import { useState, type ElementType, type HTMLAttributes, type KeyboardEvent, type KeyboardEventHandler, type MouseEvent, type ReactNode } from 'react'
import { Menu, type MenuItem } from '../Menu/Menu.tsx'
import type { VirtualAnchor } from '../Popover/Popover.tsx'
import './ContextMenu.css'

export type ContextMenuEvent = MouseEvent<HTMLElement> | KeyboardEvent<HTMLElement>

export interface ContextMenuProps extends Omit<HTMLAttributes<HTMLElement>, 'children' | 'onKeyDown' | 'onSelect'> {
  as?: ElementType
  items?: MenuItem[] | ((event: ContextMenuEvent) => MenuItem[] | null | undefined)
  getItems?: () => MenuItem[]
  children?: ReactNode | ((open: (event: ContextMenuEvent) => void, isOpen: boolean) => ReactNode)
  width?: number
  search?: boolean
  disabled?: boolean
  className?: string
  onKeyDown?: KeyboardEventHandler<HTMLElement>
}

interface OpenMenu {
  anchor: VirtualAnchor
  items: MenuItem[]
}

export function ContextMenu({
  as: Tag = 'div', items, getItems, children, width = 220, search = false, disabled = false, className = '', onKeyDown, ...props
}: ContextMenuProps) {
  const [open, setOpen] = useState<OpenMenu | null>(null)
  const show = (event: ContextMenuEvent, x: number, y: number) => {
    if (disabled || (event.target as Element).closest?.('.popover')) return
    const list = getItems ? getItems() : typeof items === 'function' ? items(event) : items
    if (!list?.length) return
    event.preventDefault()
    const trigger = event.currentTarget
    if (trigger.tabIndex >= 0) trigger.focus({ preventScroll: true })
    const anchor = { left: x, right: x, top: y, bottom: y, width: 0, height: 0 }
    setOpen({ anchor, items: list })
  }
  const showBelow = (event: ContextMenuEvent) => {
    const r = event.currentTarget.getBoundingClientRect()
    show(event, r.left + 8, r.bottom)
  }
  const keyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (!event.currentTarget.contains(event.target as Node)) return
    if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
      const r = (event.target as Element).getBoundingClientRect()
      show(event, r.left + 8, r.bottom)
    } else onKeyDown?.(event)
  }
  const classes = [Tag === 'div' && 'ctxm', open && 'is-open', className].filter(Boolean)
  return (
    <Tag {...props} className={classes.join(' ')} onContextMenu={(e: MouseEvent<HTMLElement>) => show(e, e.clientX, e.clientY)} onKeyDown={keyDown}>
      {typeof children === 'function' ? children(showBelow, !!open) : children}
      {open && <Menu anchor={open.anchor} onClose={() => setOpen(null)} items={getItems?.() ?? open.items} width={width} search={search} className="ctxm-menu" />}
    </Tag>
  )
}
