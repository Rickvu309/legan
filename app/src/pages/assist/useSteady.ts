import { useEffect, useState } from 'react'

export const STEADY_MS = 300

export function useSteady<T>(value: T, key: string, ms: number): T {
  const [shown, setShown] = useState(() => ({ value, key, at: performance.now() }))
  const behind = shown.key !== key
  useEffect(() => {
    if (!behind || !ms) return
    const timer = setTimeout(() => setShown({ value, key, at: performance.now() }), Math.max(0, shown.at + ms - performance.now()))
    return () => clearTimeout(timer)
  }, [behind, key, ms, shown.at]) // eslint-disable-line react-hooks/exhaustive-deps
  return ms && behind ? shown.value : value
}
