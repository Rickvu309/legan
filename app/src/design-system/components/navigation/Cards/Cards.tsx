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
  external?: boolean
  children?: ReactNode
  className?: string
}

export function Cards({ children, className = '', ...rest }: CardsProps) {
  return <div className={`cards ${className}`} {...rest}>{children}</div>
}

export function Card({ title, href, icon, external = false, children, className = '', ...rest }: CardProps) {
  return (
    <a className={`cards-item${icon ? '' : ' no-icon'}${external ? ' is-external' : ''} ${className}`} href={href} {...(external && { target: '_blank', rel: 'noreferrer' })} {...rest}>
      {icon && <span className="cards-icon"><Icon name={icon} /></span>}
      <span className="cards-title">
        <span>{title}</span>
        <Icon name={external ? 'openOut' : 'arrowRight'} className="cards-arrow" />
        {external && <span className="sr-only"> (opens in a new tab)</span>}
      </span>
      {children && <span className="cards-text">{children}</span>}
    </a>
  )
}
