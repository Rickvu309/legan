import { forwardRef } from 'react'
import { Icon } from '../../../icons/Icon.jsx'
import { Tooltip } from '../../../overlays/Tooltip/Tooltip.jsx'
import './IconButton.css'

// A round icon-only control that always has a tooltip. kind: ghost (default), secondary (white, for toolbars) or tinted (on a panel).
// size: sm 24, md 28 (default), lg 32.
export const IconButton = forwardRef(function IconButton({ icon, label, keys, kind = 'ghost', size = 'md', pressed, tooltip, align, side, className = '', children, ...rest }, ref) {
  const b = (
    <button type="button" ref={ref} className={`icon-btn ${kind} ${size} ${className}`} aria-label={label} aria-pressed={pressed} {...rest}>
      {icon && <Icon name={icon} />}{children}
    </button>
  )
  return label ? <Tooltip label={tooltip ?? label} keys={keys} align={align} side={side}>{b}</Tooltip> : b
})
