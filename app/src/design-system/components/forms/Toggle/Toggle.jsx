import './Toggle.css'

export function Toggle({ checked, onChange, label, size = 'md', className = '', ...props }) {
  return (
    <button type="button" role="switch" aria-checked={!!checked} aria-label={label}
      className={`toggle ${size} ${className}`} {...props} onClick={() => onChange?.(!checked)} />
  )
}

export function ToggleMark({ on, size = 'sm' }) {
  return <span className={`toggle ${size}`} data-on={on || undefined} aria-hidden="true" />
}
