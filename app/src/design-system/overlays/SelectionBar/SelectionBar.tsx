import type { MouseEventHandler, ReactNode, Ref } from 'react'
import { Icon } from '../../icons/Icon.tsx'
import { Button } from '../../components/actions/Button/Button.tsx'
import { Tooltip } from '../Tooltip/Tooltip.tsx'
import { useHotkey } from '../../hooks/useHotkey.ts'
import './SelectionBar.css'

export interface SelectionBarAction {
  id: string
  label: ReactNode
  icon?: string
  danger?: boolean
  disabled?: boolean
  shortcut?: string
  onClick?: MouseEventHandler<HTMLButtonElement>
}

export interface SelectionBarProps {
  count?: number
  actions?: SelectionBarAction[]
  onActions?: (button: HTMLElement) => void
  actionsRef?: Ref<HTMLElement>
  actionsOpen?: boolean
  onClear?: () => void
  inline?: boolean
  noun?: string
  className?: string
}

export function SelectionBar({ count = 0, actions = [], onActions, actionsRef, actionsOpen = false, onClear, inline = false, noun = 'selected', className = '' }: SelectionBarProps) {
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
