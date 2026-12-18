const SCROLLS = /^(auto|scroll|overlay)$/

export function scrollerOf(node, { style = el => getComputedStyle(el), fallback = globalThis.document?.scrollingElement } = {}) {
  for (let el = node?.parentElement; el; el = el.parentElement) {
    if (SCROLLS.test(style(el).overflowY)) return el
  }
  return fallback ?? null
}
