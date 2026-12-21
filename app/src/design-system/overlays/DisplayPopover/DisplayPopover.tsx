import { useId, type ReactNode } from 'react'
import { Icon } from '../../icons/Icon.tsx'
import { IconButton } from '../../components/actions/IconButton/IconButton.tsx'
import { SegmentedControl } from '../../components/navigation/SegmentedControl/SegmentedControl.tsx'
import { Select, type SelectOption } from '../../components/forms/Select/Select.tsx'
import { Toggle } from '../../components/forms/Toggle/Toggle.tsx'
import './DisplayPopover.css'

const VIEWS = [
  { id: 'list', label: <span className="dpop-view"><Icon name="details" />List</span> },
  { id: 'board', label: <span className="dpop-view"><Icon name="views" />Board</span> },
]

export type DisplayChoice = string | { id: string, value?: string, label: string } | { value: string, id?: string, label: string }

export interface DisplayOption {
  id: string
  label: string
  checked?: boolean
  value?: string
  options?: DisplayChoice[]
}

export interface DisplayProperty {
  id: string
  label: ReactNode
  visible?: boolean
}

export type DisplayView = 'list' | 'board'
export type DisplayDirection = 'asc' | 'desc'

const toOptions = (list: DisplayChoice[] | undefined) => (list || []).map((o): SelectOption => typeof o === 'string' ? { value: o, label: o } : { value: (o.value ?? o.id)!, label: o.label })

interface SelectRowProps {
  label: string
  value?: string | undefined
  options?: DisplayChoice[] | undefined
  onChange?: ((value: string) => void) | undefined
  lead?: ReactNode
}

function SelectRow({ label, value, options, onChange, lead }: SelectRowProps) {
  return (
    <div className="dpop-row">
      <span className="dpop-row-label">{label}</span>
      {lead}
      <Select size="sm" align="end" width={160} value={value} options={toOptions(options)}
        onChange={v => onChange?.(v)} ariaLabel={label} />
    </div>
  )
}

interface OptionRowProps {
  option: DisplayOption
  onChange?: ((id: string, value: string | boolean) => void) | undefined
}

function OptionRow({ option, onChange }: OptionRowProps) {
  if (option.options) return <SelectRow label={option.label} value={option.value} options={option.options} onChange={v => onChange?.(option.id, v)} />
  return (
    <div className="dpop-row">
      <span className="dpop-row-label" aria-hidden="true">{option.label}</span>
      <Toggle size="sm" label={option.label} checked={option.checked} onChange={v => onChange?.(option.id, v)} />
    </div>
  )
}

export interface DisplayPopoverProps {
  view?: DisplayView | null
  onViewChange?: (view: DisplayView) => void
  grouping?: string
  groupingOptions?: DisplayChoice[]
  onGroupingChange?: (grouping: string) => void
  subGrouping?: string
  subGroupingOptions?: DisplayChoice[]
  onSubGroupingChange?: (subGrouping: string) => void
  ordering?: string
  orderingOptions?: DisplayChoice[]
  onOrderingChange?: (ordering: string) => void
  orderingDirection?: DisplayDirection
  onOrderingDirectionChange?: (direction: DisplayDirection) => void
  orderingToggles?: DisplayOption[]
  toggles?: DisplayOption[]
  onToggleOption?: (id: string, value: string | boolean) => void
  listOptions?: DisplayOption[]
  properties?: DisplayProperty[]
  propertiesLabel?: ReactNode
  onToggleProperty?: (id: string, visible: boolean) => void
  onReset?: () => void
  inline?: boolean
  className?: string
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
}: DisplayPopoverProps) {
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
          {view !== null && <SegmentedControl label="Layout" options={VIEWS} value={view} onChange={v => onViewChange?.(v as DisplayView)} className="dpop-layout" />}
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
