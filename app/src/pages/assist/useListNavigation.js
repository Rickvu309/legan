import { useEffect, useRef } from 'react'
import { useHotkey } from '../../design-system'

const ARROWS = { ArrowDown: 1, ArrowUp: -1 }

export function nextId(ids, current, step) {
  if (!ids.length) return null
  const at = ids.indexOf(current)
  return ids[Math.min(ids.length - 1, Math.max(0, at + step))]
}

export function useListNavigation(ids, current, onMove, { within } = {}) {
  const move = step => {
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
    const key = e => {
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
