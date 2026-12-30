import { useLayoutEffect, useRef } from 'react'

export function useKeepsFocus<T extends HTMLElement>() {
  const place = useRef<T>(null)
  const had = useRef(false)
  useLayoutEffect(() => {
    if (!had.current || !place.current || document.activeElement !== document.body) return
    const next = place.current.querySelector<HTMLElement>('button') ?? place.current
    next.focus({ preventScroll: true })
  })
  return { ref: place, tabIndex: -1, onFocus: () => { had.current = true }, onBlur: () => { had.current = false } }
}
