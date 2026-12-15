import { useLayoutEffect, useRef } from 'react'
import { isViaKey, reduced } from '../overlays/modality.js'

// Linear's FLIP list/chip shift primitive (from shared-Ga35ZeC2 & shared-OmaMF_xg):
// measures [data-flip-key] children before and after a dependency change and smoothly glides shifted siblings
// with WAAPI (`cubic-bezier(.165, .84, .44, 1)` over 200ms). Auto-skips reduced-motion and off-viewport items.
const VIEWPORT_MARGIN = 400
const ANIM_ID = 'legan-flip'

function inViewport(r) {
  return r.bottom >= -VIEWPORT_MARGIN && r.top <= innerHeight + VIEWPORT_MARGIN
}

export function useFlip(containerRef, deps, {
  duration = 200,
  easing = 'cubic-bezier(.165, .84, .44, 1)',
  selector = '[data-flip-key]',
  skipOnKey = false,
  insertAnimation = false,
} = {}) {
  const prev = useRef(new Map())

  useLayoutEffect(() => {
    const root = containerRef.current
    if (!root) return
    const nodes = [...root.querySelectorAll(selector)]
    const next = new Map()
    for (const el of nodes) {
      const key = el.getAttribute('data-flip-key')
      if (key) next.set(key, { el, rect: el.getBoundingClientRect() })
    }

    const canAnimate = !reduced() && !(skipOnKey && isViaKey()) && prev.current.size > 0
    if (canAnimate && typeof Element !== 'undefined' && Element.prototype.animate) {
      for (const [key, { el, rect }] of next) {
        const old = prev.current.get(key)
        if (!old) {
          if (insertAnimation && inViewport(rect)) {
            el.animate([{ clipPath: 'inset(0 0 100% 0)' }, { clipPath: 'inset(0)' }], { duration: 300, easing: 'cubic-bezier(.28, .48, .04, 1)' })
            el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 250, delay: 75, easing: 'ease-out', fill: 'backwards' })
          }
          continue
        }
        const dx = old.left - rect.left
        const dy = old.top - rect.top
        if ((Math.abs(dx) < 1 && Math.abs(dy) < 1) || (!inViewport(rect) && !inViewport(old))) continue
        for (const a of el.getAnimations?.() || []) {
          if (a.id === ANIM_ID) a.cancel()
        }
        el.animate(
          [{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }],
          { duration, easing, id: ANIM_ID, composite: 'add' },
        )
      }
    }

    const snapshot = new Map()
    for (const [key, { rect }] of next) snapshot.set(key, rect)
    prev.current = snapshot
  }, deps) // eslint-disable-line react-hooks/exhaustive-deps
}
