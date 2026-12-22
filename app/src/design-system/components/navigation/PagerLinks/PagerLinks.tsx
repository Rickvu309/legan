import type { HTMLAttributes } from 'react'
import { Icon } from '../../../icons/Icon.tsx'
import './PagerLinks.css'

export interface PagerLink {
  title: string
  href: string
}

export interface PagerLinksProps extends HTMLAttributes<HTMLElement> {
  previous?: PagerLink
  next?: PagerLink
  label?: string
  className?: string
}

export function PagerLinks({ previous, next, label = 'More pages', className = '', ...rest }: PagerLinksProps) {
  if (!previous && !next) return null
  return (
    <nav className={`pager ${className}`} aria-label={label} {...rest}>
      {previous && (
        <a className="pager-link is-previous" href={previous.href} rel="prev">
          <span className="pager-caption"><Icon name="arrowLeft" size={12} />Previous</span>
          <span className="pager-title">{previous.title}</span>
        </a>
      )}
      {next && (
        <a className="pager-link is-next" href={next.href} rel="next">
          <span className="pager-caption">Next<Icon name="arrowRight" size={12} /></span>
          <span className="pager-title">{next.title}</span>
        </a>
      )}
    </nav>
  )
}
