import { Icon } from '../../icons/Icon.jsx'
import { Button } from '../../components/actions/Button/Button.jsx'
import { Tooltip } from '../Tooltip/Tooltip.jsx'
import { useHotkey } from '../../hooks/useHotkey.js'
import './SelectionBar.css'

// Linear's pill: "2 selected", then "⌘ Actions" or the bulk actions, then ×. It floats at the bottom center
// while count > 0, over the list it sits in when that list's container is positioned.
// actions: [{ id, label, icon, shortcut, danger, disabled, onClick }]. onActions(button) opens the caller's
// actions menu (actionsRef holds that button, for a shortcut to open it from), and actionsOpen marks it open.
// Escape calls onClear.
// inline renders it in place (Storybook, the design system page) instead of floating.
export function SelectionBar({ count = 0, actions = [], onActions, actionsRef, actionsOpen = false, onClear, inline = false, noun = 'selected', className = '' }) {
  useHotkey('escape', () => onClear?.(), { enabled: count > 0 && !!onClear })
  if (count <= 0) return null
  return (
    <div role="toolbar" aria-label="Bulk actions" className={`selbar${inline ? ' is-inline' : ''} ${className}`}>
      <span className="selbar-count" aria-live="polite">{count} {noun}</span>
      {onActions && (
        <Button ref={actionsRef} className="selbar-menu" aria-haspopup="menu" aria-expanded={actionsOpen} aria-keyshortcuts="Meta+K"
          onClick={e => onActions(e.currentTarget)}>
          <span className="selbar-cmd" aria-hidden="true">⌘</span>Actions
        </Button>
      )}
      {actions.length > 0 && (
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
      )}
      {onClear && (
        <Tooltip label="Clear selection" keys="Esc" side="top">
          <button type="button" className="selbar-clear" aria-label="Clear selection" onClick={onClear}><Icon name="close" size={16} /></button>
        </Tooltip>
      )}
    </div>
  )
}
