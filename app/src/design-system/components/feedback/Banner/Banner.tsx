import type { HTMLAttributes, ReactNode } from 'react'
import { Icon } from '../../../icons/Icon.tsx'
import { IconButton } from '../../actions/IconButton/IconButton.tsx'
import './Banner.css'

export type BannerTone = 'neutral' | 'accent' | 'pending' | 'error' | 'review'

const TONE_ICONS: Record<BannerTone, string> = { neutral: 'info', accent: 'sparkle', pending: 'clock', error: 'alert', review: 'checkCircle' }

export interface BannerProps extends HTMLAttributes<HTMLDivElement> {
  tone?: BannerTone
  icon?: string | null
  children?: ReactNode
  actionLabel?: ReactNode
  onAction?: () => void
  onDismiss?: () => void
  dismissLabel?: string
  size?: 'sm' | 'md'
  className?: string
}

export function Banner({ tone = 'neutral', icon, children, actionLabel, onAction, onDismiss, dismissLabel = 'Dismiss', size = 'md', className = '', ...rest }: BannerProps) {
  const compact = size === 'sm'
  const name = icon === undefined ? (compact ? null : TONE_ICONS[tone]) : icon
  const urgent = tone === 'error' || tone === 'pending'
  return (
    <div className={`banner tone-${tone}${compact ? ' compact' : ''} ${className}`} role={urgent ? 'alert' : 'status'} {...rest}>
      {name && <span className="banner-icon"><Icon name={name} /></span>}
      <span className="banner-text">{children}</span>
      {actionLabel && <button type="button" className="banner-action" onClick={onAction}>{actionLabel}</button>}
      {onDismiss && <IconButton className="banner-dismiss" icon="close" label={dismissLabel} size="sm" onClick={onDismiss} />}
    </div>
  )
}
