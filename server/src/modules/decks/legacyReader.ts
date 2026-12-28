import type { DeckEngine, DeckFile, SourceSlide } from 'legan-deck-engine'
import { MAX_DECK_BYTES } from './wire.ts'

export type OldSlides = { readonly name: string; readonly slides: readonly SourceSlide[] }

export const OLD_MOST = { slides: 50, slideText: 10_000, text: 40_000, notes: 100_000, rows: 300 } as const

const sizeOf = (value: unknown): number => {
  if (typeof value === 'string') return value.length
  if (typeof value !== 'object' || value === null) return 0
  return Object.values(value).reduce<number>((sum, each) => sum + sizeOf(each), Array.isArray(value) ? value.length : 0)
}

export function mayFit({ name, slides }: OldSlides): boolean {
  if (slides.length > OLD_MOST.slides || slides.reduce((sum, { table }) => sum + (table?.rows.length ?? 0), 0) > OLD_MOST.rows) return false
  const drawn = slides.map(({ notes: _notes, ...slide }) => sizeOf(slide))
  return Math.max(...drawn) <= OLD_MOST.slideText && drawn.reduce((sum, length) => sum + length, name.length) <= OLD_MOST.text && slides.reduce((sum, { notes }) => sum + notes.length, 0) <= OLD_MOST.notes
}

export async function readLegacy(engine: Pick<DeckEngine, 'fromSlides' | 'check'>, input: OldSlides): Promise<DeckFile | null> {
  const made = await engine.fromSlides(input)
  const design = made && engine.check(made)
  return design && Buffer.byteLength(JSON.stringify(design)) <= MAX_DECK_BYTES ? design : null
}
