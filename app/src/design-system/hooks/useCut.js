import { useCallback, useRef, useState } from 'react'

const LAYOUT_UNIT = 1 / 64

function scaleOf(el, style) {
  const px = name => parseFloat(style[name]) || 0
  const width = parseFloat(style.width)
  const layout = Number.isNaN(width) ? el.offsetWidth
    : style.boxSizing === 'border-box' ? width
    : width + px('paddingLeft') + px('paddingRight') + px('borderLeftWidth') + px('borderRightWidth')
  return layout > 0 ? el.getBoundingClientRect().width / layout : 1
}

function room(el, style, scale) {
  const px = name => parseFloat(style[name]) || 0
  const borders = px('borderLeftWidth') + px('borderRightWidth')
  const scrollbar = el.offsetWidth - el.clientWidth - borders
  return el.getBoundingClientRect().width / scale - borders - px('paddingLeft') - px('paddingRight') - (scrollbar >= 2 ? scrollbar : 0)
}

function textWidth(el, scale) {
  const range = document.createRange()
  range.selectNodeContents(el)
  return range.getBoundingClientRect().width / scale
}

function isCut(el) {
  const style = getComputedStyle(el)
  const scale = scaleOf(el, style)
  return textWidth(el, scale) - room(el, style, scale) > LAYOUT_UNIT || el.scrollWidth - el.clientWidth > 1
}

const watched = new Map()
let resize = null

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
  resize.disconnect()
  resize = null
  document.fonts?.removeEventListener?.('loadingdone', measureAll)
}

function watch(el, measure) {
  if (!watched.size) start()
  watched.set(el, measure)
  resize.observe(el)
  const mutation = new MutationObserver(measure)
  mutation.observe(el, { characterData: true, childList: true, subtree: true })
  return () => {
    mutation.disconnect()
    if (watched.get(el) !== measure) return
    watched.delete(el)
    resize.unobserve(el)
    if (!watched.size) stop()
  }
}

export const watchedCount = () => watched.size

export function useCut() {
  const [cut, setCut] = useState(false)
  const unwatch = useRef(null)
  const ref = useCallback(el => {
    unwatch.current?.()
    unwatch.current = null
    if (!el) { setCut(false); return }
    const measure = () => setCut(isCut(el))
    measure()
    unwatch.current = watch(el, measure)
  }, [])
  return [ref, cut]
}
