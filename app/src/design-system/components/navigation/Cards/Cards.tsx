import type { HTMLAttributes, ReactNode } from 'react'
import { Icon } from '../../../icons/Icon.tsx'
import './Cards.css'

export interface CardsProps extends HTMLAttributes<HTMLDivElement> {
  children?: ReactNode
  className?: string
}

export interface CardProps extends Omit<HTMLAttributes<HTMLAnchorElement>, 'title'> {
  title: ReactNode
  href: string
  icon?: string
  children?: ReactNode
  className?: string
}

export function Cards({ children, className = '', ...rest }: CardsProps) {
  return <div className={`cards ${className}`} {...rest}>{children}</div>
}

export function Card({ title, href, icon, children, className = '', ...rest }: CardProps) {
  return (
    <a className={`cards-item${icon ? '' : ' no-icon'} ${className}`} href={href} {...rest}>
      {icon && <span className="cards-icon"><Icon name={icon} /></span>}
      <span className="cards-title">{title}</span>
      {children && <span className="cards-text">{children}</span>}
    </a>
  )
}
