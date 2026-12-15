import { Icon } from '../../icons/Icon.jsx'
import { Divider } from '../../components/primitives/Divider/Divider.jsx'
import { Tooltip } from '../Tooltip/Tooltip.jsx'
import { useHotkey } from '../../hooks/useHotkey.js'
import './SelectionBar.css'

// Floats at the bottom center while count > 0: "3 selected ×", a divider, then the bulk actions.
// actions: [{ id, label, icon, shortcut, danger, disabled, onClick }]. Escape calls onClear.
// inline renders it in place (Storybook, the design system page) instead of fixed to the viewport.
export function SelectionBar({ count = 0, actions = [], onClear, inline = false, noun = 'selected', className = '' }) {
  useHotkey('escape', () => onClear?.(), { enabled: count > 0 && !!onClear })
  if (count <= 0) return null
  return (
    <div role="toolbar" aria-label="Bulk actions" className={`selbar${inline ? ' is-inline' : ''} ${className}`}>
      <span className="selbar-count" aria-live="polite">
        {count} {noun}
        {onClear && (
          <Tooltip label="Clear selection" keys="Esc" side="top">
            <button type="button" className="selbar-clear" aria-label="Clear selection" onClick={onClear}><Icon name="close" size={10} /></button>
          </Tooltip>
        )}
      </span>
      {actions.length > 0 && <Divider orientation="vertical" className="selbar-div" />}
      <div className="selbar-actions">
        {actions.map(a => {
          const btn = (
            <button key={a.id} type="button" className={'selbar-act' + (a.danger ? ' is-danger' : '')} disabled={a.disabled} onClick={a.onClick}
              aria-keyshortcuts={a.shortcut || undefined}>
              {a.icon && <Icon name={a.icon} />}{a.label}
            </button>
          )
          return a.shortcut ? <Tooltip key={a.id} label={a.label} keys={a.shortcut} side="top">{btn}</Tooltip> : btn
        })}
      </div>
    </div>
  )
}
