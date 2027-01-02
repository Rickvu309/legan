import type { HTMLAttributes, MouseEventHandler, ReactNode } from 'react'
import { Icon } from '../../../icons/Icon.tsx'
import { Menu, type MenuItem } from '../../../overlays/Menu/Menu.tsx'
import { usePopover } from '../../../overlays/Popover/Popover.tsx'
import { Button, type ButtonKind, type ButtonSize } from '../Button/Button.tsx'
import './SplitButton.css'

export interface SplitButtonItem extends MenuItem {
  label?: string
}

export type SplitButtonVariant = Exclude<ButtonKind, 'ghost'>

export interface SplitButtonProps extends Omit<HTMLAttributes<HTMLDivElement>, 'onClick'> {
  children?: ReactNode
  variant?: SplitButtonVariant
  size?: ButtonSize
  icon?: string
  onClick?: MouseEventHandler<HTMLElement>
  menuItems?: SplitButtonItem[]
  onMenuClick?: (id: string) => void
  onMenuOpenChange?: (open: boolean) => void
  disabled?: boolean
  menuLabel?: string
  menuWidth?: number
  className?: string
}

export function SplitButton({ children, variant = 'primary', size = 'md', icon, onClick, menuItems = [], onMenuClick, onMenuOpenChange, disabled, menuLabel = 'More options', menuWidth = 200, className = '', 'aria-describedby': describedBy, ...rest }: SplitButtonProps) {
  const p = usePopover()
  const items = menuItems.map(it => (it.separator || it.header) ? it : { ...it, onSelect: () => { it.onSelect?.(); onMenuClick?.((it.id ?? it.label)!) } })
  return (
    <div className={`split-btn ${variant} ${size} ${className}`} role="group" aria-disabled={disabled || undefined} {...rest}>
      <Button kind={variant} size={size} icon={icon} className="split-btn-main" disabled={disabled} aria-describedby={describedBy} onClick={onClick}>
        {children}
      </Button>
      <Button ref={p.ref} kind={variant} size={size} className="split-btn-menu" disabled={disabled}
        aria-label={menuLabel} aria-haspopup="menu" aria-expanded={p.open} onClick={() => { p.toggle(); onMenuOpenChange?.(!p.open) }}>
        <Icon name="chevronDown" />
      </Button>
      {p.open && <Menu anchor={p.anchor} onClose={() => { p.close(); onMenuOpenChange?.(false) }} items={items} align="end" width={menuWidth} />}
    </div>
  )
}
