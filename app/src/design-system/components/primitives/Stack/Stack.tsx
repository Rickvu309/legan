import { forwardRef, type ElementType, type FormHTMLAttributes, type ForwardedRef, type HTMLAttributes } from 'react'
import './Stack.css'

export type SpaceStep = 0 | 0.5 | 1 | 1.5 | 2 | 2.5 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12
export type StackAlign = 'start' | 'center' | 'end' | 'stretch' | 'baseline'
export type StackJustify = 'start' | 'end' | 'between' | 'center'

export const SPACING: SpaceStep[] = [0, 0.5, 1, 1.5, 2, 2.5, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]
export const spacingToken = (step: SpaceStep): string => '--space-' + String(step).replace('.', '-')
const spaces = new Map(SPACING.map(step => [String(step), `var(${spacingToken(step)})`]))
const space = (value: SpaceStep) => spaces.get(String(value)) ?? spaces.get('2')
const justifyContent: Record<StackJustify, string> = { start: 'flex-start', end: 'flex-end', between: 'space-between', center: 'center' }

export interface StackProps extends HTMLAttributes<HTMLElement>, Pick<FormHTMLAttributes<HTMLFormElement>, 'noValidate' | 'action' | 'method' | 'autoComplete'> {
  as?: ElementType
  gap?: SpaceStep
  align?: StackAlign
  justify?: StackJustify
  wrap?: boolean
  padding?: SpaceStep
  fullWidth?: boolean
}

export type InlineProps = StackProps

function flow(inline: boolean) {
  return forwardRef<HTMLElement, StackProps>(function Flow({
    as: Tag = 'div', gap = 2, align = inline ? 'center' : 'stretch', justify = 'start',
    wrap = false, padding, fullWidth = false, className, style, ...props
  }: StackProps, ref: ForwardedRef<HTMLElement>) {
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
