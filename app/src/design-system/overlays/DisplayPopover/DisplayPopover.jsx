import { useId } from 'react'
import { Icon } from '../../icons/Icon.jsx'
import { IconButton } from '../../components/actions/IconButton/IconButton.jsx'
import { SegmentedControl } from '../../components/navigation/SegmentedControl/SegmentedControl.jsx'
import { Select } from '../../components/forms/Select/Select.jsx'
import { Toggle } from '../../components/forms/Toggle/Toggle.jsx'
import './DisplayPopover.css'

// Linear's Display options for Issues, Projects and Views: layout, grouping, ordering, view options, list options and display properties.
// properties: chips that show or hide a part of each row, under propertiesLabel (Linear's Workbench says List properties).
// toggles, orderingToggles (rows under Ordering) and listOptions (under a List options heading) share one row shape and onToggleOption.
// inline renders the panel as a Raised card on its own; pass inline={false} when it sits inside a Popover that already draws the surface.
const VIEWS = [
  { id: 'list', label: <span className="dpop-view"><Icon name="details" />List</span> },
  { id: 'board', label: <span className="dpop-view"><Icon name="views" />Board</span> },
]

const toOptions = list => (list || []).map(o => typeof o === 'string' ? { value: o, label: o } : { value: o.value ?? o.id, label: o.label })

function SelectRow({ label, value, options, onChange, lead }) {
  return (
    <div className="dpop-row">
      <span className="dpop-row-label">{label}</span>
      {lead}
      <Select size="sm" align="end" width={160} value={value} options={toOptions(options)}
        onChange={v => onChange?.(v)} ariaLabel={label} />
    </div>
  )
}

// An option is a Toggle ({ id, label, checked }) or, when it has options, a Select ({ id, label, value, options }).
function OptionRow({ option, onChange }) {
  if (option.options) return <SelectRow label={option.label} value={option.value} options={option.options} onChange={v => onChange?.(option.id, v)} />
  return (
    <div className="dpop-row">
      <span className="dpop-row-label" aria-hidden="true">{option.label}</span>
      <Toggle size="sm" label={option.label} checked={option.checked} onChange={v => onChange?.(option.id, v)} />
    </div>
  )
}

export function DisplayPopover({
  view = 'list', onViewChange,
  grouping, groupingOptions = [], onGroupingChange,
  subGrouping, subGroupingOptions = [], onSubGroupingChange,
  ordering, orderingOptions = [], onOrderingChange,
  orderingDirection, onOrderingDirectionChange, orderingToggles = [],
  toggles = [], onToggleOption,
  listOptions = [],
  properties = [], propertiesLabel = 'Display properties', onToggleProperty,
  onReset, inline = true, className = '',
}) {
  const propsId = useId()
  const desc = orderingDirection === 'desc'
  const direction = onOrderingDirectionChange && (
    <IconButton size="sm" icon="orderDirection" className={'dpop-direction' + (desc ? ' is-desc' : '')}
      label={desc ? 'Descending' : 'Ascending'} tooltip={desc ? 'Order descending' : 'Order ascending'}
      onClick={() => onOrderingDirectionChange(desc ? 'asc' : 'desc')} />
  )
  const rows = groupingOptions.length > 0 || orderingOptions.length > 0
  const props = properties.length > 0 && (
    <div className="dpop-props">
      <div className="dpop-heading" id={propsId}>{propertiesLabel}</div>
      <div className="dpop-chips" role="group" aria-labelledby={propsId}>
        {properties.map(p => (
          <button key={p.id} type="button" className="dpop-chip" aria-pressed={!!p.visible}
            onClick={() => onToggleProperty?.(p.id, !p.visible)}>
            {p.label}
          </button>
        ))}
      </div>
    </div>
  )
  return (
    <div className={`dpop${inline ? ' dpop-inline' : ''} ${className}`}>
      {(view !== null || rows) && (
        <div className="dpop-section">
          {view !== null && <SegmentedControl label="Layout" options={VIEWS} value={view} onChange={v => onViewChange?.(v)} className="dpop-layout" />}
          {groupingOptions.length > 0 && <SelectRow label="Grouping" value={grouping} options={groupingOptions} onChange={onGroupingChange} />}
          {subGroupingOptions.length > 0 && <SelectRow label="Sub-grouping" value={subGrouping} options={subGroupingOptions} onChange={onSubGroupingChange} />}
          {orderingOptions.length > 0 && <SelectRow label="Ordering" value={ordering} options={orderingOptions} onChange={onOrderingChange} lead={direction} />}
          {orderingToggles.map(t => <OptionRow key={t.id} option={t} onChange={onToggleOption} />)}
        </div>
      )}
      {toggles.length > 0 && (
        <div className="dpop-section">
          {toggles.map(t => <OptionRow key={t.id} option={t} onChange={onToggleOption} />)}
        </div>
      )}
      {listOptions.length > 0 ? (
        <div className="dpop-section">
          <div className="dpop-title">List options</div>
          {listOptions.map(t => <OptionRow key={t.id} option={t} onChange={onToggleOption} />)}
          {props}
        </div>
      ) : props && <div className="dpop-section">{props}</div>}
      {onReset && (
        <div className="dpop-foot">
          <button type="button" className="dpop-reset" onClick={onReset}>Reset to default</button>
        </div>
      )}
    </div>
  )
}
