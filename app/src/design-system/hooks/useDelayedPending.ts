import { useEffect, useRef, useState } from 'react'

export interface DelayedPendingOptions {
  delay?: number
  minDuration?: number
}

export function useDelayedPending(active: boolean, { delay = 100, minDuration = 500 }: DelayedPendingOptions = {}): boolean {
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
