import { Icon } from '../../icons/Icon.jsx'
import './DocumentCard.css'

// A pinned document: icon, title, "Updated 2 days ago", an optional preview and a visibility or team badge.
// Renders a link with href, a button with onClick, otherwise a plain card.
// badge: 'Workspace' or { label, icon | iconNode }.
export function DocumentCard({ title, subtitle, icon = 'file', iconNode, badge, preview, href, onClick, selected = false, className = '', ...rest }) {
  const Tag = href ? 'a' : onClick ? 'button' : 'div'
  const b = typeof badge === 'string' ? { label: badge } : badge
  const cls = ['doccard', (href || onClick) && 'is-link', selected && 'is-selected', className].filter(Boolean).join(' ')
  return (
    <Tag className={cls} href={href} onClick={onClick} type={Tag === 'button' ? 'button' : undefined}
      aria-pressed={Tag === 'button' && selected ? true : undefined} {...rest}>
      <span className="doccard-icon">{iconNode ?? <Icon name={icon} />}</span>
      <span className="doccard-title">{title}</span>
      {subtitle && <span className="doccard-sub">{subtitle}</span>}
      {preview && <span className="doccard-preview">{preview}</span>}
      {b && (
        <span className="doccard-badge">
          {b.iconNode ?? (b.icon && <Icon name={b.icon} size={11} />)}{b.label}
        </span>
      )}
    </Tag>
  )
}

// The soft well that pins sit in. plain drops the well for use inside another surface.
export function DocumentCardGrid({ children, plain = false, label = 'Pinned documents', className = '' }) {
  return <div role="group" aria-label={label} className={`doccard-grid${plain ? ' is-plain' : ''} ${className}`}>{children}</div>
}
