import { useMemo } from 'react'
import { Icon } from '../../../icons/Icon.jsx'
import { Menu } from '../../../overlays/Menu/Menu.jsx'
import { usePopover } from '../../../overlays/Popover/Popover.jsx'
import './Select.css'

// A picker button that opens a Menu of options and shows the chosen one, like Linear's environment, model and display pickers.
// options: [{ value, label, icon | iconNode, description, shortcut }]
export function Select({
  value, onChange, options = [], placeholder = 'Select…', size = 'md', variant = 'secondary',
  search = false, searchPlaceholder, disabled = false, width, ariaLabel, className = '',
}) {
  const p = usePopover()
  const current = options.find(o => o.value === value)
  const items = useMemo(() => options.map(o => ({
    id: String(o.value),
    label: o.label,
    icon: o.icon,
    iconNode: o.iconNode,
    trail: o.description && <span className="sel-desc">{o.description}</span>,
    shortcut: o.shortcut,
    checked: o.value === value,
    onSelect: () => { if (o.value !== value) onChange?.(o.value, o) },
  })), [options, value, onChange])
  return (
    <>
      <button ref={p.ref} type="button" className={`sel ${variant} ${size} ${className}`}
        aria-haspopup="menu" aria-expanded={p.open} aria-label={ariaLabel && `${ariaLabel}: ${current ? current.label : placeholder}`} disabled={disabled}
        onClick={p.toggle}>
        {current && (current.iconNode ?? (current.icon && <Icon name={current.icon} />))}
        <span className={'sel-label' + (current ? '' : ' placeholder')}>{current ? current.label : placeholder}</span>
        <Icon name="chevronDown" className="sel-caret" />
      </button>
      {p.open && (
        <Menu anchor={p.anchor} onClose={p.close} items={items} search={search}
          placeholder={searchPlaceholder ?? (ariaLabel ? ariaLabel + '…' : 'Search…')} width={width ?? 220} />
      )}
    </>
  )
}
