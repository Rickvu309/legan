import './SettingsList.css'

// Linear's settings layout: <SettingsSection title> → <SettingsCard> → <SettingsRow label description control />.
export function SettingsSection({ title, description, children, className = '' }) {
  return (
    <section className={'setlist-section ' + className} aria-label={typeof title === 'string' ? title : undefined}>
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

export function SettingsCard({ children, className = '' }) {
  return <div className={'setlist-card ' + className}>{children}</div>
}

// control: the part on the right (input, select, toggle, button) or a plain value string.
// locked: true or a reason ('Available on Enterprise'); the row is greyed and the control replaced by the reason.
export function SettingsRow({ label, description, control, children, locked, disabled = false, danger = false, htmlFor, className = '' }) {
  const off = disabled || !!locked
  const right = locked
    ? <span className="setlist-locked">{locked === true ? 'Available on Enterprise' : locked}</span>
    : (control ?? children)
  const Label = htmlFor ? 'label' : 'span'
  return (
    <div className={`setlist-row${off ? ' is-disabled' : ''}${danger ? ' is-danger' : ''} ${className}`} aria-disabled={off || undefined}>
      <div className="setlist-text">
        <Label className="setlist-label" htmlFor={htmlFor}>{label}</Label>
        {description && <span className="setlist-note">{description}</span>}
      </div>
      {right != null && (
        <div className="setlist-control">
          {typeof right === 'string' ? <span className="setlist-value">{right}</span> : right}
        </div>
      )}
    </div>
  )
}
