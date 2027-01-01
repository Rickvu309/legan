import { useEffect, useEffectEvent, useState } from 'react'

type Times = readonly (string | null | undefined)[]

const seen = () => {
  const now = new Date(Date.now())
  return { now, zone: now.getTimezoneOffset() }
}

const nextOf = (times: Times, now: Date): number => Math.min(...times.flatMap(time => {
  const at = time ? Date.parse(time) : NaN
  return at > now.getTime() ? [at] : []
}))

export function useTimePassed(times: Times): Date {
  const [{ now, zone }, setSeen] = useState(seen)
  const next = nextOf(times, now)
  const look = useEffectEvent(() => {
    const latest = seen()
    const changed = latest.zone !== zone || nextOf(times, latest.now) !== next
    if (changed) setSeen(latest)
    return changed
  })
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const wait = () => {
      clearTimeout(timer)
      if (Number.isFinite(next)) timer = setTimeout(check, Math.min(Math.max(next - Date.now(), 0) + 50, 2 ** 31 - 1))
    }
    const check = () => { if (!look()) wait() }
    wait()
    document.addEventListener('visibilitychange', check)
    window.addEventListener('pageshow', check)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', check)
      window.removeEventListener('pageshow', check)
    }
  }, [next, now])
  return now
}
