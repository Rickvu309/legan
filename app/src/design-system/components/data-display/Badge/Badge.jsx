import './Badge.css'

export function Badge({ children, tone, dot = false, size = 'md', className = '', ...rest }) {
  if (dot) return <span className={`badge-dot tone-${tone ?? 'accent'} ${className}`} role={rest['aria-label'] ? 'status' : undefined} {...rest} />
  return <span className={`badge ${size} tone-${tone ?? 'neutral'} ${className}`} {...rest}>{children}</span>
}

