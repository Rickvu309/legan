import type { Block, Slide } from '../../../../../shared/index.ts'
import { cutText } from '../../../lib/cutText.ts'
import { isPainted, paintedText, type AnySlide } from './anySlide.ts'
import { chartValues } from './deckSlides.ts'
const QUOTE_LIMIT = 1200
const LABEL_LIMIT = 120

const oneLine = (text: string | null | undefined) => (text || '').replace(/[\u200b\s]+/g, ' ').trim()

export const tidyQuote = (text: string | null | undefined) => {
  const lines = (text || '').replace(/\u200b/g, '').replace(/\r\n?/g, '\n').split('\n').map(l => l.replace(/(?<![ \t])[ \t]+$/, ''))
  const joined = lines.join('\n').replace(/\n{3,}/g, '\n\n').trim()
  return cutText(joined, QUOTE_LIMIT)
}

export const tidyLabel = (text: string | null | undefined) => {
  return cutText(oneLine(text), LABEL_LIMIT)
}

export function sectionOf(blocks: Block[], blockId: string) {
  const at = blocks.findIndex(b => b.id === blockId)
  for (let i = at; i >= 0; i--) {
    const b = blocks[i]!
    if (b.type === 'h' && oneLine(b.text)) return oneLine(b.text)
  }
  return ''
}

export function textReference({ blocks, blockId, text, title }: { blocks: Block[]; blockId: string; text: string; title: string }) {
  const quote = tidyQuote(text)
  if (!quote) return null
  const section = sectionOf(blocks, blockId)
  const label = section.toLowerCase() === oneLine(title).toLowerCase() ? '' : tidyLabel(section)
  return { label: label || 'Selected text', text: quote }
}

export function slideText(slide: Slide) {
  const lines = [slide.title]
  if (slide.chart?.series?.length) {
    if (slide.chart.label) lines.push(slide.chart.label)
    for (const p of slide.chart.series) lines.push(`${p.label}: ${chartValues(slide)(p.value)}`)
  }
  if (slide.body) lines.push(slide.body)
  for (const c of slide.columns || []) lines.push(c.heading, c.text)
  if (slide.table) {
    lines.push(slide.table.columns.join(' | '))
    for (const row of slide.table.rows) lines.push(row.join(' | '))
  }
  if (slide.source) lines.push(slide.source)
  return lines.map(oneLineEach).filter(Boolean).join('\n')
}

function oneLineEach(text: string) {
  return (text || '').split('\n').map(oneLine).filter(Boolean).join('\n')
}

export function slideReference(slides: readonly AnySlide[], slideId: string) {
  const index = slides.findIndex(s => s.id === slideId)
  if (index < 0) return null
  const slide = slides[index]!
  const title = oneLine(slide.title)
  const label = tidyLabel(`Slide ${index + 1}${title ? `: ${title}` : ''}`)
  return { label, text: tidyQuote(isPainted(slide) ? paintedText(slide) : slideText(slide)) }
}
