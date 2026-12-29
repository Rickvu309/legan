import type { Slide } from '../../../../../shared/index.ts'

const fits = new Map<string, { key: string; scale: number }>()
const heard = new Set<() => void>()
const keys = new WeakMap<Slide, string>()

export function fitKey(slide: Slide) {
  const key = keys.get(slide) ?? JSON.stringify([slide.title, slide.source, slide.table?.columns, slide.table?.rows])
  keys.set(slide, key)
  return key
}

export function fitOf(slide: Slide) {
  const fit = fits.get(slide.id)
  return fit?.key === fitKey(slide) ? fit.scale : undefined
}

export function tellFit(slide: Slide, scale: number) {
  if (fitOf(slide) === scale) return
  fits.set(slide.id, { key: fitKey(slide), scale })
  for (const hear of heard) hear()
}

export function onFits(hear: () => void) {
  heard.add(hear)
  return () => { heard.delete(hear) }
}

export const chainScale = (chain: readonly Slide[]) => Math.min(1, ...chain.map(slide => fitOf(slide) ?? 1))
