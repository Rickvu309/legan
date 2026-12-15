// SplitButton: one main action joined to a chevron that opens a menu of related actions, as in Linear's "Create issue | ⌄".
import { Icon } from '../../../icons/Icon.jsx'
import { Menu } from '../../../overlays/Menu/Menu.jsx'
import { usePopover } from '../../../overlays/Popover/Popover.jsx'
import { Button } from '../Button/Button.jsx'
import './SplitButton.css'

// menuItems: Menu items ({ id, label, icon, shortcut, danger, disabled, onSelect } | { separator } | { header }).
// onMenuClick(id) is called for every chosen item, after its own onSelect.
export function SplitButton({ children, variant = 'primary', size = 'md', icon, onClick, menuItems = [], onMenuClick, disabled, menuLabel = 'More options', menuWidth = 200, className = '', ...rest }) {
  const p = usePopover()
  const items = menuItems.map(it => (it.separator || it.header) ? it : { ...it, onSelect: () => { it.onSelect?.(); onMenuClick?.(it.id ?? it.label) } })
  return (
    <div className={`split-btn ${variant} ${size} ${className}`} role="group" aria-disabled={disabled || undefined} {...rest}>
      <Button kind={variant} size={size} icon={icon} className="split-btn-main" disabled={disabled} onClick={onClick}>
        {children}
      </Button>
      <Button ref={p.ref} kind={variant} size={size} className="split-btn-menu" disabled={disabled}
        aria-label={menuLabel} aria-haspopup="menu" aria-expanded={p.open} onClick={p.toggle}>
        <Icon name="chevronDown" />
      </Button>
      {p.open && <Menu anchor={p.anchor} onClose={p.close} items={items} align="end" width={menuWidth} />}
    </div>
  )
}
