import type { HTMLAttributes, ReactNode } from 'react'
import { Icon } from '../../../icons/Icon.tsx'
import './Callout.css'

export type CalloutTone = 'neutral' | 'accent' | 'review' | 'pending' | 'error'

const TONE_ICONS: Record<CalloutTone, string> = { neutral: 'info', accent: 'sparkle', review: 'checkCircle', pending: 'clock', error: 'alert' }

export interface CalloutProps extends Omit<HTMLAttributes<HTMLDivElement>, 'title'> {
  tone?: CalloutTone
  size?: 'sm' | 'md'
  icon?: string | null
  title?: ReactNode
  children?: ReactNode
  className?: string
}

export function Callout({ tone = 'neutral', size = 'md', icon, title, children, className = '', ...rest }: CalloutProps) {
  const name = icon === undefined ? TONE_ICONS[tone] : icon
  return (
    <div className={`callout tone-${tone}${size === 'sm' ? ' is-sm' : ''}${name ? '' : ' no-icon'} ${className}`} role="note" {...rest}>
      {name && <span className="callout-icon"><Icon name={name} /></span>}
      <div className="callout-body">
        {title && <div className="callout-title">{title}</div>}
        {children && <div className="callout-text">{children}</div>}
      </div>
    </div>
  )
}
