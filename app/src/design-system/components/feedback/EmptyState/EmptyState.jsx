import { Icon } from '../../../icons/Icon.jsx'
import './EmptyState.css'

// One empty state for the whole app, Linear style: an icon tile, a title, one line, then actions.
// The block is as wide as its content and sits in the middle; `after` holds extra content below the actions (like recent searches).
export function EmptyState({ icon, title, text, children, after }) {
  return (
    <div className="empty">
      <div className="empty-col">
        {icon && <span className="empty-tile"><Icon name={icon} size={26} /></span>}
        {title && <h2>{title}</h2>}
        {text && <p>{text}</p>}
        {children && <div className="empty-acts">{children}</div>}
        {after && <div className="empty-after">{after}</div>}
      </div>
    </div>
  )
}
