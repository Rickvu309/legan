import { forwardRef } from 'react'
import './Divider.css'

// Hairline rule atom: horizontal or vertical separator with optional centered label.
export const Divider = forwardRef(function Divider({
  orientation = 'horizontal', tone = 'separator', label, className = '', ...rest
}, ref) {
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
