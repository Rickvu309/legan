import './ButtonGroup.css'

export function ButtonGroup({ children, size = 'md', attached = true, ariaLabel, className = '' }) {
  return (
    <div role="group" aria-label={ariaLabel} className={`btngrp ${size}${attached ? ' is-attached' : ''}${className ? ' ' + className : ''}`}>
      {children}
    </div>
  )
}
