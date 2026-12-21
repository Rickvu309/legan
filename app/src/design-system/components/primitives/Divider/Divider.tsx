import { forwardRef, type ForwardedRef, type HTMLAttributes, type ReactNode } from 'react'
import './Divider.css'

export interface DividerProps extends HTMLAttributes<HTMLDivElement> {
  orientation?: 'horizontal' | 'vertical'
  tone?: 'separator' | 'rule'
  label?: ReactNode
}

export const Divider = forwardRef<HTMLDivElement, DividerProps>(function Divider({
  orientation = 'horizontal', tone = 'separator', label, className = '', ...rest
}: DividerProps, ref: ForwardedRef<HTMLDivElement>) {
  if (label && orientation === 'horizontal') {
    return (
      <div ref={ref} role="separator" className={`div-labeled div-${tone} ${className}`} {...rest}>
        <span>{label}</span>
      </div>
    )
  }
  return (
    <div
      ref={ref}
      role="separator"
      aria-orientation={orientation}
      className={`div div-${orientation} div-${tone} ${className}`}
      {...rest}
    />
  )
})
