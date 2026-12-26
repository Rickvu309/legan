import { useRef, type CSSProperties, type MouseEvent, type ReactNode } from 'react'
import { IconButton } from '../../components/actions/IconButton/IconButton.tsx'
import { isCut } from '../../hooks/useCut.ts'
import { Icon } from '../../icons/Icon.tsx'
import { Tooltip } from '../../overlays/Tooltip/Tooltip.tsx'
import './List.css'

export interface GroupHeadProps {
  label?: ReactNode
  meta?: ReactNode
  badge?: ReactNode
  count?: number
  glyph?: ReactNode
  tint?: string
  open?: boolean
  onToggle?: (event: MouseEvent<HTMLElement>) => void
  onAdd?: (event: MouseEvent<HTMLButtonElement>) => void
  actions?: ReactNode
  addLabel?: string
  chevron?: boolean
  className?: string
}

type GroupHeadStyle = CSSProperties & { '--group-tint': string }

export function GroupHead({ chevron, label, meta, badge, count, glyph, tint, open = true, onToggle, onAdd, actions, addLabel = 'Add…', className = '' }: GroupHeadProps) {
  const Tag = onToggle ? 'button' : 'div'
  const labelRef = useRef<HTMLSpanElement>(null)
  const tip = () => typeof label === 'string' && labelRef.current && isCut(labelRef.current) ? label : ''
  const tinted: GroupHeadStyle | undefined = tint ? { '--group-tint': tint } : undefined
  return (
    <div className={'group-head list-head ' + className} data-tint={tint ? '' : undefined} style={tinted}>
      <Tooltip whileExpanded label={tip}><Tag type={onToggle ? 'button' : undefined} className="list-disclosure" aria-expanded={onToggle ? open : undefined} onClick={onToggle}>
        {onToggle && <span className="list-caret" style={{ transform: open ? undefined : 'rotate(-90deg)' }}><Icon name={chevron ? 'chevronDown' : 'caretDown'} /></span>}
        {glyph}<span ref={labelRef} className="list-label">{label}</span>
        {meta != null && <span className="list-meta">{meta}</span>}{badge != null && <span className="list-badge">{badge}</span>}{count != null && <span className="count">{count.toLocaleString('en')}</span>}
      </Tag></Tooltip>
      {actions}
      {onAdd && <span className="list-add"><IconButton tone="inherit" icon="plus" label={addLabel.replace('…', '') + ' to ' + label} tooltip={addLabel} onClick={onAdd} /></span>}
    </div>
  )
}
