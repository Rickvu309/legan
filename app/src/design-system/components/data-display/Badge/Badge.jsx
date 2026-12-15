import './Badge.css'

// Compact indicators from Linear: a count after a tab ("Created 2"), an unread dot on a rail icon, and tier pills (Beta, New).
// dot renders only the 6px dot, in the Accent unless a tone is given; name it with aria-label or place it beside text that names it.
export function Badge({ children, tone, dot = false, size = 'md', className = '', ...rest }) {
  if (dot) return <span className={`badge-dot tone-${tone ?? 'accent'} ${className}`} role={rest['aria-label'] ? 'status' : undefined} {...rest} />
  return <span className={`badge ${size} tone-${tone ?? 'neutral'} ${className}`} {...rest}>{children}</span>
}
