import type { KeyboardEvent } from 'react'

export const firstStop = (list: HTMLElement | null) => (list?.querySelector('a') ?? list)?.focus({ preventScroll: true })

export function stepThrough(event: KeyboardEvent<HTMLElement>) {
  const step = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0
  if (!step) return
  event.preventDefault()
  const links = [...event.currentTarget.querySelectorAll('a')]
  links[Math.min(links.length - 1, Math.max(0, links.indexOf(event.target as HTMLAnchorElement) + step))]?.focus()
}
