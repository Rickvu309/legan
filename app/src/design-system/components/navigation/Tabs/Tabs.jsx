import { Icon } from '../../../icons/Icon.jsx'
import './Tabs.css'

export function Tabs({ tabs, value, onChange, className = '' }) {
  return (
    <div role="tablist" className={className} style={{ display: 'flex', gap: 6 }}>
      {tabs.map(t => {
        const id = t.id ?? t
        return (
          <button key={id} role="tab" className="tab" aria-selected={value === id} onClick={() => onChange(id)}>
            {t.icon && <Icon name={t.icon} />}{t.label ?? t}{t.count != null && <span className="count">{t.count}</span>}
          </button>
        )
      })}
    </div>
  )
}
