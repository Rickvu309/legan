import type { ReactNode } from 'react'
import './ButtonGroup.css'

export type ButtonGroupSize = 'sm' | 'md' | 'lg'

export interface ButtonGroupProps {
  children?: ReactNode
  size?: ButtonGroupSize
  attached?: boolean
  ariaLabel?: string
  'aria-label'?: string
  className?: string
}

export function ButtonGroup({ children, size = 'md', attached = true, ariaLabel, 'aria-label': ariaLabelAttr, className = '' }: ButtonGroupProps) {
  return (
    <div role="group" aria-label={ariaLabel ?? ariaLabelAttr} className={`btngrp ${size}${attached ? ' is-attached' : ''}${className ? ' ' + className : ''}`}>
      {children}
    </div>
  )
}
