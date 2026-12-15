// Callout: Linear's document callout block. A 6px box with a faint tint and a hairline in the tone's color, an icon on the first line.
import { Icon } from '../../../icons/Icon.jsx'
import './Callout.css'

const TONE_ICONS = { neutral: 'details', accent: 'sparkle', review: 'checkCircle', pending: 'clock', error: 'close' }

// icon: an icon name; leave it out for the tone's default, or pass null for none.
export function Callout({ tone = 'neutral', icon, title, children, className = '', ...rest }) {
  const name = icon === undefined ? TONE_ICONS[tone] : icon
  return (
    <div className={`callout tone-${tone}${name ? '' : ' no-icon'} ${className}`} role="note" {...rest}>
      {name && <span className="callout-icon"><Icon name={name} /></span>}
      <div className="callout-body">
        {title && <div className="callout-title">{title}</div>}
        {children && <div className="callout-text">{children}</div>}
      </div>
    </div>
  )
}
