import { useDesignSystem } from '../../provider/DesignSystemProvider.jsx'
import { Icon } from '../../icons/Icon.jsx'
import './SettingsList.css'

export function SettingsPage({ title, description, icon, actions, above, wide = false, children, className = '', ...props }) {
  const head = title != null || description != null || icon != null || actions != null
  return (
    <div className={['setlist-page', wide && 'is-wide', className].filter(Boolean).join(' ')} {...props}>
      {above}
      {head && (
        <header className={'setlist-page-head' + (description != null && !wide ? ' has-desc' : '') + (icon != null ? ' has-icon' : '')}>
          {icon != null && <span className="setlist-page-icon">{icon}</span>}
          <div className="setlist-page-text">
            {title != null && <h1 className="setlist-page-title">{title}</h1>}
            {description != null && <div className="setlist-page-desc">{description}</div>}
          </div>
          {actions != null && <div className="setlist-page-actions">{actions}</div>}
        </header>
      )}
      {children}
    </div>
  )
}

export function SettingsSection({ title, description, actions, size = 'md', children, className = '', ...props }) {
  return (
    <section className={['setlist-section', size === 'sm' && 'is-sm', className].filter(Boolean).join(' ')} aria-label={typeof title === 'string' ? title : undefined} {...props}>
      {(title || description || actions) && (
        <div className="setlist-head">
          <div className="setlist-head-text">
            {title && <h2 className="setlist-title">{title}</h2>}
            {description && <p className="setlist-desc">{description}</p>}
          </div>
          {actions && <div className="setlist-head-actions">{actions}</div>}
        </div>
      )}
      {children}
    </section>
  )
}

export function SettingsCard({ children, flush = false, className = '', ...props }) {
  return <div className={`setlist-card${flush ? ' is-flush' : ''} ${className}`} {...props}>{children}</div>
}

export function SettingsRow({
  label, description, control, children, icon, locked, disabled = false, danger = false, compact = false,
  htmlFor, href: hrefProp, to, onClick, className = '', ...props
}) {
  const { routeHref } = useDesignSystem()
  const href = hrefProp ?? (to != null ? routeHref(to) : undefined)
  const off = disabled || !!locked
  const Tag = href ? 'a' : onClick ? 'button' : 'div'
  const Label = htmlFor && Tag === 'div' ? 'label' : 'span'
  const right = locked
    ? <span className="setlist-locked">{locked === true ? 'Available on Enterprise' : locked}</span>
    : (control ?? children)
  const classes = ['setlist-row', off && 'is-disabled', danger && 'is-danger', compact && 'is-compact', className]
  return (
    <Tag {...props} className={classes.filter(Boolean).join(' ')} aria-disabled={off || undefined}
      type={Tag === 'button' ? 'button' : undefined} disabled={Tag === 'button' && off || undefined}
      href={off ? undefined : href} onClick={off ? undefined : onClick}>
      {icon != null && <span className="setlist-icon" aria-hidden="true">{typeof icon === 'string' ? <Icon name={icon} /> : icon}</span>}
      <span className="setlist-text">
        <Label className="setlist-label" htmlFor={Label === 'label' ? htmlFor : undefined}>{label}</Label>
        {description && <span className="setlist-note">{description}</span>}
      </span>
      {right != null && (
        <span className="setlist-control" inert={off && !locked || undefined}>
          {typeof right === 'string' ? <span className="setlist-value">{right}</span> : right}
        </span>
      )}
    </Tag>
  )
}
