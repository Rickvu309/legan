import { useEffect, useState } from 'react'

type At = string | number | Date

const unit = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

export function duration(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds))
  if (s < 60) return unit(s, 'second')
  const minutes = Math.floor(s / 60)
  if (minutes < 60) return unit(minutes, 'minute')
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  return rest ? `${unit(hours, 'hour')} ${unit(rest, 'minute')}` : unit(hours, 'hour')
}

export function stampOf(at: At | null | undefined, now: At = new Date()): string | null {
  const d = new Date(at ?? NaN)
  if (at == null || Number.isNaN(d.getTime())) return null
  const time = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
  const days = Math.round((new Date(now).setHours(0, 0, 0, 0) - new Date(d).setHours(0, 0, 0, 0)) / 86400000)
  if (days === 0) return `Today ${time}`
  if (days === 1) return `Yesterday ${time}`
  if (days > 1 && days < 7) return `${d.toLocaleDateString('en-US', { weekday: 'long' })} ${time}`
  const year: Intl.DateTimeFormatOptions = d.getFullYear() !== new Date(now).getFullYear() ? { year: 'numeric' } : {}
  return `${d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...year })}, ${time}`
}

export function dayAt(at: At | null | undefined, now: At = new Date()): string | null {
  const d = new Date(at ?? NaN)
  if (at == null || Number.isNaN(d.getTime())) return null
  const time = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
  const days = Math.round((new Date(now).setHours(0, 0, 0, 0) - new Date(d).setHours(0, 0, 0, 0)) / 86400000)
  if (days === 0) return `today at ${time}`
  if (days === 1) return `yesterday at ${time}`
  if (days > 1 && days < 7) return `${d.toLocaleDateString('en-US', { weekday: 'long' })} at ${time}`
  const year: Intl.DateTimeFormatOptions = d.getFullYear() !== new Date(now).getFullYear() ? { year: 'numeric' } : {}
  return `${d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...year })} at ${time}`
}

export function useMinute(): string {
  const [now, setNow] = useState(() => new Date().toISOString())
  useEffect(() => {
    const tick = () => setNow(new Date().toISOString())
    const t = setInterval(tick, 60e3)
    const onVisible = () => { if (document.visibilityState === 'visible') tick() }
    document.addEventListener('visibilitychange', onVisible)
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', onVisible) }
  }, [])
  return now
}
