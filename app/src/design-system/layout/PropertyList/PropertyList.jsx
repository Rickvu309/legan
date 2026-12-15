import { Icon } from '../../icons/Icon.jsx'
import './PropertyList.css'

// The issue inspector column: stacked PropertySections of PropertyRows.
export function PropertyList({ children, className = '', style }) {
  return <div className={'proplist ' + className} style={style}>{children}</div>
}

// A muted heading ("Properties", "Labels", "Project") with an optional action on the right, then its rows.
export function PropertySection({ title, action, children, className = '' }) {
  return (
    <section className={'proplist-section ' + className} aria-label={title}>
      {(title || action) && (
        <header className="proplist-head">
          <span className="proplist-title">{title}</span>
          <span className="spacer" />
          {action}
        </header>
      )}
      <div className="proplist-rows">{children}</div>
    </section>
  )
}

// One property: leading icon (an icon name or a node), the value or a muted placeholder, optional trailing node or chevron.
// With onClick it is a button whose accessible name starts with `label` ("Priority: Set priority").
export function PropertyRow({ icon, label, children, placeholder, trailing, chevron = false, onClick, disabled, className = '', ...rest }) {
  const empty = children == null || children === false || children === ''
  const lead = typeof icon === 'string' ? <Icon name={icon} /> : icon
  const body = (
    <>
      {lead && <span className="proplist-icon">{lead}</span>}
      {label && <span className="proplist-sr">{label}: </span>}
      <span className={'proplist-value' + (empty ? ' placeholder' : '')}>{empty ? placeholder : children}</span>
      {trailing && <span className="proplist-trailing">{trailing}</span>}
      {chevron && <Icon name="caretDown" className="proplist-chevron" />}
    </>
  )
  const cls = 'proplist-row ' + className
  return onClick
    ? <button type="button" className={cls + ' interactive'} onClick={onClick} disabled={disabled} {...rest}>{body}</button>
    : <div className={cls} {...rest}>{body}</div>
}
