import { useCallback, useRef, useState } from 'react'

export function useCut() {
  const [cut, setCut] = useState(false)
  const watch = useRef(null)
  const ref = useCallback(el => {
    watch.current?.disconnect()
    watch.current = null
    if (!el) { setCut(false); return }
    const measure = () => setCut(el.scrollWidth > el.clientWidth)
    measure()
    watch.current = new ResizeObserver(measure)
    watch.current.observe(el)
  }, [])
  return [ref, cut]
}
