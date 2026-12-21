import type { ReactNode } from 'react'
import { Keys, type KbdKind } from '../../data-display/Kbd/Kbd.tsx'
import { EmptyIllustration, EMPTY_ILLUSTRATIONS } from './EmptyIllustrations.tsx'
import './EmptyState.css'

export type EmptyStateVariant = 'feature' | 'compact' | 'inline'

export interface EmptyStateProps {
  illustration?: ReactNode
  variant?: EmptyStateVariant
  title?: ReactNode
  text?: ReactNode
  action?: ReactNode
  secondaryText?: ReactNode
  children?: ReactNode
  after?: ReactNode
}

export function EmptyState({ illustration, variant, title, text, action, secondaryText, children, after }: EmptyStateProps) {
  const acts = action ?? children
  const kind = variant ?? (illustration ? 'feature' : null)
  const art = kind === 'inline' ? null : typeof illustration === 'string'
    ? (EMPTY_ILLUSTRATIONS[illustration] && <EmptyIllustration name={illustration} />)
    : illustration

  if (kind === 'inline') {
    return (
      <div className="empty-inline">
        {title && <p className="empty-caption">{title}</p>}
        {text && <p className="empty-caption empty-caption-second">{text}</p>}
        {acts && <div className="empty-inline-acts">{acts}</div>}
      </div>
    )
  }

  if (kind === 'compact') {
    return (
      <div className={'empty empty-compact' + (art ? '' : ' empty-text-only')}>
        <div className="empty-compact-col">
          {art && <div className="empty-art">{art}</div>}
          {title && <p className="empty-caption">{title}</p>}
          {text && <p className="empty-caption">{text}</p>}
          {acts && <div className="empty-acts">{acts}</div>}
          {after && <div className="empty-after">{after}</div>}
        </div>
      </div>
    )
  }

  return (
    <div className={'empty empty-' + (kind ?? 'plain')}>
      <div className="empty-col">
        {art && <div className="empty-art">{art}</div>}
        {title && <h2 className="empty-title">{title}</h2>}
        {text && <p className="empty-text">{text}</p>}
        {secondaryText && <p className="empty-text empty-second">{secondaryText}</p>}
        {acts && <div className="empty-acts">{acts}</div>}
        {after && <div className="empty-after">{after}</div>}
      </div>
    </div>
  )
}

export interface EmptyChordProps {
  keys: string[]
  kind?: KbdKind
  variant?: KbdKind
}

export function EmptyChord({ keys, kind = 'on-accent', variant }: EmptyChordProps) {
  return <Keys keys={keys.join(' then ')} kind={variant ?? kind} />
}
