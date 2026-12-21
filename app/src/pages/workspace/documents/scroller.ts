const SCROLLS = /^(auto|scroll|overlay)$/

type ScrollerOptions = { style?: (el: Element) => { overflowY: string }; fallback?: Element | null }

export function scrollerOf(node: Element | null | undefined, { style = el => getComputedStyle(el), fallback = globalThis.document?.scrollingElement }: ScrollerOptions = {}) {
  for (let el = node?.parentElement; el; el = el.parentElement) {
    if (SCROLLS.test(style(el).overflowY)) return el
  }
  return fallback ?? null
}
