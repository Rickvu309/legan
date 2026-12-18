import { useRef } from 'react'

export function useArrived(ids) {
  const known = useRef(null)
  if (ids) {
    if (!known.current) known.current = new Set(ids)
    else if (typeof document !== 'undefined' && document.hidden) for (const id of ids) known.current.add(id)
  }
  const seen = known.current
  return id => !!seen && !seen.has(id)
}
