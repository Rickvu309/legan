import { forwardRef } from 'react'
import { Icon } from '../../../icons/Icon.jsx'
import './Button.css'

export const Button = forwardRef(function Button({ kind = 'secondary', size = 'md', icon, kbd, children, className = '', ...rest }, ref) {
  return (
    <button ref={ref} className={`btn ${kind} ${size} ${className}`} {...rest}>
      {icon && <Icon name={icon} />}{children}
      {kbd && <span className={'kbd' + (kind === 'primary' ? ' on-accent' : '')}>{kbd}</span>}
    </button>
  )
})
