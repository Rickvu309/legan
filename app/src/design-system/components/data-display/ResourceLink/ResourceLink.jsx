import { Icon } from '../../../icons/Icon.jsx'
import './ResourceLink.css'

/* ---------- ResourceLink: Linear's linked resource pill (a pull request, a Figma frame, a Slack thread, a doc) ---------- */

const TONE_LABEL = { neutral: '', accent: 'Open', review: 'In review', pending: 'Pending', error: 'Failed' }

// icon: an icon name or a node (a brand mark). tone colors the status dot. href opens in a new tab; onClick makes it a button.
// onRemove adds a remove button beside the link, shown on hover.
export function ResourceLink({ title, subtitle, icon = 'link', tone = 'neutral', href, onClick, onRemove, className = '' }) {
  const body = (
    <>
      <span className="reslink-icon">{typeof icon === 'string' ? <Icon name={icon} /> : icon}</span>
      <span className="reslink-title">{title}</span>
      {subtitle && <span className="reslink-sub">{subtitle}</span>}
      {tone !== 'neutral' && <span className={`reslink-dot is-${tone}`} role="img" aria-label={TONE_LABEL[tone] || tone} />}
    </>
  )
  const name = [title, subtitle, TONE_LABEL[tone]].filter(Boolean).join(', ')
  return (
    <span className={`reslink${onRemove ? ' has-remove' : ''}${className ? ' ' + className : ''}`}>
      {href
        ? <a className="reslink-main" href={href} target="_blank" rel="noreferrer" onClick={onClick} aria-label={name}>{body}</a>
        : onClick
          ? <button type="button" className="reslink-main" onClick={onClick} aria-label={name}>{body}</button>
          : <span className="reslink-main">{body}</span>}
      {onRemove && (
        <button type="button" className="reslink-remove" onClick={onRemove} aria-label={`Remove ${title}`}>
          <Icon name="close" size={10} />
        </button>
      )}
    </span>
  )
}
