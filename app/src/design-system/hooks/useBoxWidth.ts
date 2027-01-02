import { useLayoutEffect, useState, type RefObject } from 'react'
import { flushSync } from 'react-dom'

const layouts = new Set<() => void>()
const fits = new Set<() => void>()
const NESTING = 2

export function afterRemeasure(fit: () => void): () => void {
  fits.add(fit)
  return () => { fits.delete(fit) }
}

export function remeasureSizes(): void {
  queueMicrotask(() => {
    for (let depth = 0; depth < NESTING; depth++) for (const measure of layouts) flushSync(measure)
    for (const fit of fits) fit()
  })
}

export function watchSize(node: Element, measure: () => void): () => void {
  measure()
  const observer = new ResizeObserver(() => flushSync(measure))
  observer.observe(node)
  layouts.add(measure)
  return () => {
    observer.disconnect()
    layouts.delete(measure)
  }
}

export function useBoxWidth(ref: RefObject<HTMLElement | null>): number | null {
  const [width, setWidth] = useState<number | null>(null)
  useLayoutEffect(() => {
    const node = ref.current
    if (!node) return
    return watchSize(node, () => setWidth(node.clientWidth))
  }, [ref])
  return width
}
