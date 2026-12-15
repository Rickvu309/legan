import { useLayoutEffect, useRef } from 'react'
import { EASE_OUT, isViaKey, reduced } from './modality.js'

// Play an exit on a detached copy, so the real element unmounts at once and clicks pass straight through.
// Skipped for keyboard-initiated closes. parts: [[selector or null for the element itself, keyframes]]
export function exitGhost(el, parts, duration = 140) {
  if (!el?.isConnected || isViaKey()) return
  // start each exit from where the element is right now, even if its entrance is still playing
  const from = parts.map(([sel]) => {
    const src = sel ? el.querySelector(sel) : el
    const cs = src && getComputedStyle(src)
    return cs ? { opacity: Number(cs.opacity), transform: cs.transform === 'none' ? 'none' : cs.transform } : null
  })
  const ghost = el.cloneNode(true)
  ghost.classList.add('exit-ghost')
  ghost.setAttribute('aria-hidden', 'true')
  ghost.inert = true
  ghost.removeAttribute('id')
  ghost.querySelectorAll('[id]').forEach(child => child.removeAttribute('id'))
  el.after(ghost)
  const runs = parts.map(([sel, frames], i) => {
    const target = sel ? ghost.querySelector(sel) : ghost
    const start = from[i] ? Object.fromEntries(Object.keys(frames[0]).map(k => [k, from[i][k] ?? frames[0][k]])) : frames[0]
    const kf = reduced() ? [{ opacity: from[i]?.opacity ?? 1 }, { opacity: 0 }] : [start, ...frames.slice(1)]
    return target?.animate(kf, { duration, easing: EASE_OUT, fill: 'forwards' })
  }).filter(Boolean)
  Promise.allSettled(runs.map(a => a.finished)).finally(() => ghost.remove())
}
// const ref = useExit(parts, ms): attach to an element that should animate out when it unmounts
export function useExit(parts, duration) {
  const ref = useRef(null)
  useLayoutEffect(() => () => exitGhost(ref.current, parts, duration), []) // eslint-disable-line
  return ref
}
