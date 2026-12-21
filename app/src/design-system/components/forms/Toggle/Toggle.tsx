import type { ComponentPropsWithRef } from 'react'
import './Toggle.css'

export type ToggleSize = 'sm' | 'md' | 'lg'

export interface ToggleProps extends Omit<ComponentPropsWithRef<'button'>, 'onChange'> {
  checked?: boolean
  onChange?: (checked: boolean) => void
  label?: string
  size?: ToggleSize
  className?: string
}

export function Toggle({ checked, onChange, label, size = 'md', className = '', ...props }: ToggleProps) {
  return (
    <button type="button" role="switch" aria-checked={!!checked} aria-label={label}
      className={`toggle ${size} ${className}`} {...props} onClick={() => onChange?.(!checked)} />
  )
}

export interface ToggleMarkProps {
  on?: boolean
  size?: ToggleSize
}

export function ToggleMark({ on, size = 'sm' }: ToggleMarkProps) {
  return <span className={`toggle ${size}`} data-on={on || undefined} aria-hidden="true" />
}
