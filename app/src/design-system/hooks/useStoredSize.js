import { useState } from 'react'

export const clampSize = (value, min, max) => Math.min(max, Math.max(min, Math.round(value)))
export const loadStored = (key, fallback) => { try { const v = localStorage.getItem(key); return v == null ? fallback : JSON.parse(v) } catch { return fallback } }
export const saveStored = (key, value) => { try { localStorage.setItem(key, JSON.stringify(value)) } catch {} }

export function useStoredSize(key, { initial, min, max }) {
  const [size, setSize] = useState(() => clampSize(loadStored(key, initial), min, max))
  const commit = value => {
    const next = clampSize(value, min, max)
    setSize(next)
    saveStored(key, next)
  }
  return [size, commit]
}

export function sizeFromKey(event, size, { min, max, step = 8 }) {
  if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') return size + (event.key === 'ArrowRight' ? step : -step) * (event.shiftKey ? 4 : 1)
  if (event.key === 'Home') return min
  if (event.key === 'End') return max
  return null
}
