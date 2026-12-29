import type { PaintedSlide } from '../../../../../shared/index.ts'
import { unchanged, type SlideEdits } from './slideEdits.ts'

type OpenEdit = { id: () => string | null | undefined; flush: () => void; settled?: () => Promise<unknown>; left?: () => number[] | null }

const open = new Set<OpenEdit>()

export function holdEdits(entry: OpenEdit) {
  open.add(entry)
  return () => open.delete(entry)
}

export function flushOpenEdits(ids: readonly (string | null | undefined)[]): void {
  const wanted = new Set(ids.filter(Boolean))
  for (const entry of [...open]) if (wanted.has(entry.id())) entry.flush()
}

export function askBeforeClosing(unsaved: () => boolean) {
  const ask = (event: BeforeUnloadEvent) => { if (unsaved()) event.preventDefault() }
  addEventListener('beforeunload', ask)
  return () => removeEventListener('beforeunload', ask)
}

export async function settleOpenEdits(id: string) {
  flushOpenEdits([id])
  await Promise.all([...open].filter(entry => entry.id() === id).map(entry => entry.settled?.()))
}

export const leftOpen = (id: string): number[] | null => [...open].filter(entry => entry.id() === id).map(entry => entry.left?.()).find(left => !!left) ?? null

export function unsavedSlides(edits: Pick<SlideEdits, 'entries' | 'draft'>, slides: readonly PaintedSlide[]): number[] | null {
  const left = new Set(edits.entries().filter(({ edit, status }) => status !== 'open' || !unchanged(edits.draft(edit.node) ?? edit)).map(entry => entry.slide))
  return left.size ? slides.flatMap((slide, i) => (left.has(slide.id) ? [i + 1] : [])) : null
}
