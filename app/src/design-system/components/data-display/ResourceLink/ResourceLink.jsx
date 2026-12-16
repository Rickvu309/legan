import { Icon } from '../../../icons/Icon.jsx'
import './ResourceLink.css'

/* ---------- ResourceLink: Linear's linked resource pill (a pull request, a Figma frame, a Slack thread, a doc) ---------- */

const TONE_LABEL = { neutral: '', accent: 'Open', review: 'In review', pending: 'Pending', error: 'Failed' }

// icon: an icon name or a node (a brand mark). tone colors the status dot. href opens in a new tab; onClick makes it a button.
// onRemove adds a remove button beside the link, shown on hover.
// variant: 'pill' (default) for links on an issue; 'plain' for a borderless 32px row, like a project's Resources grid.
export function ResourceLink({ title, subtitle, icon = 'link', tone = 'neutral', variant = 'pill', href, onClick, onRemove, className = '', ...props }) {
  const body = (
    <>
      <span className="reslink-icon">{typeof icon === 'string' ? <Icon name={icon} /> : icon}</span>
      <span className="reslink-title">{title}</span>
      {subtitle && <span className="reslink-sub">{subtitle}</span>}
      {tone !== 'neutral' && <span className={`reslink-dot is-${tone}`} role="img" aria-label={TONE_LABEL[tone] || tone} />}
    </>
  )
  return (
    <span className={`reslink${variant === 'plain' ? ' is-plain' : ''}${onRemove ? ' has-remove' : ''}${className ? ' ' + className : ''}`}>
      {href
        ? <a className="reslink-main" {...props} href={href} target="_blank" rel="noreferrer" onClick={onClick}>{body}</a>
        : onClick
          ? <button type="button" className="reslink-main" {...props} onClick={onClick}>{body}</button>
          : <span className="reslink-main" {...props}>{body}</span>}
      {onRemove && (
        <button type="button" className="reslink-remove" onClick={onRemove} aria-label={`Remove ${title}`}>
          <Icon name="close" size={10} />
        </button>
      )}
    </span>
  )
}
