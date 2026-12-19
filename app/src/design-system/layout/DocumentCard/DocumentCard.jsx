import { useDesignSystem } from '../../provider/DesignSystemProvider.jsx'
import { Icon } from '../../icons/Icon.jsx'
import './DocumentCard.css'

export function DocumentCard({ title, subtitle, icon = 'file', iconNode, badge, preview, lines, href: hrefProp, to, onClick, selected, className = '', ...rest }) {
  const { routeHref } = useDesignSystem()
  const href = hrefProp ?? (to != null ? routeHref(to) : undefined)
  const Tag = href ? 'a' : onClick ? 'button' : 'div'
  const b = typeof badge === 'string' ? (badge ? { label: badge } : null) : badge
  const cls = ['doccard', (href || onClick) && 'is-link', selected && 'is-selected', className].filter(Boolean).join(' ')
  return (
    <Tag className={cls} href={href} onClick={onClick} type={Tag === 'button' ? 'button' : undefined}
      aria-pressed={Tag === 'button' ? selected : undefined} {...rest}>
      <span className="doccard-icon">{iconNode ?? <Icon name={icon} />}</span>
      <span className="doccard-title">{title}</span>
      {subtitle && <span className="doccard-sub">{subtitle}</span>}
      {preview && <span className={'doccard-preview ' + (lines ? 'is-clamped' : 'text-fade-block')} style={lines ? { '--doccard-lines': lines } : undefined}>{preview}</span>}
      {b && (
        <span className="doccard-badge">
          {b.iconNode ?? (b.icon && <Icon name={b.icon} size={11} />)}{b.label}
        </span>
      )}
    </Tag>
  )
}

export function DocumentCardGrid({ children, plain = false, label = 'Pinned documents', className = '' }) {
  return <div role="group" aria-label={label} className={`doccard-grid${plain ? ' is-plain' : ''} ${className}`}>{children}</div>
}
