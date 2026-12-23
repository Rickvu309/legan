import type { Span } from './anchor.ts'
import type { Placed } from './useDocComments.ts'

const visible = (text: string) => text.replaceAll('\u200b', '').length

export const fieldOf = (column: HTMLElement, id: string): HTMLElement | null =>
  column.querySelector<HTMLElement>(`[data-block="${CSS.escape(id)}"], [data-criterion="${CSS.escape(id)}"]`)

export const isBox = (el: HTMLElement) => !!el.dataset['criterion'] || el.matches('.ed-node, .wx-code')

export function boxOf(column: HTMLElement, id: string): DOMRect | null {
  const el = fieldOf(column, id)
  if (!el) return null
  const within = el.dataset['criterion'] ? el.querySelector('textarea, p') : el.closest('.ed-code')
  return (within ?? el).getBoundingClientRect()
}

function pointAt(el: HTMLElement, offset: number): [Node, number] {
  const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
  let left = offset
  let last: Text | null = null
  while (walk.nextNode()) {
    last = walk.currentNode as Text
    const count = visible(last.data)
    if (left > count) { left -= count; continue }
    let i = 0
    for (let seen = 0; i < last.data.length && seen < left; i++) if (last.data[i] !== '\u200b') seen++
    return [last, i]
  }
  return last ? [last, last.data.length] : [el, 0]
}

function offsetIn(el: HTMLElement, node: Node, offset: number): number {
  const range = document.createRange()
  range.selectNodeContents(el)
  range.setEnd(node, offset)
  return visible(range.toString())
}

export type Passage = { ranges: Range[]; boxes: DOMRect[] }

export function passageOf(column: HTMLElement, at: readonly Span[]): Passage {
  const ranges: Range[] = [], boxes: DOMRect[] = []
  for (const { block, start, end } of at) {
    const el = fieldOf(column, block)
    if (!el) continue
    if (isBox(el)) {
      const box = boxOf(column, block)
      if (box) boxes.push(box)
      continue
    }
    const range = document.createRange()
    range.setStart(...pointAt(el, start))
    range.setEnd(...pointAt(el, end))
    ranges.push(range)
  }
  return { ranges, boxes }
}

export const rectsOf = ({ ranges, boxes }: Passage): DOMRect[] => [...ranges.flatMap(range => [...range.getClientRects()].filter(rect => rect.width > 0)), ...boxes]
  .toSorted((a, b) => a.top - b.top || a.left - b.left)

export type Picked = { spans: Span[]; shown: string; range: Range; top: number; right: number }

const BAR = { height: 34, gap: 6 }

export function readSelection(column: HTMLElement | null): Picked | null {
  const selection = getSelection()
  if (!column || !selection?.rangeCount || selection.isCollapsed) return null
  const range = selection.getRangeAt(0)
  if (!column.contains(range.startContainer) || !column.contains(range.endContainer)) return null
  const spans: Span[] = [], words: string[] = []
  for (const el of column.querySelectorAll<HTMLElement>('[data-block], p.fac-crit-text')) {
    if (!range.intersectsNode(el)) continue
    const id = el.dataset['block'] ?? el.closest<HTMLElement>('[data-criterion]')?.dataset['criterion']
    if (!id) continue
    const length = visible(el.textContent)
    const start = el.contains(range.startContainer) ? offsetIn(el, range.startContainer, range.startOffset) : 0
    const end = el.contains(range.endContainer) ? offsetIn(el, range.endContainer, range.endOffset) : length
    if (end <= start) continue
    spans.push(el.dataset['block'] && !isBox(el) ? { block: id, start, end } : { block: id, start: 0, end: length })
    words.push(el.textContent.replaceAll('\u200b', '').slice(start, end))
  }
  const shown = words.join('\n')
  if (!shown.trim()) return null
  const rects = [...range.getClientRects()].filter(rect => rect.width > 0)
  const first = rects[0] ?? range.getBoundingClientRect()
  const last = rects.at(-1) ?? first, base = column.getBoundingClientRect()
  const below = last.bottom + BAR.height + 2 * BAR.gap < scrollerOf(column).getBoundingClientRect().bottom
  return { spans, shown, range: range.cloneRange(), top: Math.round((below ? last.bottom + BAR.gap : first.top - BAR.height - BAR.gap) - base.top), right: Math.round(last.right - base.left) }
}

export function scrollerOf(el: HTMLElement): HTMLElement {
  for (let node = el.parentElement; node; node = node.parentElement) if (/auto|scroll/.test(getComputedStyle(node).overflowY)) return node
  return document.documentElement
}

const EDGE = 72

export function scrollToThread(column: HTMLElement | null, { at }: Placed): void {
  if (!column || !at) return
  const scroller = scrollerOf(column)
  const view = scroller.getBoundingClientRect()
  const top = rectsOf(passageOf(column, at))[0]?.top ?? column.getBoundingClientRect().top
  if (top >= view.top + EDGE && top <= view.bottom - 2 * EDGE) return
  scroller.scrollBy({ top: top - view.top - view.height / 3, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
}

export function freeRight(column: HTMLElement, from: number): number {
  const scroller = scrollerOf(column)
  let edge = scroller.getBoundingClientRect().left + scroller.clientLeft + scroller.clientWidth
  for (let node: HTMLElement = column; node !== scroller && node.parentElement; node = node.parentElement) {
    for (let beside = node.nextElementSibling; beside; beside = beside.nextElementSibling) {
      const { left, width } = beside.getBoundingClientRect()
      if (width && left >= from) edge = Math.min(edge, left)
    }
  }
  return edge - from
}
