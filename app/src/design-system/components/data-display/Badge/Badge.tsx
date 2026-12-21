import type { ComponentPropsWithoutRef, ReactNode } from 'react'
import './Badge.css'

export type BadgeTone = 'neutral' | 'accent' | 'review' | 'pending' | 'error'
export type BadgeSize = 'sm' | 'md'

export interface BadgeProps extends ComponentPropsWithoutRef<'span'> {
  children?: ReactNode
  tone?: BadgeTone
  dot?: boolean
  size?: BadgeSize
  className?: string
}

export function Badge({ children, tone, dot = false, size = 'md', className = '', ...rest }: BadgeProps) {
  if (dot) return <span className={`badge-dot tone-${tone ?? 'accent'} ${className}`} role={rest['aria-label'] ? 'status' : undefined} {...rest} />
  return <span className={`badge ${size} tone-${tone ?? 'neutral'} ${className}`} {...rest}>{children}</span>
}
