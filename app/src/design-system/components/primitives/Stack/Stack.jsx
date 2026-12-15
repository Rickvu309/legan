import { forwardRef } from 'react'
import './Stack.css'

export const SPACING = [0, 0.5, 1, 1.5, 2, 2.5, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]
export const spacingToken = step => '--space-' + String(step).replace('.', '-')
const spaces = new Map(SPACING.map(step => [String(step), `var(${spacingToken(step)})`]))
const space = value => spaces.get(String(value)) ?? spaces.get('2')
const justifyContent = { start: 'flex-start', end: 'flex-end', between: 'space-between', center: 'center' }

function flow(inline) {
  return forwardRef(function Flow({
    as: Tag = 'div', gap = 2, align = inline ? 'center' : 'stretch', justify = 'start',
    wrap = false, padding, fullWidth = false, className, style, ...props
  }, ref) {
    const classes = [inline ? 'inl' : 'stk', wrap && 'inl-wrap', fullWidth && 'stk-full', className]
    return <Tag {...props} ref={ref} className={classes.filter(Boolean).join(' ')} style={{
      gap: space(gap), alignItems: align, justifyContent: justifyContent[justify],
      padding: padding === undefined ? undefined : space(padding), ...style,
    }} />
  })
}

export const Stack = flow(false)
export const Inline = flow(true)
Stack.displayName = 'Stack'
Inline.displayName = 'Inline'
