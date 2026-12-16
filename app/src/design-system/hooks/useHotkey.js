import { useEffect, useRef } from 'react'
import { hasOpenLayer } from '../overlays/layers.js'

// Global shortcuts. Keys: 'c', '/', 'mod+k', 'g i' (sequence), 'shift+?', 'escape'.
// Ignored while typing in a field unless `allowInInput` is set.
const handlers = new Set()
let pending = null, pendingAt = 0

// Letters are read from the physical key when Alt or Shift is held, so ⌥F (which types "ƒ" on a Mac) is 'alt+f'
// and ⇧R is 'shift+r' rather than plain 'r'. A digit with Shift and another modifier is read the same way, so
// Linear's Ctrl ⇧ 1 is 'mod+shift+1' on any layout; Shift alone still types the symbol.
function norm(e) {
  const parts = []
  const letter = /^Key([A-Z])$/.exec(e.code || '')?.[1]?.toLowerCase()
  const digit = e.shiftKey && (e.metaKey || e.ctrlKey || e.altKey) ? /^Digit(\d)$/.exec(e.code || '')?.[1] : undefined
  if (e.metaKey || e.ctrlKey) parts.push('mod')
  if (e.altKey) parts.push('alt')
  if (e.shiftKey && (e.key.length > 1 || letter || digit)) parts.push('shift')
  parts.push(letter && (e.altKey || e.shiftKey) ? letter : digit ?? e.key.toLowerCase())
  return parts.join('+')
}

if (typeof window !== 'undefined') window.addEventListener('keydown', e => {
  if (e.defaultPrevented || e.isComposing) return
  if (['Enter', ' '].includes(e.key) && !e.metaKey && !e.ctrlKey && e.target.closest?.('button, a[href], [role=button]')) return
  const typing = e.target instanceof Element && (e.target.closest('input,textarea,select') || e.target.isContentEditable)
  const modal = hasOpenLayer()
  const k = norm(e)
  const seq = pending && Date.now() - pendingAt < 1200 ? pending + ' ' + k : null
  // A complete sequence (G then S) wins over a page's single-key binding (S).
  const list = [...handlers].reverse().filter(h => (!typing || h.allowInInput) && (!modal || h.inOverlay || h.global))
  // A page's own key beats a frame-wide fallback (Triage's 2 beats the rail's 2).
  const find = key => list.find(h => !h.fallback && h.keys.includes(key)) || list.find(h => h.fallback && h.keys.includes(key))
  const hit = (seq && find(seq)) || find(k)
  if (hit) {
    e.preventDefault()
    pending = null
    hit.run(e)
    return
  }
  if (!modal && !typing && /^[a-z]$/.test(k)) { pending = k; pendingAt = Date.now() } else pending = null
})

// useHotkey('c', () => ..., { allowInInput, inOverlay, fallback })
// fallback: the binding yields to any other binding for the same key, wherever it was registered.
export function useHotkey(keys, run, opts = {}) {
  const ref = useRef(run)
  ref.current = run
  const key = Array.isArray(keys) ? keys.join('|') : keys
  useEffect(() => {
    if (opts.enabled === false) return
    const h = { keys: key.split('|'), run: e => ref.current(e), ...opts }
    handlers.add(h)
    return () => handlers.delete(h)
  }, [key, opts.enabled, opts.allowInInput, opts.inOverlay, opts.global, opts.fallback])
}
