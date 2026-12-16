import { useId } from 'react'
import { Icon } from '../../icons/Icon.jsx'
import { SegmentedControl } from '../../components/navigation/SegmentedControl/SegmentedControl.jsx'
import { Select } from '../../components/forms/Select/Select.jsx'
import { Toggle } from '../../components/forms/Toggle/Toggle.jsx'
import './DisplayPopover.css'

// Linear's Display options for Issues, Projects and Views: layout, grouping, ordering, view toggles and display properties.
// Measured on Linear: a 300px panel, 32px rows with 12px labels, 120px selects, 22x14 switches and 24px property chips.
// inline renders the panel as a Raised card on its own; pass inline={false} when it sits inside a Popover that already draws the surface.
const VIEWS = [
  { id: 'list', label: <span className="dpop-view"><Icon name="details" />List</span> },
  { id: 'board', label: <span className="dpop-view"><Icon name="views" />Board</span> },
]

const toOptions = list => (list || []).map(o => typeof o === 'string' ? { value: o, label: o } : { value: o.value ?? o.id, label: o.label })

function Row({ label, value, options, onChange }) {
  return (
    <div className="dpop-row">
      <span className="dpop-row-label">{label}</span>
      <Select size="sm" className="dpop-select" value={value} options={toOptions(options)} onChange={v => onChange?.(v)} ariaLabel={label} width={180} />
    </div>
  )
}

export function DisplayPopover({
  view = 'list', onViewChange,
  grouping, groupingOptions = [], onGroupingChange,
  ordering, orderingOptions = [], onOrderingChange,
  properties = [], onToggleProperty,
  toggles = [], onToggleOption,
  onReset, inline = true, className = '',
}) {
  const propsId = useId()
  return (
    <div className={`dpop${inline ? ' dpop-inline' : ''} ${className}`}>
      {view !== null && <div className="dpop-section dpop-views">
        <SegmentedControl label="Layout" options={VIEWS} value={view} onChange={v => onViewChange?.(v)} className="dpop-layout" />
      </div>}
      {(groupingOptions.length > 0 || orderingOptions.length > 0) && (
        <div className="dpop-section">
          {groupingOptions.length > 0 && <Row label="Grouping" value={grouping} options={groupingOptions} onChange={onGroupingChange} />}
          {orderingOptions.length > 0 && <Row label="Ordering" value={ordering} options={orderingOptions} onChange={onOrderingChange} />}
        </div>
      )}
      {toggles.length > 0 && (
        <div className="dpop-section">
          {toggles.map(t => (
            <div key={t.id} className="dpop-row">
              <span className="dpop-row-label" aria-hidden="true">{t.label}</span>
              <Toggle size="sm" label={t.label} checked={t.checked} onChange={v => onToggleOption?.(t.id, v)} />
            </div>
          ))}
        </div>
      )}
      {properties.length > 0 && (
        <div className="dpop-section">
          <div className="dpop-heading" id={propsId}>Display properties</div>
          <div className="dpop-chips" role="group" aria-labelledby={propsId}>
            {properties.map(p => (
              <button key={p.id} type="button" className="dpop-chip" aria-pressed={!!p.visible}
                onClick={() => onToggleProperty?.(p.id, !p.visible)}>
                {p.label}
              </button>
            ))}
          </div>
        </div>
      )}
      {onReset && (
        <div className="dpop-foot">
          <button type="button" className="dpop-reset" onClick={onReset}>Reset to default</button>
        </div>
      )}
    </div>
  )
}
