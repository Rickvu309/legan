import type { ComponentPropsWithRef, MouseEvent } from 'react'
import './Checkbox.css'

export interface CheckboxProps extends Omit<ComponentPropsWithRef<'button'>, 'onChange'> {
  checked?: boolean
  indeterminate?: boolean
  onChange?: (checked: boolean, event: MouseEvent<HTMLButtonElement>) => void
  label?: string
  className?: string
}

export function Checkbox({ checked, indeterminate = false, onChange, label, className = '', ...props }: CheckboxProps) {
  return (
    <button type="button" role="checkbox" aria-checked={indeterminate ? 'mixed' : !!checked} aria-label={label} className={'checkbox ' + className}
      {...props} onClick={event => { event.stopPropagation(); onChange?.(indeterminate || !checked, event) }}>
      {(checked || indeterminate) && (
        <svg key={indeterminate ? 'partial' : 'checked'} aria-hidden="true" width="10" height="10" viewBox="0 0 10 10">
          <path pathLength="1" d={indeterminate ? 'M2 5h6' : 'M2 5.2l2 2 4-4.4'} fill="none"
            stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      )}
    </button>
  )
}
