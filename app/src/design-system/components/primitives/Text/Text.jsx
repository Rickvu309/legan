import { forwardRef } from 'react'
import './Text.css'

// Polymorphic typography atom bound strictly to Legan's type scale and semantic text roles.
// size: '2xs' | 'xs' | 'sm' | 'md' | 'lg' | 'xl' | '2xl' | '3xl'
// weight: 'regular' | 'normal' | 'medium' | 'semibold'
// tone: 'heading' | 'body' | 'muted' | 'caption' | 'accent' | 'error' | 'inherit'
export const Text = forwardRef(function Text({
  as: Tag = 'span', size = 'sm', weight, tone = 'body', mono = false, tabular = false, truncate = false, className = '', children, ...rest
}, ref) {
  const cls = [
    'txt',
    `txt-${size}`,
    weight && `txt-w-${weight}`,
    `txt-${tone}`,
    mono && 'txt-mono',
    tabular && 'txt-tabular',
    truncate && 'txt-trunc',
    className,
  ].filter(Boolean).join(' ')
  return <Tag ref={ref} className={cls} {...rest}>{children}</Tag>
})
