import { useCallback, useRef, useState, type ReactNode } from 'react'

const LAYOUT_UNIT = 1 / 64

type BoxSide = 'paddingLeft' | 'paddingRight' | 'borderLeftWidth' | 'borderRightWidth'

function scaleOf(el: HTMLElement, style: CSSStyleDeclaration) {
  const px = (name: BoxSide) => parseFloat(style[name]) || 0
  const width = parseFloat(style.width)
  const layout = Number.isNaN(width) ? el.offsetWidth
    : style.boxSizing === 'border-box' ? width
    : width + px('paddingLeft') + px('paddingRight') + px('borderLeftWidth') + px('borderRightWidth')
  return layout > 0 ? el.getBoundingClientRect().width / layout : 1
}

function room(el: HTMLElement, style: CSSStyleDeclaration, scale: number) {
  const px = (name: BoxSide) => parseFloat(style[name]) || 0
  const borders = px('borderLeftWidth') + px('borderRightWidth')
  const scrollbar = el.offsetWidth - el.clientWidth - borders
  return el.getBoundingClientRect().width / scale - borders - px('paddingLeft') - px('paddingRight') - (scrollbar >= 2 ? scrollbar : 0)
}

function textWidth(el: HTMLElement, scale: number) {
  const range = document.createRange()
  range.selectNodeContents(el)
  return range.getBoundingClientRect().width / scale
}

export function isCut(el: HTMLElement, text = el) {
  const style = getComputedStyle(el)
  const scale = scaleOf(el, style)
  return textWidth(text, scale) - room(el, style, scale) > LAYOUT_UNIT || el.scrollWidth - el.clientWidth > 1
    || style.webkitLineClamp !== 'none' && el.scrollHeight - el.clientHeight > 1
}

const watched = new Map<Element, () => void>()
let resize: ResizeObserver | null = null

function measureAll() {
  for (const measure of watched.values()) measure()
}

function start() {
  resize = new ResizeObserver(entries => {
    for (const entry of entries) watched.get(entry.target)?.()
  })
  const fonts = document.fonts
  fonts?.addEventListener?.('loadingdone', measureAll)
  fonts?.ready.then(measureAll)
}

function stop() {
  resize!.disconnect()
  resize = null
  document.fonts?.removeEventListener?.('loadingdone', measureAll)
}

function watch(el: HTMLElement, measure: () => void) {
  if (!watched.size) start()
  watched.set(el, measure)
  resize!.observe(el)
  const mutation = new MutationObserver(measure)
  mutation.observe(el, { characterData: true, childList: true, subtree: true })
  return () => {
    mutation.disconnect()
    if (watched.get(el) !== measure) return
    watched.delete(el)
    resize!.unobserve(el)
    if (!watched.size) stop()
  }
}

export const watchedCount = () => watched.size

export function useCut<T extends HTMLElement = HTMLElement>(): [(el: T | null) => void, boolean] {
  const [cut, setCut] = useState(false)
  const unwatch = useRef<(() => void) | null>(null)
  const ref = useCallback((el: T | null) => {
    unwatch.current?.()
    unwatch.current = null
    if (!el) { setCut(false); return }
    const measure = () => setCut(isCut(el))
    measure()
    unwatch.current = watch(el, measure)
  }, [])
  return [ref, cut]
}

export const isPlainText = (value: ReactNode) => typeof value === 'number' || typeof value === 'string' && value !== ''

export function useCutTip<T extends HTMLElement = HTMLElement>(text: ReactNode) {
  const ref = useRef<T>(null)
  return [ref, () => isPlainText(text) && ref.current && isCut(ref.current) ? text : ''] as const
}
