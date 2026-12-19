import { useState } from 'react'
import { clampSize, loadStored, saveStored } from './stored.js'

export { clampSize, loadStored, saveStored }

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
