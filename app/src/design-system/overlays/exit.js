import { useLayoutEffect, useRef } from 'react'
import { DURATION, EASE } from '../foundations/motion.js'
import { isViaKey, reduced } from './modality.js'

export function exitGhost(el, parts, duration = DURATION.fast, { easing = EASE.out, place } = {}) {
  if (!el || !(place || el.isConnected) || isViaKey() || reduced()) return
  const from = parts.map(([sel]) => {
    const src = el.isConnected && (sel ? el.querySelector(sel) : el)
    const cs = src && getComputedStyle(src)
    return cs ? { opacity: Number(cs.opacity), transform: cs.transform === 'none' ? 'none' : cs.transform } : null
  })
  const ghost = el.cloneNode(true)
  ghost.classList.add('exit-ghost')
  ghost.setAttribute('aria-hidden', 'true')
  ghost.inert = true
  ghost.removeAttribute('id')
  ghost.querySelectorAll('[id]').forEach(child => child.removeAttribute('id'))
  if (place) place(ghost)
  else el.after(ghost)
  const runs = parts.map(([sel, frames], i) => {
    const target = sel ? ghost.querySelector(sel) : ghost
    const start = from[i] ? Object.fromEntries(Object.keys(frames[0]).map(k => [k, from[i][k] ?? frames[0][k]])) : frames[0]
    return target?.animate([start, ...frames.slice(1)], { duration, easing, fill: 'forwards' })
  }).filter(Boolean)
  Promise.allSettled(runs.map(a => a.finished)).finally(() => ghost.remove())
  return ghost
}
export function useExit(parts, duration) {
  const ref = useRef(null)
  useLayoutEffect(() => () => exitGhost(ref.current, parts, duration), []) // eslint-disable-line react-hooks/exhaustive-deps
  return ref
}
