const CONTROL = '[role=switch]'

const find = (page: Element, name: string): HTMLElement[] => {
  const kind = name.split(':')[0]!
  const exact = [...page.querySelectorAll<HTMLElement>(`[data-part="${CSS.escape(name)}"]`)]
  return exact.length ? exact : [...page.querySelectorAll<HTMLElement>(`[data-part="${CSS.escape(kind)}"], [data-part^="${CSS.escape(kind)}:"]`)].slice(0, 1)
}

export function pointAt(at: string, within = '.fac-computers'): void {
  const page = document.querySelector(within)
  if (!page) return
  const parts = at.split(' ').flatMap(name => find(page, name))
  const place = parts[0] ?? page.querySelector<HTMLElement>('h1')
  if (!place) return
  const target = place.matches('a, button') ? place : place.querySelector<HTMLElement>(CONTROL) ?? place
  if (target === place && target.tabIndex < 0) {
    target.tabIndex = -1
    if (parts.length) {
      target.setAttribute('role', 'group')
      target.setAttribute('aria-label', place.querySelector('.setlist-text')?.textContent ?? '')
    }
  }
  const rung = parts.length ? parts : [place]
  for (const one of rung) one.dataset['pointed'] = ''
  target.focus({ preventScroll: true })
  place.scrollIntoView({ block: 'center' })
  target.addEventListener('blur', () => { for (const one of rung) delete one.dataset['pointed'] }, { once: true })
}
