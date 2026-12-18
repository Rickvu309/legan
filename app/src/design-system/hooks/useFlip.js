import { useLayoutEffect, useRef } from 'react'
import { DURATION, EASE, reduced } from '../foundations/motion.js'
import { isViaKey } from '../overlays/modality.js'
import { exitGhost } from '../overlays/exit.js'

const VIEWPORT_MARGIN = 400
const SHIFT_ID = 'legan-flip'
const INSERT_ID = 'legan-flip-in'
const FLY_WINDOW = 500
const EXIT_FRAMES = [[null, [{ opacity: 1, clipPath: 'inset(0)' }, { opacity: 0, clipPath: 'inset(0 0 100% 0)' }]]]

function inViewport(r) {
  return r.bottom >= -VIEWPORT_MARGIN && r.top <= innerHeight + VIEWPORT_MARGIN
}

function markShifting(el, animations) {
  el.dataset.shifting = ''
  const settle = () => {
    const moving = el.getAnimations().some(a => (a.id === SHIFT_ID || a.id === INSERT_ID) && a.playState === 'running')
    if (!moving) delete el.dataset.shifting
  }
  for (const a of animations) a.finished.then(settle, settle)
}

function placeAt(root, rect) {
  return ghost => {
    Object.assign(ghost.style, { position: 'absolute', left: '0px', top: '0px', margin: '0px', boxSizing: 'border-box', width: rect.width + 'px', height: rect.height + 'px' })
    root.append(ghost)
    const at = ghost.getBoundingClientRect()
    ghost.style.left = rect.left - at.left + 'px'
    ghost.style.top = rect.top - at.top + 'px'
  }
}

export function useFlip(containerRef, deps, {
  duration = DURATION.shift,
  easing = EASE.listShift,
  selector = '[data-flip-key]',
  skipOnKey = false,
  insertAnimation = false,
  exit = false,
} = {}) {
  const prev = useRef(new Map())

  useLayoutEffect(() => {
    const root = containerRef.current
    if (!root) return
    const nodes = [...root.querySelectorAll(selector)].filter(el => !el.classList.contains('exit-ghost'))
    const next = new Map()
    for (const el of nodes) {
      const key = el.getAttribute('data-flip-key')
      if (key) next.set(key, { el, rect: el.getBoundingClientRect() })
    }

    const canAnimate = !reduced() && !(skipOnKey && isViaKey()) && prev.current.size > 0
    if (canAnimate && typeof Element !== 'undefined' && Element.prototype.animate) {
      if (exit) {
        for (const [key, old] of prev.current) {
          if (next.has(key) || old.el.isConnected || !inViewport(old.rect)) continue
          exitGhost(old.el, EXIT_FRAMES, DURATION.base, { easing: EASE.quadOut, place: placeAt(root, old.rect) })
        }
      }
      for (const [key, { el, rect }] of next) {
        const old = prev.current.get(key)
        if (!old) {
          if (insertAnimation && inViewport(rect)) {
            markShifting(el, [
              el.animate([{ clipPath: 'inset(0 0 100% 0)' }, { clipPath: 'inset(0)' }], { duration, easing, id: INSERT_ID }),
              el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: DURATION.slow, delay: DURATION.instant, easing: EASE.out, fill: 'backwards', id: INSERT_ID }),
            ])
          }
          continue
        }
        const dx = old.rect.left - rect.left
        const dy = old.rect.top - rect.top
        if ((Math.abs(dx) < 1 && Math.abs(dy) < 1) || (!inViewport(rect) && !inViewport(old.rect))) continue
        for (const a of el.getAnimations?.() || []) {
          if (a.id === SHIFT_ID) a.cancel()
        }
        markShifting(el, [el.animate(
          [{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }],
          { duration, easing, id: SHIFT_ID, composite: 'add' },
        )])
      }
    }

    prev.current = next
  }, deps) // eslint-disable-line react-hooks/exhaustive-deps
}

export function flyFrom(origin, el) {
  if (!origin || !el || reduced() || performance.now() - origin.at > FLY_WINDOW) return null
  const rect = el.getBoundingClientRect()
  const dx = origin.x - rect.left
  const dy = origin.y - rect.top
  if (Math.abs(dx) < 1 && Math.abs(dy) < 1) return null
  return el.animate(
    [{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }],
    { duration: DURATION.slow, easing: EASE.quartOut },
  )
}
