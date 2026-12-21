import { useLayoutEffect, useRef, type RefObject } from 'react'
import { DURATION, EASE } from '../foundations/motion.ts'
import { isViaKey, reduced } from './modality.ts'

export type ExitPart = readonly [selector: string | null, frames: readonly Keyframe[]]

export interface ExitGhostOptions {
  easing?: string
  place?: (ghost: HTMLElement) => void
}

export function exitGhost(el: HTMLElement | null | undefined, parts: readonly ExitPart[], duration: number = DURATION.fast, { easing = EASE.out, place }: ExitGhostOptions = {}): HTMLElement | undefined {
  if (!el || !(place || el.isConnected) || isViaKey() || reduced()) return
  const from = parts.map(([sel]): Keyframe | null => {
    const src = el.isConnected && (sel ? el.querySelector(sel) : el)
    const cs = src && getComputedStyle(src)
    return cs ? { opacity: Number(cs.opacity), transform: cs.transform === 'none' ? 'none' : cs.transform } : null
  })
  const ghost = el.cloneNode(true) as HTMLElement
  ghost.classList.add('exit-ghost')
  ghost.setAttribute('aria-hidden', 'true')
  ghost.inert = true
  ghost.removeAttribute('id')
  ghost.querySelectorAll('[id]').forEach(child => child.removeAttribute('id'))
  if (place) place(ghost)
  else el.after(ghost)
  const runs = parts.map(([sel, frames], i) => {
    const target = sel ? ghost.querySelector(sel) : ghost
    const was = from[i]
    const first = frames[0]!
    const start = was ? Object.fromEntries(Object.keys(first).map(k => [k, was[k] ?? first[k]])) : first
    return target?.animate([start, ...frames.slice(1)], { duration, easing, fill: 'forwards' })
  }).filter((run): run is Animation => !!run)
  Promise.allSettled(runs.map(a => a.finished)).finally(() => ghost.remove())
  return ghost
}
export function useExit<T extends HTMLElement = HTMLElement>(parts: readonly ExitPart[], duration?: number): RefObject<T | null> {
  const ref = useRef<T>(null)
  useLayoutEffect(() => () => { exitGhost(ref.current, parts, duration) }, []) // eslint-disable-line react-hooks/exhaustive-deps
  return ref
}
