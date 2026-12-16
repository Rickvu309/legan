import { Icon } from '../../../icons/Icon.jsx'
import './Callout.css'

const TONE_ICONS = { neutral: 'info', accent: 'sparkle', review: 'checkCircle', pending: 'clock', error: 'alert' }

export function Callout({ tone = 'neutral', size = 'md', icon, title, children, className = '', ...rest }) {
  const name = icon === undefined ? TONE_ICONS[tone] : icon
  return (
    <div className={`callout tone-${tone}${size === 'sm' ? ' is-sm' : ''}${name ? '' : ' no-icon'} ${className}`} role="note" {...rest}>
      {name && <span className="callout-icon"><Icon name={name} /></span>}
      <div className="callout-body">
        {title && <div className="callout-title">{title}</div>}
        {children && <div className="callout-text">{children}</div>}
      </div>
    </div>
  )
}
