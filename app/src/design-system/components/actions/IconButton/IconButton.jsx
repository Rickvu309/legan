import { forwardRef } from 'react'
import { Icon } from '../../../icons/Icon.jsx'
import { Tooltip } from '../../../overlays/Tooltip/Tooltip.jsx'
import './IconButton.css'

export const IconButton = forwardRef(function IconButton({ icon, label, keys, kind = 'ghost', variant, size = 'md', tone, pressed, count = 0, countLabel = 'active', tooltip, align, side, className = '', children, ...rest }, ref) {
  const name = label && count > 0 ? `${label}, ${count} ${countLabel}` : label
  const b = (
    <button type="button" ref={ref} className={`icon-btn ${variant ?? kind} ${size} ${tone === 'inherit' ? 'inherit ' : ''}${count > 0 ? 'has-count ' : ''}${className}`} aria-label={name} aria-pressed={pressed} {...rest}>
      {icon && <Icon name={icon} />}{children}
      {count > 0 && <span className="icon-btn-count" aria-hidden="true">{count > 99 ? '99+' : count}</span>}
    </button>
  )
  return label ? <Tooltip label={tooltip ?? label} keys={keys} align={align} side={side}>{b}</Tooltip> : b
})
