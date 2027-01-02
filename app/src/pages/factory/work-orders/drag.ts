import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from 'react'
import { flushSync } from 'react-dom'
import type { Landing, Verdict } from './dragMoves.ts'
import { makeGhost, makeLine, makeOutline, swallowClick, type Ghost, type Landing as Place, type Line, type Outline, type Point } from './dragView.ts'
import { makePositions, type Box, type Positions } from './positions.ts'

const SLOP = 4
const TOUCH_SLOP = 8
const HOLD = 350
const EDGE = 48
const FASTEST = 1100
const PATIENCE = 1500

export type DragSource = {
  verdicts: (id: string) => ReadonlyMap<string, Verdict> | null
  groupOf: (id: string) => string | null
  zoneAt?: (x: number, zone: string, home: string) => string | null
  landsAt?: (zone: string, line: number | null, y: number) => Place | null
  reveal?: (zone: string) => void
  drop: (id: string, zone: string, before: string | null | undefined) => Landing
}

export type Held = { id: string; verdicts: ReadonlyMap<string, Verdict>; carried: boolean }

type Spot = { tab: string | null; zone: string | null; before: string | null | undefined; line: { left: number; top: number; width: number } | null }

type Scrollers = { x: string; y: string }

const NOWHERE: Spot = { tab: null, zone: null, before: undefined, line: null }

const inside = (rect: Box, { x, y }: Point): boolean => x >= rect.left && x < rect.right && y >= rect.top && y < rect.bottom

const pull = (at: number, low: number, high: number): number => {
  const over = Math.min(0, at - low - EDGE) + Math.max(0, at - high + EDGE)
  return Math.sign(over) * Math.min(1, Math.abs(over) / EDGE) ** 2
}

const partOf = (card: Element, part: string): HTMLElement => {
  const parts = [...card.querySelectorAll<HTMLElement>('[data-grab]')].filter(one => one.offsetWidth)
  return parts.find(one => one.dataset['grab'] === part) ?? parts[0] ?? card as HTMLElement
}

function spotAt(root: HTMLElement, { box }: Positions, at: Point, id: string, held: ReadonlyMap<string, Verdict>, zoneAt: ((x: number, zone: string) => string | null) | undefined, scrollY: string): Spot {
  const zones = [...root.querySelectorAll<HTMLElement>('[data-drop]')].filter(one => inside(box(one), at))
  const under = zones.find(one => one.hasAttribute('data-tab')) ?? zones[0]
  const own = under?.dataset['drop'] ?? null
  const zone = own && zoneAt && !under!.hasAttribute('data-tab') ? zoneAt(at.x, own) ?? own : own
  if (!zone || !held.get(zone)?.line || own !== zone || !under || under.hasAttribute('data-tab')) return { ...NOWHERE, zone, tab: under?.dataset['tab'] ?? null }
  const cards = [...root.querySelectorAll<HTMLElement>(`[data-card][data-in="${CSS.escape(zone)}"]`)].map(el => ({ id: el.dataset['card']!, rect: box(el) }))
  const found = cards.findIndex(one => at.y < one.rect.top + one.rect.height / 2)
  const spot = found < 0 ? cards.length : found
  const next = cards[spot], last = cards[spot - 1]
  const before = next?.id === id ? cards[spot + 1]?.id ?? null : next?.id ?? null
  if (next?.id === id || last?.id === id) return { ...NOWHERE, zone, before }
  const view = box(under.querySelector(scrollY) ?? under.closest(scrollY) ?? under)
  const edge = next && last ? (last.rect.bottom + next.rect.top) / 2 : next ? next.rect.top - 4 : last ? last.rect.bottom + 4 : Math.max(view.top, box(under).top) + 6
  const near = (next ?? last)?.rect ?? view
  const frame = box(root)
  const left = Math.max(near.left, view.left, frame.left), right = Math.min(near.right, view.right, frame.right)
  return { ...NOWHERE, zone, before, line: edge < view.top - 1 || edge > view.bottom ? null : { left, top: edge, width: right - left } }
}

export function useDrag(root: RefObject<HTMLElement | null>, source: RefObject<DragSource>, scroll: Scrollers) {
  const [held, setHeld] = useState<Held | null>(null)
  const active = useRef(false)
  const stop = useRef<(() => void) | null>(null)
  const air = useRef<{ id: string; part: string; ghost: Ghost; from: string; landing: Landing; since: number; flying: boolean } | null>(null)

  const settle = () => {
    air.current?.ghost.remove()
    air.current = null
    setHeld(null)
  }
  const land = () => {
    const now = air.current
    if (!now || now.flying) return
    if (now.landing === 'soon' && source.current.groupOf(now.id) === now.from && performance.now() - now.since < PATIENCE) return
    now.flying = true
    const card = root.current?.querySelector(`[data-card="${CSS.escape(now.id)}"]`)
    const target = card && partOf(card, now.part).getBoundingClientRect()
    const seen = target && root.current && target.bottom > root.current.getBoundingClientRect().top && target.top < root.current.getBoundingClientRect().bottom
    now.ghost.land(seen ? target : null, settle)
  }
  useLayoutEffect(land)

  useEffect(() => {
    const el = root.current!
    const still = (event: Event) => { if (active.current) event.preventDefault() }
    const never = (event: Event) => event.preventDefault()
    el.addEventListener('touchmove', still, { passive: false })
    el.addEventListener('contextmenu', still, true)
    el.addEventListener('dragstart', never)
    return () => {
      el.removeEventListener('touchmove', still)
      el.removeEventListener('contextmenu', still, true)
      el.removeEventListener('dragstart', never)
      stop.current?.()
      air.current?.ghost.remove()
      air.current = null
    }
  }, [root])

  const take = (event: PointerEvent, card: HTMLElement, id: string, part: string, from: DOMRect) => {
    const { pointerId } = event
    const touch = event.pointerType === 'touch'
    const start = { x: event.clientX, y: event.clientY }
    const at = { ...start }
    let hold: ReturnType<typeof setTimeout> | undefined
    let frame = 0, last = 0
    let ghost: Ghost | null = null, line: Line | null = null, outline: Outline | null = null
    let marked: Element[] = []
    const seen = makePositions()
    const pads = new Map<Element, { left: number; top: number; bottom: number }>()
    let watching: MutationObserver | null = null
    const scrolled = (event: Event) => { if (event.target instanceof Element && event.target !== document.scrollingElement) seen.scrolled(event.target); else seen.forget() }
    const padsOf = (el: Element) => {
      let known = pads.get(el)
      if (!known) {
        const { scrollPaddingLeft, scrollPaddingTop, scrollPaddingBottom } = getComputedStyle(el)
        pads.set(el, known = { left: parseFloat(scrollPaddingLeft) || 0, top: parseFloat(scrollPaddingTop) || 0, bottom: parseFloat(scrollPaddingBottom) || 0 })
      }
      return known
    }
    let spot = NOWHERE
    let verdicts: ReadonlyMap<string, Verdict> = new Map()
    let home = ''
    const grip = { x: Math.min(start.x - from.left, 280), y: start.y - from.top }

    const follow = () => ghost?.to({ x: at.x - grip.x, y: at.y - grip.y })
    const find = () => {
      const { zoneAt } = source.current
      return root.current ? spotAt(root.current, seen, at, id, verdicts, zoneAt && ((x, zone) => zoneAt(x, zone, home)), scroll.y) : NOWHERE
    }
    const mark = () => {
      const over = spot.zone === null ? [] : [...root.current!.querySelectorAll(`[data-drop="${CSS.escape(spot.zone)}"]`)]
      for (const one of marked) if (!over.includes(one)) one.removeAttribute('data-over')
      for (const one of over) one.setAttribute('data-over', '')
      marked = over
      line?.show(spot.line)
      const verdict = spot.zone === null ? undefined : verdicts.get(spot.zone)
      const opens = verdict?.kind === 'open'
      const name = spot.tab ? `Move to ${spot.tab}` : (over.find(one => one instanceof HTMLElement && one.dataset['name']) as HTMLElement | undefined)?.dataset['name']
      ghost?.note(verdict?.kind === 'refused' ? verdict.words : opens && name ? name : null)
      outline?.show(opens && !spot.tab ? source.current.landsAt?.(spot.zone!, spot.line?.top ?? null, at.y) ?? null : null)
      if (opens && !spot.tab) source.current.reveal?.(spot.zone!)
    }
    const scrolls = (seconds: number) => {
      const across = root.current!.querySelector(scroll.x)
      const zone = spot.zone === null ? null : root.current!.querySelector(`[data-drop="${CSS.escape(spot.zone)}"]:not([data-tab])`)
      const down = scroll.x === scroll.y ? across : zone?.querySelector(scroll.y)
      const nudge = (el: Element | null | undefined, axis: 'x' | 'y') => {
        if (!el) return
        const rect = seen.box(el)
        const kept = padsOf(el)
        if (axis === 'x' && kept.left > EDGE && at.x < rect.left + kept.left) return
        const by = axis === 'x' ? pull(at.x, rect.left + kept.left, rect.right) : pull(at.y, rect.top + kept.top, rect.bottom - kept.bottom)
        if (!by) return
        const tab = axis === 'y' && spot.tab ? el.querySelector('[data-tab]') : null
        const was = tab?.getBoundingClientRect().top
        el[axis === 'x' ? 'scrollLeft' : 'scrollTop'] += Math.sign(by) * Math.ceil(Math.abs(by) * FASTEST * seconds)
        if (tab && was !== undefined) el.scrollTop -= Math.max(0, was - tab.getBoundingClientRect().top)
        seen.scrolled(el)
      }
      nudge(across, 'x')
      nudge(down, 'y')
    }
    const tick = (time: number) => {
      frame = requestAnimationFrame(tick)
      if (!root.current || source.current.groupOf(id) === null) return end()
      scrolls(Math.min(.05, last ? (time - last) / 1000 : 0))
      last = time
      spot = find()
      mark()
    }
    const begin = () => {
      const found = source.current.verdicts(id)
      if (!found) return end()
      clearTimeout(hold)
      verdicts = found
      home = source.current.groupOf(id) ?? ''
      active.current = true
      ghost = makeGhost(partOf(card, 'name'), from)
      line = makeLine()
      if (source.current.landsAt) outline = makeOutline()
      follow()
      watching = new MutationObserver(seen.forget)
      watching.observe(root.current!, { childList: true, subtree: true })
      document.addEventListener('scroll', scrolled, { capture: true, passive: true })
      window.addEventListener('resize', seen.forget)
      try { card.setPointerCapture(pointerId) } catch {}
      document.documentElement.dataset['woDrag'] = ''
      setHeld({ id, verdicts, carried: true })
      frame = requestAnimationFrame(tick)
    }
    const release = () => {
      clearTimeout(hold)
      cancelAnimationFrame(frame)
      spot = NOWHERE
      if (active.current) {
        mark()
        swallowClick()
      }
      active.current = false
      line?.remove()
      outline?.remove()
      watching?.disconnect()
      document.removeEventListener('scroll', scrolled, { capture: true })
      window.removeEventListener('resize', seen.forget)
      delete document.documentElement.dataset['woDrag']
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', end)
      window.removeEventListener('blur', end)
      window.removeEventListener('keydown', key, true)
      stop.current = null
    }
    const finish = (landing: () => Landing) => {
      const flying = ghost
      release()
      if (!flying) return
      flushSync(() => {
        air.current = { id, part, ghost: flying, from: home, landing: 'home', since: performance.now(), flying: true }
        air.current = { ...air.current, landing: landing(), flying: false }
        setHeld({ id, verdicts, carried: false })
      })
      flying.el.addEventListener('pointerdown', again => {
        if (again.button !== 0 || !again.isPrimary) return
        const now = root.current?.querySelector<HTMLElement>(`[data-card="${CSS.escape(id)}"]`)
        if (!now) return
        again.preventDefault()
        const rect = flying.el.getBoundingClientRect()
        settle()
        take(again, now, id, part, rect)
      })
      if (air.current?.landing === 'soon') setTimeout(() => { if (air.current?.ghost === flying) land() }, PATIENCE + 20)
    }
    const end = () => finish(() => 'home')
    const move = (next: PointerEvent) => {
      if (next.pointerId !== pointerId) return
      at.x = next.clientX
      at.y = next.clientY
      if (active.current) return follow()
      const moved = Math.hypot(at.x - start.x, at.y - start.y)
      if (touch ? moved > TOUCH_SLOP : moved > SLOP) return touch ? end() : begin()
    }
    const up = (next: PointerEvent) => {
      if (next.pointerId !== pointerId) return
      seen.forget()
      const { zone, before } = active.current ? find() : NOWHERE
      finish(() => zone === null ? 'home' : source.current.drop(id, zone, before))
    }
    const key = (next: KeyboardEvent) => {
      if (!active.current) return
      next.preventDefault()
      next.stopPropagation()
      if (next.key === 'Escape') end()
    }
    if (touch) hold = setTimeout(begin, HOLD)
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', end)
    window.addEventListener('blur', end)
    window.addEventListener('keydown', key, true)
    stop.current = end
  }

  const press = (event: ReactPointerEvent<HTMLElement>) => {
    const target = event.target as Element
    const card = target.closest<HTMLElement>('[data-card]')
    const part = target.closest<HTMLElement>('[data-grab]')
    if (stop.current || event.button !== 0 || !event.isPrimary || !card || !part) return
    if (target.closest('a, button:not(.board-card-open, .wob-road-open), input')) return
    if (air.current) settle()
    take(event.nativeEvent, card, card.dataset['card']!, part.dataset['grab'] ?? '', part.getBoundingClientRect())
  }

  return { held, press }
}

export type Drag = ReturnType<typeof useDrag>
