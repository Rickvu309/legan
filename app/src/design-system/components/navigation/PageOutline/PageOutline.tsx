import { useEffect, useId, useState, type HTMLAttributes } from 'react'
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

const BAND = '0px 0px -66% 0px'

function useActiveSection(ids: string[], initial: string | undefined) {
  const [active, setActive] = useState(initial)
  const key = ids.join(' ')
  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined') return
    const targets = key.split(' ').map(id => document.getElementById(id)).filter((el): el is HTMLElement => el !== null)
    if (!targets.length) return
    const place = new Map<string, 'above' | 'in' | 'below'>()
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        const top = entry.rootBounds?.top ?? 0
        place.set(entry.target.id, entry.isIntersecting ? 'in' : entry.boundingClientRect.top < top ? 'above' : 'below')
      }
      const inBand = targets.find(el => place.get(el.id) === 'in')
      const passed = targets.filter(el => place.get(el.id) === 'above').at(-1)
      const next = inBand ?? passed
      if (next) setActive(next.id)
    }, { rootMargin: BAND })
    for (const el of targets) observer.observe(el)
    return () => observer.disconnect()
  }, [key])
  return [active, setActive] as const
}

export function PageOutline({ items, label = 'On this page', active: initial, className = '', ...rest }: PageOutlineProps) {
  const labelId = useId()
  const shown = items.filter(item => item.depth === 2 || item.depth === 3)
  const [active, setActive] = useActiveSection(shown.map(item => item.id), initial)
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
