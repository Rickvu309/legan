import { IconButton } from '../../components/actions/IconButton/IconButton.jsx'
import { Icon } from '../../icons/Icon.jsx'
import './List.css'

export function GroupHead({ label, count, glyph, open = true, onToggle, onAdd, actions, addLabel = 'Add…', className = '' }) {
  const Tag = onToggle ? 'button' : 'div'
  return (
    <div className={'group-head list-head ' + className}>
      <Tag type={onToggle ? 'button' : undefined} className="list-disclosure" aria-expanded={onToggle ? open : undefined} onClick={onToggle}>
        {onToggle && <Icon name="caretDown" className="list-caret" style={{ transform: open ? undefined : 'rotate(-90deg)' }} />}
        {glyph}<span className="list-label">{label}</span>{count != null && <span className="count">{count}</span>}
      </Tag>
      {actions}
      {onAdd && <IconButton icon="plus" label={addLabel.replace('…', '') + ' to ' + label} tooltip={addLabel} onClick={onAdd} />}
    </div>
  )
}
