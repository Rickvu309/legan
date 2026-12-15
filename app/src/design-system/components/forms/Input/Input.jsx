import { forwardRef } from 'react'
import './Input.css'

// Controlled/uncontrolled single-line text input atom with forwardRef and accessible invalid state.
// size: 'sm' | 'md' | 'lg', pill: boolean, invalid: boolean
export const Input = forwardRef(function Input({
  size = 'md', pill = false, invalid = false, className = '', ...rest
}, ref) {
  const cls = [
    'input',
    size === 'sm' && 'sm',
    size === 'lg' && 'lg',
    pill && 'pill',
    invalid && 'error',
    className,
  ].filter(Boolean).join(' ')
  return <input ref={ref} className={cls} aria-invalid={invalid || undefined} {...rest} />
})

export const Textarea = forwardRef(function Textarea({
  invalid = false, bordered = false, className = '', ...rest
}, ref) {
  const cls = [
    'textarea',
    bordered && 'bordered',
    invalid && 'error',
    className,
  ].filter(Boolean).join(' ')
  return <textarea ref={ref} className={cls} aria-invalid={invalid || undefined} {...rest} />
})
