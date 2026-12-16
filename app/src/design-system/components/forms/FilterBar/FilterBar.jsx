import { useRef } from 'react'
import { Icon } from '../../../icons/Icon.jsx'
import { Input } from '../Input/Input.jsx'
import { Menu } from '../../../overlays/Menu/Menu.jsx'
import { usePopover } from '../../../overlays/Popover/Popover.jsx'
import { useFlip } from '../../../hooks/useFlip.js'
import './FilterBar.css'

// the operator button flips between the positive and negative form
const NEXT_OPERATOR = { 'is': 'is not', 'is not': 'is', 'includes': 'does not include', 'does not include': 'includes' }

// Both an external trigger and the active filter bar use the same field and value menus.
// Like Linear, nothing is highlighted until you point or press an arrow, and each value menu is 230 wide with a
// "Filter…" field, a checkbox slot and the option's trail (a count such as "2 issues"). A { separator: true }
// definition splits the fields.
export function FilterMenu({ availableFilters = [], onAdd, actions = [], onText, ...menu }) {
  const options = availableFilters.map(def => {
    if (def.separator) return def
    const add = option => onAdd?.({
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
  const emptyItem = onText && (text => ({
    id: 'text', label: `Text contains “${text}”`, icon: 'search', onSelect: () => onText(text),
  }))
  return <Menu search placeholder="Filter…" width={200} autoHighlight={false} {...menu} items={items} emptyItem={emptyItem} />
}

// Linear's filter row: a Filter button, one compound pill per active filter, and Clear all.
// filters: [{ id, field, fieldIcon, operator, value, valueNode }]
// availableFilters: [{ id, label, icon, defaultValue, options: [{ value, label, icon | iconNode }] }]
// onAdd(filter, definition, option) gets a ready-to-insert filter; onToggleOperator(id, nextOperator); onRemove(id); onClear()
export function FilterBar({ filters = [], availableFilters = [], onAdd, onText, onEdit, onRemove, onToggleOperator, onClear, className = '' }) {
  const p = usePopover()
  const barRef = useRef(null)
  useFlip(barRef, [filters.map(f => f.id).join(',')], { duration: 200 })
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
          {NEXT_OPERATOR[f.operator] && onToggleOperator
            ? <button type="button" className="fbar-seg fbar-op" title={`Change to “${NEXT_OPERATOR[f.operator]}”`}
                onClick={() => onToggleOperator(f.id, NEXT_OPERATOR[f.operator])}>{f.operator}</button>
            : <span className="fbar-seg fbar-op">{f.operator}</span>}
          {f.editable ? (
            <Input bare className="fbar-seg fbar-value" aria-label={f.field + ' ' + f.operator} placeholder="Contains…"
              value={f.value} htmlSize={Math.max(8, f.value.length + 1)} autoFocus={f.autoFocus}
              onChange={e => onEdit?.(f.id, e.target.value)}
              onBlur={e => { if (!e.target.value) onRemove?.(f.id) }}
              onKeyDown={e => {
                if (e.nativeEvent.isComposing) return
                if (e.key === 'Enter') e.currentTarget.blur()
                if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onRemove?.(f.id) }
              }} />
          ) : <span className="fbar-seg fbar-value">{f.valueNode}<span>{f.value}</span></span>}
          <button type="button" className="fbar-seg fbar-remove" aria-label={`Remove ${f.field} filter`} onClick={() => onRemove?.(f.id)}>
            <Icon name="close" />
          </button>
        </div>
      ))}
      {filters.length > 0 && <button type="button" className="fbar-clear" onClick={() => onClear?.()}>Clear all</button>}
      {p.open && <FilterMenu anchor={p.anchor} onClose={p.close} availableFilters={availableFilters} onAdd={onAdd} onText={onText} />}
    </div>
  )
}
