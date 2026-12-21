import { forwardRef, type ElementType, type ForwardedRef, type HTMLAttributes } from 'react'
import '../../../foundations/typography.css'
import './Text.css'

export type TextVariant = 'title' | 'editor-heading' | 'section' | 'reading' | 'caption' | 'id' | 'card-id'
export type TextSize = '2xs' | 'xs' | 'sm' | 'md' | 'lg' | 'xl' | '2xl' | '3xl'
export type TextWeight = 'regular' | 'normal' | 'medium' | 'semibold'
export type TextTone = 'heading' | 'body' | 'muted' | 'caption' | 'accent' | 'error' | 'inherit'

export interface TextProps extends HTMLAttributes<HTMLElement> {
  as?: ElementType
  variant?: TextVariant
  size?: TextSize
  weight?: TextWeight
  tone?: TextTone
  mono?: boolean
  tabular?: boolean
  truncate?: boolean
}

const styles: Record<string, TextVariant> = {
  '2xl-semibold': 'title',
  'lg-normal': 'reading',
  'lg-semibold': 'section',
  'xs-normal': 'caption',
}

export const Text = forwardRef<HTMLElement, TextProps>(function Text({
  as: Tag = 'span', variant, size = 'sm', weight, tone = 'body', mono = false, tabular = false, truncate = false, className = '', children, ...rest
}: TextProps, ref: ForwardedRef<HTMLElement>) {
  const style = variant || styles[`${size}-${weight}`]
  const cls = [
    'txt',
    style ? `type-${style}` : `txt-${size}`,
    !style && weight && `txt-w-${weight}`,
    `txt-${tone}`,
    mono && 'txt-mono',
    tabular && 'txt-tabular',
    truncate && 'txt-trunc',
    className,
  ].filter(Boolean).join(' ')
  return <Tag ref={ref} className={cls} {...rest}>{children}</Tag>
})
