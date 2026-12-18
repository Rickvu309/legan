import './ButtonGroup.css'

export function ButtonGroup({ children, size = 'md', attached = true, ariaLabel, 'aria-label': ariaLabelAttr, className = '' }) {
  return (
    <div role="group" aria-label={ariaLabel ?? ariaLabelAttr} className={`btngrp ${size}${attached ? ' is-attached' : ''}${className ? ' ' + className : ''}`}>
      {children}
    </div>
  )
}
