import type { Doc, PaintedSlide, Slide } from '../../../../../shared/index.ts'
import { available } from '../../../lib/available.ts'

export type AnySlide = Slide | PaintedSlide

export type ShownDoc = Omit<Doc, 'slides'> & { slides?: AnySlide[] | undefined }

export const isPainted = (slide: AnySlide): slide is PaintedSlide => 'html' in slide

export const keptHere = (doc: Pick<Doc, 'design'> | null | undefined) => available('localDocuments') && !doc?.design

export const prebuiltDeck = (doc: Pick<Doc, 'design'> | null | undefined) => (available('localDocuments') ? (doc?.design?.fold as { prebuilt?: string } | undefined)?.prebuilt : undefined)

export function paintedText({ title, html }: Pick<PaintedSlide, 'title' | 'html'>) {
  const parts = new Map<Element | null, string[]>()
  for (const line of new DOMParser().parseFromString(html, 'text/html').querySelectorAll('[data-line]')) {
    const part = line.closest('[data-node]')
    parts.set(part, [...(parts.get(part) ?? []), line.textContent.trim()])
  }
  const lines = [...parts.values()].map(words => words.filter(Boolean).join(' ')).filter(Boolean)
  return (lines.includes(title.trim()) ? lines : [title.trim(), ...lines]).join('\n')
}
