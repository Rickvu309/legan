import { useLayoutEffect, useRef, useState, type RefObject } from 'react'
import type { Span } from './anchor.ts'
import { freeRight, passageOf, rectsOf, scrollerOf } from './passage.ts'
import { stacked } from './stack.ts'
import { flushSync } from 'react-dom'
import { afterRemeasure } from '../../../design-system/index.ts'

export type Box = { top: number; left: number; width: number; height: number; whole: boolean }
export type Spot = { top: number; middle: number; bottom: number; left: number; boxes: Box[] }
export type Mark = { id: string; at: readonly Span[] }
export type CardPlace = 'margin' | 'beside' | 'under'
export type Geometry = { place: CardPlace; start: number; edge: number; roomy: boolean; card: number; spots: Record<string, Spot>; tops: Record<string, number> }

const CARD = { min: 272, max: 340, edge: 12 }
export const MARGIN_GAP = 36
export const GUTTER = 64
const STACK_GAP = 8
const LINE = 32

type GeometryInput = { layer: RefObject<HTMLElement | null>; column: () => HTMLElement | null; marks: readonly Mark[]; active: string | null; cards: boolean; paneOpen: boolean }

const NAMES = ['cmt', 'cmt-active'] as const

function paint(ranges: Range[], strong: Range[]) {
  if (typeof Highlight === 'undefined' || !CSS.highlights) return
  const active = new Highlight(...strong)
  active.priority = 1
  CSS.highlights.set('cmt', new Highlight(...ranges))
  CSS.highlights.set('cmt-active', active)
}

export function useGeometry({ layer, column, marks, active, cards, paneOpen }: GeometryInput): Geometry | null {
  const [geometry, setGeometry] = useState<Geometry | null>(null)
  const measure = useRef(() => {})
  measure.current = () => {
    const root = layer.current, el = column()
    if (!root || !el) return
    const base = root.getBoundingClientRect(), style = getComputedStyle(el)
    const right = base.right - parseFloat(style.paddingRight), left = base.left + parseFloat(style.paddingLeft)
    const free = freeRight(el, right)
    const spots: Record<string, Spot> = {}
    const calm: Range[] = [], strong: Range[] = []
    for (const { id, at } of marks) {
      const passage = passageOf(el, at)
      const rects = rectsOf(passage), first = rects[0]
      if (!first) continue
      const { ranges, boxes, frames } = passage
      ;(id === active ? strong : calm).push(...ranges)
      spots[id] = {
        top: Math.round(first.top - base.top), middle: Math.round(first.top - base.top + Math.min(first.height, LINE) / 2),
        bottom: Math.round(Math.max(...rects.map(rect => rect.bottom)) - base.top), left: Math.round(first.left - base.left),
        boxes: [...boxes, ...frames].map((box, i) => ({ top: Math.round(box.top - base.top), left: Math.round(box.left - base.left), width: Math.round(box.width), height: Math.round(box.height), whole: i >= boxes.length })),
      }
    }
    paint(calm, strong)
    const wide = cards && !paneOpen && free >= MARGIN_GAP + CARD.min + CARD.edge
    const place = wide ? 'margin' : !cards && free >= GUTTER + CARD.min + CARD.edge ? 'beside' : 'under'
    const heights = [...root.querySelectorAll<HTMLElement>('[data-stand]')].map(card => ({ id: card.dataset['stand']!, height: card.offsetHeight }))
    const standing = heights.flatMap(({ id, height }) => spots[id] ? [{ id, height, top: spots[id].top - STACK_GAP }] : []).toSorted((a, b) => a.top - b.top)
    const next: Geometry = {
      place, start: Math.round(left - base.left), edge: Math.round(right - base.left), roomy: free >= GUTTER, spots,
      card: Math.min(CARD.max, Math.floor(free) - CARD.edge - (wide ? MARGIN_GAP : GUTTER)),
      tops: wide ? Object.fromEntries(stacked(standing, active, STACK_GAP)) : {},
    }
    setGeometry(old => JSON.stringify(old) === JSON.stringify(next) ? old : next)
  }

  const watch = useRef<ResizeObserver | null>(null)
  useLayoutEffect(() => {
    measure.current()
    for (const card of layer.current?.querySelectorAll('[data-stand]') ?? []) watch.current?.observe(card)
  }, [marks, active, cards, paneOpen, geometry, layer])
  useLayoutEffect(() => {
    const el = column(), root = layer.current
    if (!el || !root) return
    const again = () => measure.current()
    const now = () => flushSync(again)
    const sizes = new ResizeObserver(now)
    const forget = afterRemeasure(now)
    watch.current = sizes
    sizes.observe(el)
    sizes.observe(scrollerOf(el))
    for (const card of root.querySelectorAll('[data-stand]')) sizes.observe(card)
    const words = new MutationObserver(records => { if (records.some(record => !root.contains(record.target))) again() })
    words.observe(el, { childList: true, characterData: true, subtree: true })
    let on = true
    void document.fonts.ready.then(() => { if (on) again() })
    return () => {
      on = false
      sizes.disconnect()
      forget()
      words.disconnect()
      for (const name of NAMES) CSS.highlights?.delete(name)
    }
  }, [column, layer])
  return geometry
}
