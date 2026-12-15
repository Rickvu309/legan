import { useEffect, useRef, useState } from 'react'

// Linear's anti-flicker loading hook (from startup-root):
// waits `delay` ms (default 100ms) before revealing a spinner or skeleton, so fast operations never flash;
// once shown, holds it visible for at least `minDuration` ms (default 500ms) so it never blinks out mid-frame.
export function useDelayedPending(active, { delay = 100, minDuration = 500 } = {}) {
  const [shown, setShown] = useState(false)
  const shownAt = useRef(0)

  useEffect(() => {
    if (active) {
      if (shown) return
      const t = setTimeout(() => {
        shownAt.current = Date.now()
        setShown(true)
      }, delay)
      return () => clearTimeout(t)
    }
    if (!shown) return
    const elapsed = Date.now() - shownAt.current
    const remain = Math.max(0, minDuration - elapsed)
    if (remain === 0) {
      setShown(false)
      return
    }
    const t = setTimeout(() => setShown(false), remain)
    return () => clearTimeout(t)
  }, [active, shown, delay, minDuration])

  return shown
}
