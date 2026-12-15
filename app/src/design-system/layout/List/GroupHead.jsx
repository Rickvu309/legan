import { Icon } from '../../icons/Icon.jsx'
import { Tooltip } from '../../overlays/Tooltip/Tooltip.jsx'

// A collapsible group heading: caret, glyph, label, count, and an optional round add button 8px from the edge.
// <GroupHead label="In Review" count={3} glyph={<StatusIcon status="in-review" />} open={open} onToggle={…} onAdd={…} addLabel="Add issue…" />
export function GroupHead({ label, count, glyph, open = true, onToggle, onAdd, addLabel = 'Add…', className = '' }) {
  return (
    <div className={'group-head list-head ' + className} role="button" tabIndex={0} aria-expanded={open}
      onClick={onToggle} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onToggle?.() } }}>
      <Icon name="caretDown" className="list-caret" style={{ transform: open ? undefined : 'rotate(-90deg)' }} />
      {glyph}<span className="list-label">{label}</span>{count != null && <span className="count">{count}</span>}
      <span className="spacer" />
      {onAdd && <Tooltip label={addLabel}><button className="list-add" aria-label={addLabel.replace('…', '') + ' to ' + label} onClick={e => { e.stopPropagation(); onAdd() }}><Icon name="plus" /></button></Tooltip>}
    </div>
  )
}
