// Banner: an inline notice with an optional action and dismiss, or (compact) the centered footer bar Linear shows under a board,
// like "1 issue hidden by display options · Show options".
import { Icon } from '../../../icons/Icon.jsx'
import { IconButton } from '../../actions/IconButton/IconButton.jsx'
import './Banner.css'

const TONE_ICONS = { neutral: 'details', accent: 'sparkle', pending: 'clock', error: 'close', review: 'checkCircle' }

// icon: an icon name; leave it out for the tone's default, or pass null for none. Compact bars show no icon unless one is given.
export function Banner({ tone = 'neutral', icon, children, actionLabel, onAction, onDismiss, dismissLabel = 'Dismiss', compact = false, className = '', ...rest }) {
  const name = icon === undefined ? (compact ? null : TONE_ICONS[tone]) : icon
  const urgent = tone === 'error' || tone === 'pending'
  return (
    <div className={`banner tone-${tone}${compact ? ' compact' : ''} ${className}`} role={urgent ? 'alert' : 'status'} {...rest}>
      {name && <span className="banner-icon"><Icon name={name} /></span>}
      <span className="banner-text">{children}</span>
      {actionLabel && <button type="button" className="banner-action" onClick={onAction}>{actionLabel}</button>}
      {onDismiss && <IconButton className="banner-dismiss" icon="close" label={dismissLabel} size="sm" onClick={onDismiss} />}
    </div>
  )
}
