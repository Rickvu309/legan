import { useLayoutEffect, type RefObject } from 'react'

function nearestWithBox(el: Element) {
  let place = el.parentElement
  while (place && !place.querySelector('textarea')) place = place.parentElement
  return place
}

export function keepFocus(gone: HTMLElement) {
  const thread = gone.closest<HTMLElement>('.ses-thread')
  const place = thread ? gone.closest('.as-sess, .ap, .ses-card, .ses-threaded') : nearestWithBox(gone)
  const pressed = document.activeElement
  const opensKeyboard = !pressed?.matches(':focus-visible') && matchMedia('(pointer: coarse)').matches
  requestAnimationFrame(() => {
    if (document.activeElement !== document.body) return
    const box = place?.querySelector<HTMLElement>(thread ? 'textarea:not(:disabled)' : 'textarea')
    if (box && !opensKeyboard && !box.matches(':disabled')) return box.focus({ preventScroll: true })
    const rest = thread ?? place
    if (!(rest instanceof HTMLElement)) return
    rest.tabIndex = -1
    rest.focus({ preventScroll: true })
  })
}

export function useKeepFocus(ref: RefObject<HTMLElement | null>) {
  useLayoutEffect(() => {
    const el = ref.current
    return () => { if (el?.contains(document.activeElement)) keepFocus(el) }
  }, [ref])
}
