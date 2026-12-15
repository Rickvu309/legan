import './ButtonGroup.css'

/* ---------- ButtonGroup: Linear's joined buttons, one pill split by hairline dividers ---------- */

// children: Button or IconButton elements. attached (default) joins them into one pill; false spaces them 4px apart.
// size sets every child's height: sm 24, md 28, lg 32.
export function ButtonGroup({ children, size = 'md', attached = true, ariaLabel, className = '' }) {
  return (
    <div role="group" aria-label={ariaLabel} className={`btngrp ${size}${attached ? ' is-attached' : ''}${className ? ' ' + className : ''}`}>
      {children}
    </div>
  )
}
