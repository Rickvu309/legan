import { forwardRef } from 'react'
import { Icon } from '../../../icons/Icon.jsx'
import { Tooltip } from '../../../overlays/Tooltip/Tooltip.jsx'
import './IconButton.css'

export const IconButton = forwardRef(function IconButton({ icon, label, keys, kind = 'ghost', variant, size = 'md', tone, pressed, tooltip, align, side, className = '', children, ...rest }, ref) {
  const b = (
    <button type="button" ref={ref} className={`icon-btn ${variant ?? kind} ${size} ${tone === 'inherit' ? 'inherit ' : ''}${className}`} aria-label={label} aria-pressed={pressed} {...rest}>
      {icon && <Icon name={icon} />}{children}
    </button>
  )
  return label ? <Tooltip label={tooltip ?? label} keys={keys} align={align} side={side}>{b}</Tooltip> : b
})
