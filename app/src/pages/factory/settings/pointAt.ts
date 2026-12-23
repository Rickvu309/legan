const CONTROL = '[role=switch]'

const partsFor = (at: string): string[] => [at, at.split(':')[0]!]

export function pointAt(at: string): void {
  const page = document.querySelector('.fac-computers')
  if (!page) return
  const part = partsFor(at).map(name => page.querySelector<HTMLElement>(`[data-part="${CSS.escape(name)}"]`)).find(Boolean)
  const place = part ?? page.querySelector<HTMLElement>('h1')
  if (!place) return
  const target = place.matches('a, button') ? place : place.querySelector<HTMLElement>(CONTROL) ?? place
  if (target === place && target.tabIndex < 0) {
    target.tabIndex = -1
    if (part) {
      target.setAttribute('role', 'group')
      target.setAttribute('aria-label', place.querySelector('.setlist-text')?.textContent ?? '')
    }
  }
  place.dataset['pointed'] = ''
  target.focus({ preventScroll: true })
  place.scrollIntoView({ block: 'center' })
  target.addEventListener('blur', () => { delete place.dataset['pointed'] }, { once: true })
}
