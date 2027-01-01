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
  const overlay = pressed?.closest('[role="dialog"], [role="alertdialog"], [role="menu"]')
  const restore = () => {
    if (document.activeElement !== document.body) return
    const box = place?.querySelector<HTMLElement>(thread ? 'textarea:not(:disabled)' : 'textarea')
    if (box && !opensKeyboard && !box.matches(':disabled')) return box.focus({ preventScroll: true })
    const rest = thread ?? place
    if (!(rest instanceof HTMLElement)) return
    rest.tabIndex = -1
    rest.focus({ preventScroll: true })
  }
  if (!overlay) {
    requestAnimationFrame(restore)
    return
  }
  const moved = () => {
    if (document.activeElement !== gone) stop()
  }
  const stop = () => {
    observer.disconnect()
    document.removeEventListener('focusin', moved)
  }
  const observer = new MutationObserver(() => {
    if (overlay.isConnected) return
    stop()
    requestAnimationFrame(restore)
  })
  observer.observe(document.body, { childList: true, subtree: true })
  document.addEventListener('focusin', moved)
}

export function useKeepFocus(ref: RefObject<HTMLElement | null>) {
  useLayoutEffect(() => {
    const el = ref.current
    return () => { if (el?.contains(document.activeElement)) keepFocus(el) }
  }, [ref])
}
