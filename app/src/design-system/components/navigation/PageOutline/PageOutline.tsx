import { useEffect, useId, useState, type HTMLAttributes } from 'react'
import { watchSections } from './outline/watchSections.ts'
import './PageOutline.css'

export interface PageOutlineItem {
  id: string
  text: string
  depth: number
}

export interface PageOutlineProps extends HTMLAttributes<HTMLElement> {
  items: PageOutlineItem[]
  label?: string
  active?: string
  className?: string
}

export function PageOutline({ items, label = 'On this page', active: initial, className = '', ...rest }: PageOutlineProps) {
  const labelId = useId()
  const shown = items.filter(item => item.depth === 2 || item.depth === 3)
  const [active, setActive] = useState(initial)
  const key = shown.map(item => item.id).join(' ')
  useEffect(() => watchSections(key.split(' '), setActive), [key])
  if (!shown.length) return null
  return (
    <nav className={`outline ${className}`} aria-labelledby={labelId} {...rest}>
      <p className="outline-label" id={labelId}>{label}</p>
      <ul className="outline-list" role="list">
        {shown.map(item => (
          <li key={item.id} className={`outline-item depth-${item.depth}`}>
            <a className={`outline-link${active === item.id ? ' is-active' : ''}`} href={'#' + item.id}
              aria-current={active === item.id ? 'location' : undefined} onClick={() => setActive(item.id)}>{item.text}</a>
          </li>
        ))}
      </ul>
    </nav>
  )
}
