import './Toggle.css'

export function Toggle({ checked, onChange, label, size = 'md', className = '', ...props }) {
  return (
    <button type="button" role="switch" aria-checked={!!checked} aria-label={label}
      className={`toggle ${size} ${className}`} {...props} onClick={() => onChange?.(!checked)} />
  )
}
