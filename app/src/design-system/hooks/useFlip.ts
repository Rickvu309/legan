import { useLayoutEffect, useRef, type DependencyList, type RefObject } from 'react'
import { DURATION, EASE, reduced } from '../foundations/motion.ts'
import { isViaKey } from '../overlays/modality.ts'
import { exitGhost, type ExitPart } from '../overlays/exit.ts'

export interface FlipTiming {
  duration?: number
  easing?: string
}

export interface FlipOptions extends FlipTiming {
  selector?: string
  skipOnKey?: boolean
  insertAnimation?: boolean
  exit?: boolean
  folds?: string
}

export interface FlyOrigin {
  x: number
  y: number
  at: number
}

interface Point {
  x: number
  y: number
}

interface Size {
  width: number
  height: number
}

interface FlipItem {
  el: HTMLElement
  pos: Point
  size: Size
}

interface Box extends Size {
  left: number
  top: number
  bottom: number
}

const VIEWPORT_MARGIN = 400
const SHIFT_ID = 'legan-flip'
const INSERT_ID = 'legan-flip-in'
const FLY_WINDOW = 500
const EXIT_FRAMES: ExitPart[] = [[null, [{ opacity: 1, clipPath: 'inset(0)' }, { opacity: 0, clipPath: 'inset(0 0 100% 0)' }]]]

function inViewport(r: Pick<Box, 'top' | 'bottom'>) {
  return r.bottom >= -VIEWPORT_MARGIN && r.top <= innerHeight + VIEWPORT_MARGIN
}

function markShifting(el: HTMLElement, animations: Animation[]) {
  el.dataset['shifting'] = ''
  const settle = () => {
    const moving = el.getAnimations().some(a => (a.id === SHIFT_ID || a.id === INSERT_ID) && a.playState === 'running')
    if (!moving) delete el.dataset['shifting']
  }
  for (const a of animations) a.finished.then(settle, settle)
}

export function insertMotion(el: HTMLElement, { duration = DURATION.shift, easing = EASE.listShift }: FlipTiming = {}): void {
  markShifting(el, [
    el.animate([{ clipPath: 'inset(0 0 100% 0)' }, { clipPath: 'inset(0)' }], { duration, easing, id: INSERT_ID }),
    el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: DURATION.slow, delay: DURATION.instant, easing: EASE.out, fill: 'backwards', id: INSERT_ID }),
  ])
}

function placeAt(root: HTMLElement, rect: Box) {
  return (ghost: HTMLElement) => {
    Object.assign(ghost.style, { position: 'absolute', left: '0px', top: '0px', margin: '0px', boxSizing: 'border-box', width: rect.width + 'px', height: rect.height + 'px' })
    root.append(ghost)
    const at = ghost.getBoundingClientRect()
    ghost.style.left = rect.left - at.left + 'px'
    ghost.style.top = rect.top - at.top + 'px'
  }
}

export function useFlip(containerRef: RefObject<HTMLElement | null>, deps: DependencyList, {
  duration = DURATION.shift,
  easing = EASE.listShift,
  selector = '[data-flip-key]',
  skipOnKey = false,
  insertAnimation = false,
  exit = false,
  folds = '',
}: FlipOptions = {}): void {
  const prev = useRef(new Map<string, FlipItem>())
  const folded = useRef(folds)

  useLayoutEffect(() => {
    const root = containerRef.current
    if (!root) return
    const nodes = [...root.querySelectorAll<HTMLElement>(selector)].filter(el => !el.classList.contains('exit-ghost'))
    const base = root.getBoundingClientRect()
    const at = (x: number, y: number): Point => ({ x: x - base.left + root.scrollLeft, y: y - base.top + root.scrollTop })
    const live = ({ pos, size }: FlipItem): Box => ({ left: pos.x + base.left - root.scrollLeft, top: pos.y + base.top - root.scrollTop, width: size.width, height: size.height, bottom: pos.y + base.top - root.scrollTop + size.height })
    const next = new Map<string, FlipItem>()
    for (const el of nodes) {
      const key = el.getAttribute('data-flip-key')
      if (!key) continue
      const r = el.getBoundingClientRect()
      next.set(key, { el, pos: at(r.left, r.top), size: { width: r.width, height: r.height } })
    }

    const canAnimate = folded.current === folds && !reduced() && !(skipOnKey && isViaKey()) && prev.current.size > 0
    folded.current = folds
    if (canAnimate && typeof Element !== 'undefined' && typeof Element.prototype.animate === 'function') {
      if (exit) {
        for (const [key, old] of prev.current) {
          const was = live(old)
          if (next.has(key) || old.el.isConnected || !inViewport(was)) continue
          exitGhost(old.el, EXIT_FRAMES, DURATION.base, { easing: EASE.quadOut, place: placeAt(root, was) })
        }
      }
      for (const [key, item] of next) {
        const { el } = item
        const rect = live(item)
        const old = prev.current.get(key)
        if (!old) {
          if (insertAnimation && inViewport(rect)) {
            insertMotion(el, { duration, easing })
          }
          continue
        }
        const dx = old.pos.x - item.pos.x
        const dy = old.pos.y - item.pos.y
        if ((Math.abs(dx) < 1 && Math.abs(dy) < 1) || (!inViewport(rect) && !inViewport(live(old)))) continue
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

export function flyFrom(origin: FlyOrigin | null | undefined, el: HTMLElement | null | undefined): Animation | null {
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
