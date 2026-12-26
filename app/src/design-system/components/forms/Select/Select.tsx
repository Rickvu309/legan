import type { ComponentPropsWithoutRef, ReactNode } from 'react'
import { Icon } from '../../../icons/Icon.tsx'
import { Menu, type MenuShortcut } from '../../../overlays/Menu/Menu.tsx'
import { titleWhenCut } from '../../../overlays/titleWhenCut.ts'
import { usePopover } from '../../../overlays/Popover/Popover.tsx'
import './Select.css'

export interface SelectOption {
  value: string
  label: string
  icon?: string
  iconNode?: ReactNode
  description?: ReactNode
  shortcut?: MenuShortcut
  disabled?: boolean
}

export interface SelectProps extends Omit<ComponentPropsWithoutRef<'button'>, 'value' | 'onChange'> {
  value?: string
  onChange?: (value: string, option: SelectOption) => void
  options?: (string | SelectOption)[]
  note?: ReactNode
  placeholder?: string
  size?: 'sm' | 'md' | 'lg'
  variant?: 'secondary' | 'ghost' | 'field'
  search?: boolean
  searchPlaceholder?: string
  disabled?: boolean
  width?: number
  align?: 'start' | 'center' | 'end'
  ariaLabel?: string
  'aria-label'?: string
  className?: string
}

export function Select({
  value, onChange, options = [], note, placeholder = 'Select…', size = 'md', variant = 'secondary',
  search = false, searchPlaceholder, disabled = false, width, align = 'start', ariaLabel: ariaLabelProp, 'aria-label': ariaLabelAttr, className = '', ...props
}: SelectProps) {
  const ariaLabel = ariaLabelProp ?? ariaLabelAttr
  const p = usePopover<HTMLButtonElement>()
  const choices = options.map((o): SelectOption => typeof o === 'string' ? { value: o, label: o } : o)
  const current = choices.find(o => o.value === value)
  const items = [...(note ? [{ header: note }] : []), ...choices.map(o => ({
    id: String(o.value), label: o.label, icon: o.icon, iconNode: o.iconNode, disabled: o.disabled,
    trail: typeof o.description === 'string' ? o.description : o.description && <span className="sel-desc">{o.description}</span>,
    shortcut: o.shortcut, radio: true, checked: o.value === value,
    onSelect: () => { if (o.value !== value) onChange?.(o.value, o) },
  }))]
  return (
    <>
      <button ref={p.ref} type="button" className={`sel ${variant} ${size} ${className}`}
        aria-haspopup="menu" aria-expanded={p.open} aria-label={ariaLabel && `${ariaLabel}: ${current ? current.label : placeholder}`}
        disabled={disabled} onClick={p.toggle} {...props}>
        {current && (current.iconNode ?? (current.icon && <Icon name={current.icon} />))}
        <span className={'sel-label' + (current ? '' : ' placeholder')} onMouseEnter={titleWhenCut}>{current ? current.label : placeholder}</span>
        <Icon name="chevronDown" className="sel-caret" />
      </button>
      {p.open && (
        <Menu anchor={p.anchor} align={align} onClose={p.close} items={items} search={search} label={ariaLabel}
          placeholder={searchPlaceholder ?? (ariaLabel ? ariaLabel + '…' : 'Search…')} width={width ?? 220} />
      )}
    </>
  )
}
