import { IconButton } from '../../components/actions/IconButton/IconButton.jsx'
import { Icon } from '../../icons/Icon.jsx'
import './List.css'

export function GroupHead({ label, count, glyph, tint, open = true, onToggle, onAdd, actions, addLabel = 'Add…', className = '' }) {
  const Tag = onToggle ? 'button' : 'div'
  return (
    <div className={'group-head list-head ' + className} data-tint={tint ? '' : undefined} style={tint ? { '--group-tint': tint } : undefined}>
      <Tag type={onToggle ? 'button' : undefined} className="list-disclosure" aria-expanded={onToggle ? open : undefined} onClick={onToggle}>
        {onToggle && <span className="list-caret" style={{ transform: open ? undefined : 'rotate(-90deg)' }}><Icon name="caretDown" /></span>}
        {glyph}<span className="list-label">{label}</span>{count != null && <span className="count">{count}</span>}
      </Tag>
      {actions}
      {onAdd && <span className="list-add"><IconButton tone="inherit" icon="plus" label={addLabel.replace('…', '') + ' to ' + label} tooltip={addLabel} onClick={onAdd} /></span>}
    </div>
  )
}
