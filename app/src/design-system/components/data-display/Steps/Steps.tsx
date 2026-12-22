import type { HTMLAttributes, ReactNode } from 'react'
import './Steps.css'

export interface StepsProps extends HTMLAttributes<HTMLOListElement> {
  children?: ReactNode
  className?: string
}

export interface StepProps extends Omit<HTMLAttributes<HTMLLIElement>, 'title'> {
  title: ReactNode
  level?: 2 | 3 | 4
  children?: ReactNode
  className?: string
}

export function Steps({ children, className = '', ...rest }: StepsProps) {
  return <ol className={`steps ${className}`} role="list" {...rest}>{children}</ol>
}

export function Step({ title, level = 3, children, className = '', ...rest }: StepProps) {
  const Heading = `h${level}` as const
  return (
    <li className={`step ${className}`} {...rest}>
      <span className="step-marker" aria-hidden="true" />
      <Heading className="step-title">{title}</Heading>
      {children && <div className="step-body">{children}</div>}
    </li>
  )
}
