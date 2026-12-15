import { forwardRef } from 'react'
import './Stack.css'

// Flex layout atoms strictly on the 4px spacing token scale (0, 1, 2, 3, 4, 5, 6, 8, 10, 12).
const SPACE_TOKEN = {
  0: 'var(--space-0)', 1: 'var(--space-1)', 2: 'var(--space-2)', 3: 'var(--space-3)',
  4: 'var(--space-4)', 5: 'var(--space-5)', 6: 'var(--space-6)', 8: 'var(--space-8)',
  10: 'var(--space-10)', 12: 'var(--space-12)',
}
const spaceOf = v => SPACE_TOKEN[v] ?? SPACE_TOKEN[2]

export const Stack = forwardRef(function Stack({
  as: Tag = 'div', gap = 2, align = 'stretch', justify = 'start', padding, fullWidth = false, className = '', style, children, ...rest
}, ref) {
  const s = {
    gap: spaceOf(gap),
    alignItems: align,
    justifyContent: justify === 'between' ? 'space-between' : justify === 'end' ? 'flex-end' : justify === 'center' ? 'center' : 'flex-start',
    ...(padding !== undefined ? { padding: spaceOf(padding) } : null),
    ...style,
  }
  return <Tag ref={ref} className={'stk' + (fullWidth ? ' stk-full' : '') + (className ? ' ' + className : '')} style={s} {...rest}>{children}</Tag>
})

export const Inline = forwardRef(function Inline({
  as: Tag = 'div', gap = 2, align = 'center', justify = 'start', wrap = false, padding, fullWidth = false, className = '', style, children, ...rest
}, ref) {
  const s = {
    gap: spaceOf(gap),
    alignItems: align,
    justifyContent: justify === 'between' ? 'space-between' : justify === 'end' ? 'flex-end' : justify === 'center' ? 'center' : 'flex-start',
    ...(padding !== undefined ? { padding: spaceOf(padding) } : null),
    ...style,
  }
  return <Tag ref={ref} className={'inl' + (wrap ? ' inl-wrap' : '') + (fullWidth ? ' stk-full' : '') + (className ? ' ' + className : '')} style={s} {...rest}>{children}</Tag>
})
