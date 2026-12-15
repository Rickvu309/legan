import { useMemo, useRef } from 'react'
import { Icon } from '../../../icons/Icon.jsx'
import { Menu } from '../../../overlays/Menu/Menu.jsx'
import { usePopover } from '../../../overlays/Popover/Popover.jsx'
import { useFlip } from '../../../hooks/useFlip.js'
import './FilterBar.css'

// the operator button flips between the positive and negative form
const NEXT_OPERATOR = { 'is': 'is not', 'is not': 'is', 'includes': 'does not include', 'does not include': 'includes' }

// Linear's filter row: a Filter button, one compound pill per active filter, and Clear all.
// filters: [{ id, field, fieldIcon, operator, value, valueNode }]
// availableFilters: [{ id, label, icon, defaultValue, options: [{ value, label, icon | iconNode }] }]
// onAdd(filter, definition, option) gets a ready-to-insert filter; onToggleOperator(id, nextOperator); onRemove(id); onClear()
export function FilterBar({ filters = [], availableFilters = [], onAdd, onRemove, onToggleOperator, onClear, className = '' }) {
  const p = usePopover()
  const barRef = useRef(null)
  useFlip(barRef, [filters.map(f => f.id).join(',')], { duration: 200 })
  const items = useMemo(() => availableFilters.map(def => {
    const add = option => onAdd?.({
      id: `${def.id}:${option ? option.value : def.defaultValue}`,
      field: def.label,
      fieldIcon: def.icon,
      operator: 'is',
      value: option ? option.label : def.defaultValue,
      valueNode: option?.iconNode,
    }, def, option)
    return def.options?.length
      ? { id: def.id, label: def.label, icon: def.icon, submenuSearch: def.options.length > 6, submenuWidth: 200,
          submenu: def.options.map(o => ({ id: String(o.value), label: o.label, icon: o.icon, iconNode: o.iconNode, onSelect: () => add(o) })) }
      : { id: def.id, label: def.label, icon: def.icon, onSelect: () => add(null) }
  }), [availableFilters, onAdd])

  return (
    <div ref={barRef} className={'fbar ' + className} role="toolbar" aria-label="Filters">
      <button ref={p.ref} type="button" data-flip-key="_add" className={'fbar-add' + (filters.length ? ' compact' : '')}
        aria-haspopup="menu" aria-expanded={p.open} aria-label={filters.length ? 'Add filter' : 'Filter'}
        disabled={!availableFilters.length} onClick={p.toggle}>
        <Icon name="filter" />{!filters.length && 'Filter'}
      </button>
      {filters.map(f => (
        <div key={f.id} data-flip-key={f.id} className="fbar-pill" role="group" aria-label={`${f.field} filter`}>
          <span className="fbar-field">{f.fieldIcon && <Icon name={f.fieldIcon} />}{f.field}</span>
          <button type="button" className="fbar-seg fbar-op" title={`Change to “${NEXT_OPERATOR[f.operator] ?? f.operator}”`}
            onClick={() => onToggleOperator?.(f.id, NEXT_OPERATOR[f.operator] ?? f.operator)}>{f.operator}</button>
          <span className="fbar-seg fbar-value">{f.valueNode}{f.value}</span>
          <button type="button" className="fbar-seg fbar-remove" aria-label={`Remove ${f.field} filter`} onClick={() => onRemove?.(f.id)}>
            <Icon name="close" />
          </button>
        </div>
      ))}
      {filters.length > 0 && <button type="button" className="fbar-clear" onClick={() => onClear?.()}>Clear all</button>}
      {p.open && <Menu anchor={p.anchor} onClose={p.close} items={items} search placeholder="Filter…" width={200} />}
    </div>
  )
}
