import './SettingsList.css'

// One settings page: a 640px column with a title, an optional description and SettingsSections below.
// A description draws a rule under the header. Pass icon for an integration or device page, above for
// a breadcrumb, and wide for a page built around a table.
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

export function SettingsSection({ title, description, children, className = '', ...props }) {
  return (
    <section className={'setlist-section ' + className} aria-label={typeof title === 'string' ? title : undefined} {...props}>
      {(title || description) && (
        <div className="setlist-head">
          {title && <h2 className="setlist-title">{title}</h2>}
          {description && <p className="setlist-desc">{description}</p>}
        </div>
      )}
      {children}
    </section>
  )
}

export function SettingsCard({ children, flush = false, className = '', ...props }) {
  return <div className={`setlist-card${flush ? ' is-flush' : ''} ${className}`} {...props}>{children}</div>
}

// Use href or onClick when the whole row is the action. Rows with an interactive control stay static.
export function SettingsRow({
  label, description, control, children, locked, disabled = false, danger = false, compact = false,
  htmlFor, href, onClick, className = '', ...props
}) {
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
