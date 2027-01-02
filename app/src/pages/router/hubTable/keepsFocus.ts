import { useLayoutEffect, useRef } from 'react'

export function useKeepsFocus<T extends HTMLElement>(first: string | null = 'button') {
  const place = useRef<T>(null)
  const had = useRef(false)
  useLayoutEffect(() => {
    if (!had.current || !place.current || document.activeElement !== document.body) return
    const next = (first && place.current.querySelector<HTMLElement>(first)) || place.current
    next.focus({ preventScroll: true })
  })
  return { ref: place, tabIndex: -1, onFocus: () => { had.current = true }, onBlur: () => { had.current = false } }
}
