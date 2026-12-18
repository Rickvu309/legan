import { Icon } from '../../../icons/Icon.jsx'
import { Menu } from '../../../overlays/Menu/Menu.jsx'
import { usePopover } from '../../../overlays/Popover/Popover.jsx'
import './Select.css'

export function Select({
  value, onChange, options = [], placeholder = 'Select…', size = 'md', variant = 'secondary',
  search = false, searchPlaceholder, disabled = false, width, align = 'start', ariaLabel: ariaLabelProp, 'aria-label': ariaLabelAttr, className = '', ...props
}) {
  const ariaLabel = ariaLabelProp ?? ariaLabelAttr
  const p = usePopover()
  const choices = options.map(o => typeof o === 'string' ? { value: o, label: o } : o)
  const current = choices.find(o => o.value === value)
  const items = choices.map(o => ({
    id: String(o.value), label: o.label, icon: o.icon, iconNode: o.iconNode, disabled: o.disabled,
    trail: o.description && <span className="sel-desc">{o.description}</span>,
    shortcut: o.shortcut, radio: true, checked: o.value === value,
    onSelect: () => { if (o.value !== value) onChange?.(o.value, o) },
  }))
  return (
    <>
      <button ref={p.ref} type="button" className={`sel ${variant} ${size} ${className}`}
        aria-haspopup="menu" aria-expanded={p.open} aria-label={ariaLabel && `${ariaLabel}: ${current ? current.label : placeholder}`}
        disabled={disabled} onClick={p.toggle} {...props}>
        {current && (current.iconNode ?? (current.icon && <Icon name={current.icon} />))}
        <span className={'sel-label' + (current ? '' : ' placeholder')}>{current ? current.label : placeholder}</span>
        <Icon name="chevronDown" className="sel-caret" />
      </button>
      {p.open && (
        <Menu anchor={p.anchor} align={align} onClose={p.close} items={items} search={search} label={ariaLabel}
          placeholder={searchPlaceholder ?? (ariaLabel ? ariaLabel + '…' : 'Search…')} width={width ?? 220} />
      )}
    </>
  )
}
