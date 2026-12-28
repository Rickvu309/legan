import { useCallback, useRef, useState, type ReactNode } from 'react'

const LAYOUT_UNIT = 1 / 64

const UNSEEN = '.sr-only'
const WORDLESS = `${UNSEEN}, .avatar, svg`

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
  const { firstElementChild: first, lastElementChild: last } = el
  if (first?.matches(UNSEEN) && first === el.firstChild) range.setStartAfter(first)
  if (last?.matches(UNSEEN) && last === el.lastChild) range.setEndBefore(last)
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

function shownText(el: Element): string {
  let text = ''
  for (const node of el.childNodes) {
    if (node.nodeType === Node.TEXT_NODE) text += node.nodeValue
    if (node.nodeType !== Node.ELEMENT_NODE) continue
    const part = node as Element
    const { display } = getComputedStyle(part)
    if (display === 'none' || part.matches(WORDLESS)) continue
    const inLine = part.tagName !== 'BR' && (display === 'inline' || display === 'contents')
    text += inLine ? shownText(part) : ` ${shownText(part)} `
  }
  return text
}

export const wordsOf = (value: ReactNode, el: Element | null) => isPlainText(value) ? String(value) : el ? shownText(el).replace(/\s+/g, ' ').trim() : ''

function isCutInside(el: HTMLElement) {
  return isCut(el) || [...el.querySelectorAll<HTMLElement>('*')].some(part => {
    const { textOverflow, webkitLineClamp } = getComputedStyle(part)
    return (textOverflow === 'ellipsis' || webkitLineClamp !== 'none') && isCut(part)
  })
}

export function useCutTip<T extends HTMLElement = HTMLElement>(text: ReactNode) {
  const ref = useRef<T>(null)
  return [ref, () => {
    const el = ref.current
    if (!el || (isPlainText(text) ? !isCut(el) : el.querySelector('[title]:hover') || !isCutInside(el))) return ''
    return wordsOf(text, el)
  }] as const
}
