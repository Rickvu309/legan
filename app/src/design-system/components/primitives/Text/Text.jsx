import { forwardRef } from 'react'
import '../../../foundations/typography.css'
import './Text.css'

// Existing uses of the scale and named variants resolve to the same CSS.
const styles = {
  '2xl-semibold': 'title',
  'lg-normal': 'reading',
  'lg-semibold': 'section',
  'xs-normal': 'caption',
}

export const Text = forwardRef(function Text({
  as: Tag = 'span', variant, size = 'sm', weight, tone = 'body', mono = false, tabular = false, truncate = false, className = '', children, ...rest
}, ref) {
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
