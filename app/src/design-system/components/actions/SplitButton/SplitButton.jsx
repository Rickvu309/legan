// SplitButton: one main action joined to a chevron that opens a menu of related actions, as in Linear's "Create issue | ⌄".
import { Icon } from '../../../icons/Icon.jsx'
import { Menu } from '../../../overlays/Menu/Menu.jsx'
import { usePopover } from '../../../overlays/Popover/Popover.jsx'
import '../Button/Button.css'
import './SplitButton.css'

// menuItems: Menu items ({ id, label, icon, shortcut, danger, disabled, onSelect } | { separator } | { header }).
// onMenuClick(id) is called for every chosen item, after its own onSelect.
export function SplitButton({ children, variant = 'primary', size = 'md', icon, onClick, menuItems = [], onMenuClick, disabled, menuLabel = 'More options', menuWidth = 200, className = '', ...rest }) {
  const p = usePopover()
  const items = menuItems.map(it => (it.separator || it.header) ? it : { ...it, onSelect: () => { it.onSelect?.(); onMenuClick?.(it.id ?? it.label) } })
  return (
    <div className={`split-btn ${variant} ${size} ${className}`} role="group" aria-disabled={disabled || undefined} {...rest}>
      <button type="button" className={`btn ${variant} ${size} split-btn-main`} disabled={disabled} onClick={onClick}>
        {icon && <Icon name={icon} />}{children}
      </button>
      <button type="button" ref={p.ref} className={`btn ${variant} ${size} split-btn-menu`} disabled={disabled}
        aria-label={menuLabel} aria-haspopup="menu" aria-expanded={p.open} onClick={p.toggle}>
        <Icon name="chevronDown" />
      </button>
      {p.open && <Menu anchor={p.anchor} onClose={p.close} items={items} align="end" width={menuWidth} />}
    </div>
  )
}
