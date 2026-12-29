import { useRef, type ReactNode } from 'react'
import { Icon } from '../../../icons/Icon.tsx'
import { Input } from '../Input/Input.tsx'
import { Menu, type MenuItem, type MenuProps } from '../../../overlays/Menu/Menu.tsx'
import { usePopover } from '../../../overlays/Popover/Popover.tsx'
import { CutText, Tooltip } from '../../../overlays/Tooltip/Tooltip.tsx'
import { useFlip } from '../../../hooks/useFlip.ts'
import { DURATION } from '../../../foundations/motion.ts'
import './FilterBar.css'

const NEXT_OPERATOR: Partial<Record<string, string>> = { 'is': 'is not', 'is not': 'is', 'includes': 'does not include', 'does not include': 'includes' }

export interface FilterOption {
  value: string | number
  label: string
  icon?: string
  iconNode?: ReactNode
  checked?: boolean
  trail?: ReactNode
}

export interface FilterDefinition {
  id: string
  label: string
  icon?: string
  defaultValue?: string
  options?: FilterOption[]
  search?: boolean
  separator?: false
}

export interface FilterSeparator {
  separator: true
}

export type AvailableFilter = FilterDefinition | FilterSeparator

export interface FilterBarFilter {
  id: string
  field: string
  fieldIcon?: string
  operator: string
  value?: string
  valueNode?: ReactNode
  editable?: boolean
  autoFocus?: boolean
}

export type FilterAddHandler = (filter: FilterBarFilter, definition: FilterDefinition, option: FilterOption | null) => void

export interface FilterMenuProps extends Omit<MenuProps, 'items' | 'emptyItem'> {
  availableFilters?: AvailableFilter[]
  onAdd?: FilterAddHandler
  actions?: MenuItem[]
  onText?: (text: string) => void
}

export function FilterMenu({ availableFilters = [], onAdd, actions = [], onText, ...menu }: FilterMenuProps) {
  const options = availableFilters.map((def): MenuItem => {
    if (def.separator) return def
    const add = (option: FilterOption | null) => onAdd?.({
      id: `${def.id}:${option ? option.value : def.defaultValue}`,
      field: def.label,
      fieldIcon: def.icon,
      operator: 'is',
      value: option ? option.label : def.defaultValue,
      valueNode: option?.iconNode,
    }, def, option)
    return def.options?.length
      ? { id: def.id, label: def.label, icon: def.icon, submenuSearch: def.search ?? true, submenuWidth: 230,
          submenuProps: { placeholder: 'Filter…', checkboxes: true },
          submenu: def.options.map(o => ({ id: String(o.value), label: o.label, icon: o.icon, iconNode: o.iconNode, checked: !!o.checked, trail: o.trail, onSelect: () => add(o) })) }
      : { id: def.id, label: def.label, icon: def.icon, disabled: def.options?.length === 0, onSelect: () => add(null) }
  })
  const items = [...actions.flatMap(action => [action, { separator: true }]), ...options]
  const emptyItem = onText && ((text: string): MenuItem => ({
    id: 'text', label: `Text contains “${text}”`, icon: 'search', onSelect: () => onText(text),
  }))
  return <Menu search placeholder="Filter…" width={200} autoHighlight={false} {...menu} items={items} emptyItem={emptyItem} />
}

export interface FilterBarProps {
  filters?: FilterBarFilter[]
  availableFilters?: AvailableFilter[]
  onAdd?: FilterAddHandler
  onText?: (text: string) => void
  onEdit?: (id: string, value: string) => void
  onRemove?: (id: string) => void
  onToggleOperator?: (id: string, operator: string) => void
  onClear?: () => void
  className?: string
}

export function FilterBar({ filters = [], availableFilters = [], onAdd, onText, onEdit, onRemove, onToggleOperator, onClear, className = '' }: FilterBarProps) {
  const p = usePopover<HTMLButtonElement>()
  const barRef = useRef<HTMLDivElement>(null)
  useFlip(barRef, [filters.map(f => f.id).join(',')], { duration: DURATION.medium })
  return (
    <div ref={barRef} className={'fbar ' + className} role="toolbar" aria-label="Filters">
      <Tooltip label={filters.length ? 'Add filter' : null}>
        <button ref={p.ref} type="button" data-flip-key="_add" className={'fbar-add' + (filters.length ? ' compact' : '')}
          aria-haspopup="menu" aria-expanded={p.open} aria-label={filters.length ? 'Add filter' : undefined}
          disabled={!availableFilters.length} onClick={p.toggle}>
          <Icon name="filter" />{!filters.length && 'Add filter'}
        </button>
      </Tooltip>
      {filters.map(f => (
        <div key={f.id} data-flip-key={f.id} className="fbar-pill" role="group" aria-label={`${f.field} filter`}>
          <span className="fbar-field">{f.fieldIcon && <Icon name={f.fieldIcon} />}{f.field}</span>
          {NEXT_OPERATOR[f.operator] && onToggleOperator
            ? <button type="button" className="fbar-seg fbar-op" title={`Change to “${NEXT_OPERATOR[f.operator]}”`}
                onClick={() => onToggleOperator(f.id, NEXT_OPERATOR[f.operator]!)}>{f.operator}</button>
            : <span className="fbar-seg fbar-op">{f.operator}</span>}
          {f.editable ? (
            <Input bare className="fbar-seg fbar-value" aria-label={f.field + ' ' + f.operator} placeholder="Contains…"
              value={f.value} htmlSize={Math.max(8, f.value!.length + 1)} autoFocus={f.autoFocus}
              onChange={e => onEdit?.(f.id, e.target.value)}
              onBlur={e => { if (!e.target.value) onRemove?.(f.id) }}
              onKeyDown={e => {
                if (e.nativeEvent.isComposing) return
                if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); e.currentTarget.blur() }
                if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onRemove?.(f.id) }
              }} />
          ) : <span className="fbar-seg fbar-value">{f.valueNode}<CutText className="fbar-value-text">{f.value ?? ''}</CutText></span>}
          <button type="button" className="fbar-seg fbar-remove" aria-label={`Remove ${f.field} filter`} onClick={() => onRemove?.(f.id)}>
            <Icon name="close" />
          </button>
        </div>
      ))}
      {filters.length > 0 && <button type="button" className="fbar-clear" onClick={() => onClear?.()}>Clear filters</button>}
      {p.open && <FilterMenu anchor={p.anchor} onClose={p.close} availableFilters={availableFilters} onAdd={onAdd} onText={onText} />}
    </div>
  )
}
