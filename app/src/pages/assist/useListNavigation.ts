import { useEffect, useRef } from 'react'
import { useHotkey } from '../../design-system/index.ts'

const ARROWS: Partial<Record<string, number>> = { ArrowDown: 1, ArrowUp: -1 }

export function nextId(ids: readonly string[], current: string | null, step: number): string | null {
  if (!ids.length) return null
  const known: readonly (string | null)[] = ids
  const at = known.indexOf(current)
  return ids[Math.min(ids.length - 1, Math.max(0, at + step))]!
}

export function useListNavigation(ids: readonly string[] | (() => readonly string[]), current: string | null, onMove: (id: string) => void, { within }: { within?: string } = {}): void {
  const move = (step: number) => {
    const next = nextId(typeof ids === 'function' ? ids() : ids, current, step)
    if (next != null && next !== current) onMove(next)
  }
  const latest = useRef(move)
  latest.current = move
  useHotkey('j', () => move(1))
  useHotkey('k', () => move(-1))
  useHotkey('arrowdown', () => move(1), { enabled: !within })
  useHotkey('arrowup', () => move(-1), { enabled: !within })
  useEffect(() => {
    if (!within) return
    const key = (e: KeyboardEvent) => {
      const step = ARROWS[e.key]
      if (!step || e.defaultPrevented || e.altKey || e.metaKey || e.ctrlKey || e.shiftKey) return
      if (!(e.target instanceof Element) || !e.target.closest(within) || e.target.closest('input,textarea,[role=separator],[role=menu],[role=dialog],.popover')) return
      e.preventDefault()
      latest.current(step)
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [within])
}
