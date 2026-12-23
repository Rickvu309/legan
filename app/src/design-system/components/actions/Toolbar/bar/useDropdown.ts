import { useRef, useState, type KeyboardEvent, type RefObject } from 'react'
import type { MenuItem, MenuItems } from '../../../../overlays/Menu/Menu.tsx'

const focus = (node: HTMLElement | null) => node?.focus({ preventScroll: true })

export interface Dropdown {
  open: boolean
  anchor: HTMLElement | null
  close: () => void
  toggle: () => void
  onKeyDown: (event: KeyboardEvent<HTMLElement>) => void
  leave: (next: HTMLElement | null) => void
  handBack: (items: MenuItem[]) => MenuItem[]
}

export function useDropdown(wrap: RefObject<HTMLElement | null>): Dropdown {
  const [open, setOpen] = useState(false)
  const origin = useRef<HTMLElement | null>(null)
  const close = () => setOpen(false)
  const show = () => {
    if (document.activeElement === document.body || !document.activeElement) focus(wrap.current?.querySelector('button') ?? null)
    origin.current = document.activeElement as HTMLElement | null
    setOpen(true)
  }
  const handItem = (item: MenuItem): MenuItem => ({
    ...item,
    submenu: item.submenu && handAll(item.submenu),
    onSelect: item.keepOpen ? item.onSelect : () => { focus(origin.current); item.onSelect?.() },
  })
  const handAll = (items: MenuItems): MenuItems => typeof items === 'function' ? query => items(query).map(handItem) : items.map(handItem)
  return {
    open, anchor: wrap.current, close,
    toggle: () => { if (open) close(); else show() },
    onKeyDown: event => {
      if (open || (event.key !== 'ArrowDown' && event.key !== 'ArrowUp')) return
      event.preventDefault()
      show()
    },
    leave: next => {
      if (!open) return
      focus(origin.current && wrap.current?.contains(origin.current) ? next : origin.current)
      close()
    },
    handBack: items => items.map(handItem),
  }
}
