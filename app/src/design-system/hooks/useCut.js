import { useCallback, useRef, useState } from 'react'

export function useCut() {
  const [cut, setCut] = useState(false)
  const stop = useRef(null)
  const ref = useCallback(el => {
    stop.current?.()
    stop.current = null
    if (!el) { setCut(false); return }
    const measure = () => setCut(el.scrollWidth - el.clientWidth > 1)
    measure()
    const resize = new ResizeObserver(measure)
    resize.observe(el)
    const mutation = new MutationObserver(measure)
    mutation.observe(el, { characterData: true, childList: true, subtree: true })
    const fonts = document.fonts
    let live = true
    fonts?.ready.then(() => { if (live) measure() })
    fonts?.addEventListener?.('loadingdone', measure)
    stop.current = () => {
      live = false
      resize.disconnect()
      mutation.disconnect()
      fonts?.removeEventListener?.('loadingdone', measure)
    }
  }, [])
  return [ref, cut]
}
