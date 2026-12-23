import type { ReactNode } from 'react'
import { Icon } from '../../../icons/Icon.tsx'
import { choices, type ChoiceOption } from '../../../hooks/choice.ts'
import { Inline } from '../../primitives/Stack/Stack.tsx'
import './Tabs.css'

export type TabsVariant = 'default' | 'compact' | 'sidebar' | 'line'

export interface TabItem extends ChoiceOption {
  id: string
  label?: ReactNode
  icon?: string
  count?: ReactNode
  quiet?: boolean
  disabled?: boolean
}

export interface TabsProps {
  tabs: readonly (TabItem | string)[]
  value?: string
  onChange?: (id: string) => void
  label?: string
  panelId?: string
  variant?: TabsVariant
  className?: string
}

export function Tabs({ tabs, value, onChange, label, panelId, variant = 'default', className = '' }: TabsProps) {
  const { options, propsFor, onKeyDown } = choices(tabs, value, onChange)
  return (
    <Inline role="tablist" aria-label={label} className={`tabs ${variant} ${className}`} gap={variant === 'line' ? 0 : variant === 'compact' ? 0.5 : 1.5} onKeyDown={onKeyDown}>
      {options.map(t => (
        <button key={t.id} {...propsFor(t)} role="tab" className="tab" data-quiet={t.quiet || undefined} aria-selected={value === t.id}
          id={panelId && `${panelId}-${t.id}`} aria-controls={panelId}>
          {t.icon && <Icon name={t.icon} />}{t.label ?? t.id}
          {t.count != null && <span className="count">{t.count}</span>}
        </button>
      ))}
    </Inline>
  )
}
