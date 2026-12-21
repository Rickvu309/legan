import { useState, type KeyboardEvent } from 'react'
import { clampSize, loadStored, saveStored } from './stored.ts'

export { clampSize, loadStored, saveStored }

export interface StoredSizeOptions {
  initial: number
  min: number
  max: number
}

export interface SizeKeyOptions {
  min: number
  max: number
  step?: number
}

export function useStoredSize(key: string, { initial, min, max }: StoredSizeOptions): [number, (value: number) => void] {
  const [size, setSize] = useState(() => clampSize(loadStored(key, initial), min, max))
  const commit = (value: number) => {
    const next = clampSize(value, min, max)
    setSize(next)
    saveStored(key, next)
  }
  return [size, commit]
}

export function sizeFromKey(event: Pick<KeyboardEvent, 'key' | 'shiftKey'>, size: number, { min, max, step = 8 }: SizeKeyOptions): number | null {
  if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') return size + (event.key === 'ArrowRight' ? step : -step) * (event.shiftKey ? 4 : 1)
  if (event.key === 'Home') return min
  if (event.key === 'End') return max
  return null
}
