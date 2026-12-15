import { Icon } from '../../../icons/Icon.jsx'
import { choices } from '../../../hooks/choice.js'
import { Inline } from '../../primitives/Stack/Stack.jsx'
import './Tabs.css'

export function Tabs({ tabs, value, onChange, label, panelId, variant = 'default', className = '' }) {
  const { options, propsFor, onKeyDown } = choices(tabs, value, onChange)
  return (
    <Inline role="tablist" aria-label={label} className={`tabs ${variant} ${className}`} gap={variant === 'line' ? 0 : variant === 'compact' ? 0.5 : 1.5} onKeyDown={onKeyDown}>
      {options.map(t => (
        <button key={t.id} {...propsFor(t)} role="tab" className="tab" aria-selected={value === t.id}
          id={panelId && `${panelId}-${t.id}`} aria-controls={panelId}>
          {t.icon && <Icon name={t.icon} />}{t.label ?? t.id}
          {t.count != null && <span className="count">{t.count}</span>}
        </button>
      ))}
    </Inline>
  )
}
