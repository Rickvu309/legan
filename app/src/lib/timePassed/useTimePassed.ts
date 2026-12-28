import { useEffect, useState } from 'react'

export function useTimePassed(times: readonly (string | null | undefined)[]): Date {
  const [now, setNow] = useState(() => new Date(Date.now()))
  const next = Math.min(...times.flatMap(time => {
    const at = time ? Date.parse(time) : NaN
    return at > now.getTime() ? [at] : []
  }))
  useEffect(() => {
    if (!Number.isFinite(next)) return
    const timer = setTimeout(() => setNow(new Date(Date.now())), Math.min(Math.max(next - Date.now(), 0) + 50, 2 ** 31 - 1))
    return () => clearTimeout(timer)
  }, [next, now])
  return now
}
