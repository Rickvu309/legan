import type { PaintedSlide } from '../../../../../shared/index.ts'
import type { LeftOut } from './saveFile.ts'
import { unchanged, type SlideEdits } from './slideEdits.ts'

type OpenEdit = { id: () => string | null | undefined; flush: () => void; settled?: () => Promise<unknown>; left?: () => number[] | null; picture?: Promise<void> | null }

const open = new Set<OpenEdit>()

export function holdEdits(entry: OpenEdit) {
  open.add(entry)
  return () => open.delete(entry)
}

export function flushOpenEdits(ids: readonly (string | null | undefined)[]): void {
  const wanted = new Set(ids.filter(Boolean))
  for (const entry of [...open]) if (wanted.has(entry.id())) entry.flush()
}

const editsFor = (id: string) => [...open].filter(entry => entry.id() === id)

export async function settleOpenEdits(id: string, wait: number) {
  const pictures = editsFor(id).flatMap(entry => entry.picture === undefined ? [] : [entry.picture])
  if (pictures.length && !pictures.includes(null)) {
    await Promise.race([Promise.all(pictures), new Promise(resolve => setTimeout(resolve, wait))])
  }
  flushOpenEdits([id])
  await Promise.all(editsFor(id).map(entry => entry.settled?.()))
}

export function leftOpen(id: string): LeftOut | null {
  const edits = editsFor(id)
  if (edits.some(entry => entry.picture === null)) return { picture: 'failed' }
  if (edits.some(entry => entry.picture)) return { picture: 'uploading' }
  const slides = edits.map(entry => entry.left?.()).find(left => !!left)
  return slides ? { slides } : null
}

export function unsavedSlides(edits: Pick<SlideEdits, 'entries' | 'draft'>, slides: readonly PaintedSlide[]): number[] | null {
  const left = new Set(edits.entries().filter(({ edit, status }) => status !== 'open' || !unchanged(edits.draft(edit.node) ?? edit)).map(entry => entry.slide))
  return left.size ? slides.flatMap((slide, i) => (left.has(slide.id) ? [i + 1] : [])) : null
}
